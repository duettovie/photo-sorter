import type { DriveClient } from '../drive/client';
import type { FolderResolver } from './folderCache';
import {
  buildUndoOps,
  type DriveOp,
  type ExecutedOpRecord,
} from './sortActions';

export type QueueJobKind = 'decision' | 'undo' | 'video' | 'rescue';
export type QueueJobStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface FailedJobInfo {
  id: string;
  label: string;
  error: string;
  kind: QueueJobKind;
}

export interface ActionQueueSnapshot {
  /** 目前仍在排隊或執行中的工作數 */
  pendingCount: number;
  /** 目前正在執行的工作數 */
  runningCount: number;
  /** 自動重試後依然失敗的工作清單 */
  failedJobs: FailedJobInfo[];
  /** 是否還有未完成或失敗的工作（供 beforeunload 警告使用） */
  hasUnfinishedWork: boolean;
}

export interface EnqueueJobInput {
  label: string;
  resourceKey: string;
  kind: QueueJobKind;
  ops: DriveOp[];
}

export interface ActionQueueOptions {
  driveClient: Pick<DriveClient, 'moveFile' | 'createShortcut' | 'trashFile'>;
  folderResolver: FolderResolver;
  /** 同時最多可並行幾個不同資源的工作（預設 2） */
  concurrency?: number;
  /** 失敗後自動重試的退避延遲毫秒數（預設 3 次：500ms、1000ms、2000ms） */
  retryDelaysMs?: number[];
  /** 可注入的等待函式，方便測試不需真實等待 */
  sleepFn?: (ms: number) => Promise<void>;
}

interface InternalJob {
  id: string;
  label: string;
  resourceKey: string;
  kind: QueueJobKind;
  ops: DriveOp[];
  executedRecords: ExecutedOpRecord[];
  status: QueueJobStatus;
  error?: string;
  cancelRequested: boolean;
}

const DEFAULT_CONCURRENCY = 2;
const DEFAULT_RETRY_DELAYS_MS = [500, 1000, 2000];

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return '背景操作 Google Drive 時發生未知錯誤。';
}

/**
 * 背景工作佇列：
 * - 依序排程 Drive 操作，不同照片可有限度並行，同一張照片嚴格維持 FIFO 順序。
 * - 每個步驟失敗時自動重試（預設最多 3 次，間隔逐次加長）；仍失敗則回報錯誤供手動重試。
 * - 支援復原：尚未開始的工作直接取消；執行中或已完成的工作會反向搬回並將捷徑丟垃圾桶。
 */
export class ActionQueue {
  private readonly driveClient: Pick<
    DriveClient,
    'moveFile' | 'createShortcut' | 'trashFile'
  >;
  private readonly folderResolver: FolderResolver;
  private readonly concurrency: number;
  private readonly retryDelaysMs: number[];
  private readonly sleepFn: (ms: number) => Promise<void>;

  private readonly jobs: InternalJob[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly idleResolvers = new Set<() => void>();
  private nextId = 1;
  private runningCount = 0;
  private snapshot: ActionQueueSnapshot = {
    pendingCount: 0,
    runningCount: 0,
    failedJobs: [],
    hasUnfinishedWork: false,
  };

  constructor(options: ActionQueueOptions) {
    this.driveClient = options.driveClient;
    this.folderResolver = options.folderResolver;
    this.concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
    this.retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    this.sleepFn = options.sleepFn ?? defaultSleep;
  }

  /** 訂閱佇列狀態變化（搭配 React useSyncExternalStore 使用） */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** 取得最新不可變狀態快照 */
  getSnapshot = (): ActionQueueSnapshot => {
    return this.snapshot;
  };

  /** 加入一個新的背景工作並立即嘗試調度，回傳工作 ID（供復原使用） */
  enqueue(input: EnqueueJobInput): string {
    const id = `job-${this.nextId}`;
    this.nextId += 1;

    const job: InternalJob = {
      id,
      label: input.label,
      resourceKey: input.resourceKey,
      kind: input.kind,
      ops: input.ops,
      executedRecords: [],
      status: input.ops.length === 0 ? 'completed' : 'pending',
      cancelRequested: false,
    };

    this.jobs.push(job);
    this.emitChange();
    this.pump();
    return id;
  }

  /**
   * 復原指定工作：
   * - pending：直接取消，不發出任何 Drive API
   * - completed：針對所有已執行步驟排入反向復原工作
   * - failed：移出失敗清單；若有部分已執行步驟則排入反向復原，否則直接取消
   * - running：標記取消；待當前進行中的步驟結束後自動反向還原已執行步驟
   */
  undoJob(jobId: string, undoLabel?: string): void {
    const index = this.jobs.findIndex((job) => job.id === jobId);
    if (index === -1) {
      return;
    }

    const job = this.jobs[index];
    const resolvedUndoLabel = undoLabel ?? `復原：${job.label}`;

    if (job.status === 'cancelled') {
      return;
    }

    if (job.status === 'pending') {
      job.status = 'cancelled';
      job.error = undefined;
      this.emitChange();
      this.pump();
      return;
    }

    if (job.status === 'running') {
      job.cancelRequested = true;
      job.label = resolvedUndoLabel;
      this.emitChange();
      return;
    }

    if (job.status === 'completed' || job.status === 'failed') {
      job.status = 'cancelled';
      job.error = undefined;

      const undoOps = buildUndoOps(job.executedRecords);
      if (undoOps.length > 0) {
        this.insertUndoJobAfter(index, job.resourceKey, resolvedUndoLabel, undoOps);
      }

      this.emitChange();
      this.pump();
    }
  }

  /** 重試單一失敗的工作（從尚未成功的步驟接續執行） */
  retryJob(jobId: string): void {
    const job = this.jobs.find((item) => item.id === jobId);
    if (!job || job.status !== 'failed') {
      return;
    }

    job.status = 'pending';
    job.error = undefined;
    this.emitChange();
    this.pump();
  }

  /** 重試所有失敗的工作 */
  retryAllFailed(): void {
    let changed = false;
    for (const job of this.jobs) {
      if (job.status === 'failed') {
        job.status = 'pending';
        job.error = undefined;
        changed = true;
      }
    }

    if (changed) {
      this.emitChange();
      this.pump();
    }
  }

  /** 等待所有目前可執行的工作執行完畢（完成或轉為失敗） */
  waitUntilIdle(): Promise<void> {
    if (!this.hasRunnableOrRunningWork()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.idleResolvers.add(resolve);
    });
  }

  private insertUndoJobAfter(
    afterIndex: number,
    resourceKey: string,
    label: string,
    undoOps: DriveOp[],
  ): void {
    const id = `job-${this.nextId}`;
    this.nextId += 1;

    const undoJob: InternalJob = {
      id,
      label,
      resourceKey,
      kind: 'undo',
      ops: undoOps,
      executedRecords: [],
      status: 'pending',
      cancelRequested: false,
    };

    // 插在原工作正後方，確保排在後面對同一張照片的新決定一定等復原完成才執行
    this.jobs.splice(afterIndex + 1, 0, undoJob);
  }

  private hasEarlierActiveJobForResource(jobIndex: number, resourceKey: string): boolean {
    for (let i = 0; i < jobIndex; i += 1) {
      const earlier = this.jobs[i];
      if (
        earlier.resourceKey === resourceKey &&
        (earlier.status === 'pending' ||
          earlier.status === 'running' ||
          earlier.status === 'failed')
      ) {
        return true;
      }
    }
    return false;
  }

  private findNextRunnableJob(): InternalJob | null {
    for (let i = 0; i < this.jobs.length; i += 1) {
      const job = this.jobs[i];
      if (job.status !== 'pending') {
        continue;
      }
      if (!this.hasEarlierActiveJobForResource(i, job.resourceKey)) {
        return job;
      }
    }
    return null;
  }

  private hasRunnableOrRunningWork(): boolean {
    if (this.runningCount > 0) {
      return true;
    }
    return this.findNextRunnableJob() !== null;
  }

  private pump(): void {
    while (this.runningCount < this.concurrency) {
      const nextJob = this.findNextRunnableJob();
      if (!nextJob) {
        break;
      }
      void this.runJob(nextJob);
    }

    if (!this.hasRunnableOrRunningWork()) {
      for (const resolve of this.idleResolvers) {
        resolve();
      }
      this.idleResolvers.clear();
    }
  }

  private async runJob(job: InternalJob): Promise<void> {
    job.status = 'running';
    job.error = undefined;
    this.runningCount += 1;
    this.emitChange();

    try {
      while (job.executedRecords.length < job.ops.length) {
        if (job.cancelRequested) {
          break;
        }

        const op = job.ops[job.executedRecords.length];
        const record = await this.executeOpWithRetry(op, () => job.cancelRequested);
        if (record) {
          job.executedRecords.push(record);
        } else {
          // 步驟在重試等待期間因復原被要求中止
          break;
        }
      }

      if (job.cancelRequested) {
        job.status = 'cancelled';
        const undoOps = buildUndoOps(job.executedRecords);
        if (undoOps.length > 0) {
          const currentIndex = this.jobs.indexOf(job);
          if (currentIndex !== -1) {
            this.insertUndoJobAfter(currentIndex, job.resourceKey, job.label, undoOps);
          }
        }
      } else {
        job.status = 'completed';
      }
    } catch (error: unknown) {
      if (job.cancelRequested) {
        job.status = 'cancelled';
        const undoOps = buildUndoOps(job.executedRecords);
        if (undoOps.length > 0) {
          const currentIndex = this.jobs.indexOf(job);
          if (currentIndex !== -1) {
            this.insertUndoJobAfter(currentIndex, job.resourceKey, job.label, undoOps);
          }
        }
      } else {
        job.status = 'failed';
        job.error = getErrorMessage(error);
      }
    } finally {
      this.runningCount -= 1;
      this.emitChange();
      this.pump();
    }
  }

  private async executeOpWithRetry(
    op: DriveOp,
    isCancelled: () => boolean,
  ): Promise<ExecutedOpRecord | null> {
    const maxAttempts = this.retryDelaysMs.length + 1;
    let lastError: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (attempt > 0) {
        if (isCancelled()) {
          return null;
        }
        await this.sleepFn(this.retryDelaysMs[attempt - 1]);
        if (isCancelled()) {
          return null;
        }
      }

      try {
        return await this.executeSingleOp(op);
      } catch (error: unknown) {
        lastError = error;
      }
    }

    throw lastError;
  }

  private async executeSingleOp(op: DriveOp): Promise<ExecutedOpRecord> {
    switch (op.type) {
      case 'move': {
        const toFolderId = await this.folderResolver.getFolderId(op.toFolder);
        await this.driveClient.moveFile(op.fileId, toFolderId, op.fromParentIds);
        return {
          op,
          resolvedToFolderId: toFolderId,
        };
      }

      case 'move_to_id': {
        await this.driveClient.moveFile(op.fileId, op.toParentId, op.fromParentIds);
        return { op };
      }

      case 'create_shortcut': {
        const parentFolderId = await this.folderResolver.getFolderId(op.parentFolder);
        const created = await this.driveClient.createShortcut(
          op.targetFileId,
          parentFolderId,
          op.shortcutName,
        );
        return {
          op,
          createdShortcutId: created.id,
        };
      }

      case 'trash': {
        await this.driveClient.trashFile(op.fileId);
        return { op };
      }
    }
  }

  private emitChange(): void {
    let pendingCount = 0;
    const failedJobs: FailedJobInfo[] = [];

    for (const job of this.jobs) {
      if (job.status === 'pending' || job.status === 'running') {
        pendingCount += 1;
      } else if (job.status === 'failed') {
        failedJobs.push({
          id: job.id,
          label: job.label,
          error: job.error ?? '操作失敗',
          kind: job.kind,
        });
      }
    }

    this.snapshot = {
      pendingCount,
      runningCount: this.runningCount,
      failedJobs,
      hasUnfinishedWork: pendingCount > 0 || failedJobs.length > 0,
    };

    for (const listener of this.listeners) {
      listener();
    }
  }
}
