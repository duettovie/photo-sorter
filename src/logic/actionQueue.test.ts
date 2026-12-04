import { describe, expect, it, vi } from 'vitest';
import type { DriveFile, DriveFileWithPath } from '../drive/types';
import { ActionQueue } from './actionQueue';
import type { FolderResolver, TargetFolderKey } from './folderCache';
import type { PhotoPair } from './pairing';
import { planPairActions } from './sortActions';

function makeFile(
  id: string,
  name: string,
  parentId: string,
  mimeType: string,
): DriveFileWithPath {
  return {
    id,
    name,
    mimeType,
    parents: [parentId],
    pathSegments: ['DCIM', '100MSDCF'],
    relativePath: `DCIM/100MSDCF/${name}`,
  };
}

function makePair(index: number): PhotoPair {
  const num = String(index).padStart(5, '0');
  return {
    stem: `DSC${num}`,
    jpg: makeFile(`jpg-${index}`, `DSC${num}.JPG`, `src-${index}`, 'image/jpeg'),
    raw: makeFile(`raw-${index}`, `DSC${num}.ARW`, `src-${index}`, 'image/x-sony-arw'),
  };
}

function createFakeDrive() {
  let shortcutSeq = 0;
  const moveFile = vi.fn(
    async (fileId: string, toParentId: string): Promise<DriveFile> => ({
      id: fileId,
      name: fileId,
      mimeType: 'application/octet-stream',
      parents: [toParentId],
    }),
  );
  const createShortcut = vi.fn(
    async (targetFileId: string, parentFolderId: string, name: string): Promise<DriveFile> => {
      shortcutSeq += 1;
      return {
        id: `sc-${shortcutSeq}`,
        name,
        mimeType: 'application/vnd.google-apps.shortcut',
        parents: [parentFolderId],
        shortcutDetails: { targetId: targetFileId },
      };
    },
  );
  const trashFile = vi.fn(async (fileId: string): Promise<DriveFile> => ({
    id: fileId,
    name: fileId,
    mimeType: 'application/octet-stream',
  }));

  const folderResolver: FolderResolver = {
    getFolderId: vi.fn(async (key: TargetFolderKey) => `folder-${key}`),
  };

  return { moveFile, createShortcut, trashFile, folderResolver };
}

describe('ActionQueue', () => {
  it('已執行完成的「★ 都留」動作復原時，會搬回原資料夾並將兩個捷徑丟進垃圾桶', async () => {
    const fake = createFakeDrive();
    const queue = new ActionQueue({
      driveClient: fake,
      folderResolver: fake.folderResolver,
      sleepFn: async () => {},
    });

    const pair = makePair(1);
    const jobId = queue.enqueue({
      label: 'DSC00001（★ 都留）',
      resourceKey: 'jpg-1',
      kind: 'decision',
      ops: planPairActions(pair, 'keep_both'),
    });

    await queue.waitUntilIdle();

    expect(fake.moveFile).toHaveBeenNthCalledWith(1, 'jpg-1', 'folder-jpg', ['src-1']);
    expect(fake.moveFile).toHaveBeenNthCalledWith(2, 'raw-1', 'folder-raw', ['src-1']);
    expect(fake.createShortcut).toHaveBeenNthCalledWith(
      1,
      'jpg-1',
      'folder-favorites',
      'DSC00001.JPG',
    );
    expect(fake.createShortcut).toHaveBeenNthCalledWith(
      2,
      'jpg-1',
      'folder-global_favorites',
      'DSC00001.JPG',
    );

    queue.undoJob(jobId, '復原 DSC00001');
    await queue.waitUntilIdle();

    expect(fake.trashFile).toHaveBeenCalledTimes(2);
    expect(fake.trashFile).toHaveBeenNthCalledWith(1, 'sc-2');
    expect(fake.trashFile).toHaveBeenNthCalledWith(2, 'sc-1');
    expect(fake.moveFile).toHaveBeenNthCalledWith(3, 'raw-1', 'src-1', ['folder-raw']);
    expect(fake.moveFile).toHaveBeenNthCalledWith(4, 'jpg-1', 'src-1', ['folder-jpg']);
    expect(queue.getSnapshot()).toEqual({
      pendingCount: 0,
      runningCount: 0,
      failedJobs: [],
      hasUnfinishedWork: false,
    });
  });

  it('還在排隊、尚未執行的動作按復原時，會直接從佇列取消而不發任何 Drive API', async () => {
    let releaseFirst!: () => void;
    const firstMoveGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const fake = createFakeDrive();
    fake.moveFile.mockImplementationOnce(async (fileId, toParentId) => {
      await firstMoveGate;
      return {
        id: fileId,
        name: fileId,
        mimeType: 'image/jpeg',
        parents: [toParentId],
      };
    });

    const queue = new ActionQueue({
      driveClient: fake,
      folderResolver: fake.folderResolver,
      concurrency: 1,
      sleepFn: async () => {},
    });

    const pair1 = makePair(1);
    const pair2 = makePair(2);

    queue.enqueue({
      label: 'DSC00001（留 JPG）',
      resourceKey: 'jpg-1',
      kind: 'decision',
      ops: planPairActions(pair1, 'keep_jpg'),
    });

    const secondJobId = queue.enqueue({
      label: 'DSC00002（都不留）',
      resourceKey: 'jpg-2',
      kind: 'decision',
      ops: planPairActions(pair2, 'discard'),
    });

    expect(queue.getSnapshot().pendingCount).toBe(2);

    // 第二個工作還在 pending，立刻取消它
    queue.undoJob(secondJobId);
    expect(queue.getSnapshot().pendingCount).toBe(1);

    releaseFirst();
    await queue.waitUntilIdle();

    // 只有第一組照片的 JPG 與 RAW 被搬移，第二組完全沒有發 API
    expect(fake.moveFile).toHaveBeenCalledTimes(2);
    expect(fake.moveFile).toHaveBeenCalledWith('jpg-1', 'folder-jpg', ['src-1']);
    expect(fake.moveFile).toHaveBeenCalledWith('raw-1', 'folder-pending_delete', ['src-1']);
    expect(fake.moveFile).not.toHaveBeenCalledWith('jpg-2', expect.anything(), expect.anything());
    expect(fake.moveFile).not.toHaveBeenCalledWith('raw-2', expect.anything(), expect.anything());
  });

  it('執行到一半收到復原時，會停止後續步驟並把已搬移的檔案搬回原資料夾', async () => {
    let releaseFirstStep!: () => void;
    const firstStepGate = new Promise<void>((resolve) => {
      releaseFirstStep = resolve;
    });

    const fake = createFakeDrive();
    fake.moveFile.mockImplementationOnce(async (fileId, toParentId) => {
      await firstStepGate;
      return {
        id: fileId,
        name: fileId,
        mimeType: 'image/jpeg',
        parents: [toParentId],
      };
    });

    const queue = new ActionQueue({
      driveClient: fake,
      folderResolver: fake.folderResolver,
      sleepFn: async () => {},
    });

    const pair = makePair(1);
    const jobId = queue.enqueue({
      label: 'DSC00001（★ 都留）',
      resourceKey: 'jpg-1',
      kind: 'decision',
      ops: planPairActions(pair, 'keep_both'),
    });

    // 第一步（搬移 JPG）還在執行中就按復原
    queue.undoJob(jobId, '復原 DSC00001');
    releaseFirstStep();
    await queue.waitUntilIdle();

    // RAW 不應該被搬、捷徑不應該被建；已搬移的 JPG 必須被搬回 src-1
    expect(fake.createShortcut).not.toHaveBeenCalled();
    expect(fake.moveFile).toHaveBeenCalledTimes(2);
    expect(fake.moveFile).toHaveBeenNthCalledWith(1, 'jpg-1', 'folder-jpg', ['src-1']);
    expect(fake.moveFile).toHaveBeenNthCalledWith(2, 'jpg-1', 'src-1', ['folder-jpg']);
  });

  it('失敗時自動重試最多 3 次且延遲逐次加長，第 3 次重試成功則不進入錯誤狀態', async () => {
    const fake = createFakeDrive();
    const sleepCalls: number[] = [];

    let callCount = 0;
    fake.moveFile.mockImplementation(async (fileId, toParentId) => {
      if (fileId === 'jpg-1') {
        callCount += 1;
        if (callCount <= 3) {
          throw new Error(`暫時失敗 #${callCount}`);
        }
      }
      return {
        id: fileId,
        name: fileId,
        mimeType: 'image/jpeg',
        parents: [toParentId],
      };
    });

    const queue = new ActionQueue({
      driveClient: fake,
      folderResolver: fake.folderResolver,
      retryDelaysMs: [100, 300, 900],
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
    });

    queue.enqueue({
      label: 'DSC00001（留 JPG）',
      resourceKey: 'jpg-1',
      kind: 'decision',
      ops: planPairActions(makePair(1), 'keep_jpg'),
    });

    await queue.waitUntilIdle();

    expect(callCount).toBe(4); // 首次 + 3 次重試
    expect(sleepCalls).toEqual([100, 300, 900]);
    expect(queue.getSnapshot().failedJobs).toHaveLength(0);
    expect(queue.getSnapshot().hasUnfinishedWork).toBe(false);
  });

  it('自動重試 3 次仍失敗時回報錯誤，手動重試會從失敗的步驟接續執行而不重複已成功步驟', async () => {
    const fake = createFakeDrive();
    const sleepCalls: number[] = [];

    let rawFailRemaining = 4; // 首次 + 3 次自動重試全失敗，之後手動重試成功
    fake.moveFile.mockImplementation(async (fileId, toParentId) => {
      if (fileId === 'raw-1' && rawFailRemaining > 0) {
        rawFailRemaining -= 1;
        throw new Error('Drive 速率限制 429');
      }
      return {
        id: fileId,
        name: fileId,
        mimeType: 'application/octet-stream',
        parents: [toParentId],
      };
    });

    const queue = new ActionQueue({
      driveClient: fake,
      folderResolver: fake.folderResolver,
      retryDelaysMs: [200, 400, 800],
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
    });

    const jobId = queue.enqueue({
      label: 'DSC00001（留 JPG）',
      resourceKey: 'jpg-1',
      kind: 'decision',
      ops: planPairActions(makePair(1), 'keep_jpg'),
    });

    await queue.waitUntilIdle();

    const failedSnapshot = queue.getSnapshot();
    expect(sleepCalls).toEqual([200, 400, 800]);
    expect(failedSnapshot.pendingCount).toBe(0);
    expect(failedSnapshot.hasUnfinishedWork).toBe(true);
    expect(failedSnapshot.failedJobs).toEqual([
      {
        id: jobId,
        label: 'DSC00001（留 JPG）',
        error: 'Drive 速率限制 429',
        kind: 'decision',
      },
    ]);

    // jpg-1 只被搬移過 1 次，raw-1 嘗試了 4 次
    const jpgCallsBeforeRetry = fake.moveFile.mock.calls.filter(
      ([fileId]) => fileId === 'jpg-1',
    ).length;
    expect(jpgCallsBeforeRetry).toBe(1);

    // 手動重試後，應從 raw-1 接續完成，不重複搬 jpg-1
    queue.retryJob(jobId);
    await queue.waitUntilIdle();

    const jpgCallsAfterRetry = fake.moveFile.mock.calls.filter(
      ([fileId]) => fileId === 'jpg-1',
    ).length;
    expect(jpgCallsAfterRetry).toBe(1);
    expect(queue.getSnapshot().failedJobs).toHaveLength(0);
    expect(queue.getSnapshot().hasUnfinishedWork).toBe(false);
  });

  it('同一張照片復原後立刻做新決定，會嚴格等待復原完成才執行新決定', async () => {
    const fake = createFakeDrive();
    const trace: string[] = [];

    fake.moveFile.mockImplementation(async (fileId, toParentId) => {
      trace.push(`move:${fileId}->${toParentId}`);
      await Promise.resolve();
      return {
        id: fileId,
        name: fileId,
        mimeType: 'application/octet-stream',
        parents: [toParentId],
      };
    });

    const queue = new ActionQueue({
      driveClient: fake,
      folderResolver: fake.folderResolver,
      concurrency: 3,
      sleepFn: async () => {},
    });

    const pair = makePair(1);
    const firstJobId = queue.enqueue({
      label: 'DSC00001（留 JPG）',
      resourceKey: 'jpg-1',
      kind: 'decision',
      ops: planPairActions(pair, 'keep_jpg'),
    });

    await queue.waitUntilIdle();

    // 復原後立刻決定「都不留」
    queue.undoJob(firstJobId, '復原 DSC00001');
    queue.enqueue({
      label: 'DSC00001（都不留）',
      resourceKey: 'jpg-1',
      kind: 'decision',
      ops: planPairActions(pair, 'discard'),
    });

    await queue.waitUntilIdle();

    expect(trace).toEqual([
      // 第一次決定（留 JPG）
      'move:jpg-1->folder-jpg',
      'move:raw-1->folder-pending_delete',
      // 復原（先全部搬回 src-1）
      'move:raw-1->src-1',
      'move:jpg-1->src-1',
      // 新決定（都不留）
      'move:jpg-1->folder-pending_delete',
      'move:raw-1->folder-pending_delete',
    ]);
  });

  it('部分成功後失敗的工作按復原時，會清除錯誤並僅還原已搬移的檔案', async () => {
    const fake = createFakeDrive();
    fake.moveFile.mockImplementation(async (fileId, toParentId) => {
      if (fileId === 'raw-1' && toParentId === 'folder-pending_delete') {
        throw new Error('RAW 搬移失敗');
      }
      return {
        id: fileId,
        name: fileId,
        mimeType: 'application/octet-stream',
        parents: [toParentId],
      };
    });

    const queue = new ActionQueue({
      driveClient: fake,
      folderResolver: fake.folderResolver,
      retryDelaysMs: [10],
      sleepFn: async () => {},
    });

    const jobId = queue.enqueue({
      label: 'DSC00001（留 JPG）',
      resourceKey: 'jpg-1',
      kind: 'decision',
      ops: planPairActions(makePair(1), 'keep_jpg'),
    });

    await queue.waitUntilIdle();
    expect(queue.getSnapshot().failedJobs).toHaveLength(1);

    // 復原這個部分失敗的工作：jpg-1 應搬回 src-1，raw-1 從未搬動所以不需搬回
    queue.undoJob(jobId, '復原 DSC00001');
    await queue.waitUntilIdle();

    expect(queue.getSnapshot().failedJobs).toHaveLength(0);
    expect(queue.getSnapshot().hasUnfinishedWork).toBe(false);
    expect(fake.moveFile).toHaveBeenCalledWith('jpg-1', 'src-1', ['folder-jpg']);
    expect(fake.moveFile).not.toHaveBeenCalledWith('raw-1', 'src-1', expect.anything());
  });
});
