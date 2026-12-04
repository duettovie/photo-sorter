import type { DriveFileWithPath } from '../drive/types';
import type { TargetFolderKey } from './folderCache';
import type { PhotoPair } from './pairing';

export type SortDecision = 'keep_jpg' | 'keep_both' | 'discard';

export interface MoveToTargetFolderOp {
  type: 'move';
  fileId: string;
  fileName: string;
  fromParentIds: string[];
  toFolder: TargetFolderKey;
}

export interface MoveToFolderIdOp {
  type: 'move_to_id';
  fileId: string;
  fileName: string;
  fromParentIds: string[];
  toParentId: string;
}

export interface CreateShortcutOp {
  type: 'create_shortcut';
  targetFileId: string;
  shortcutName: string;
  parentFolder: TargetFolderKey;
}

export interface TrashFileOp {
  type: 'trash';
  fileId: string;
  fileName: string;
}

export type DriveOp =
  | MoveToTargetFolderOp
  | MoveToFolderIdOp
  | CreateShortcutOp
  | TrashFileOp;

export interface ExecutedOpRecord {
  op: DriveOp;
  /** 當 op.type === 'move' 時，記錄實際解析到的目標資料夾 ID */
  resolvedToFolderId?: string;
  /** 當 op.type === 'create_shortcut' 時，記錄建出的捷徑檔案 ID */
  createdShortcutId?: string;
}

/**
 * 依規格 6.2 表格，將單一組照片與決定轉為對應的 Drive 操作清單：
 * - 留 JPG：JPG -> JPG/，RAW -> 待刪除/
 * - ★ 都留：JPG -> JPG/，RAW -> RAW/，並在 ★精選/ 與根目錄 ★全部精選/ 各建一個指向 JPG 的捷徑
 * - 都不留：JPG -> 待刪除/，RAW -> 待刪除/
 */
export function planPairActions(
  pair: PhotoPair,
  decision: SortDecision,
): DriveOp[] {
  const ops: DriveOp[] = [];
  const jpg = pair.jpg;
  const raw = pair.raw;

  if (decision === 'keep_jpg') {
    if (jpg) {
      ops.push({
        type: 'move',
        fileId: jpg.id,
        fileName: jpg.name,
        fromParentIds: [...(jpg.parents ?? [])],
        toFolder: 'jpg',
      });
    }
    if (raw) {
      ops.push({
        type: 'move',
        fileId: raw.id,
        fileName: raw.name,
        fromParentIds: [...(raw.parents ?? [])],
        toFolder: 'pending_delete',
      });
    }
    return ops;
  }

  if (decision === 'keep_both') {
    if (jpg) {
      ops.push({
        type: 'move',
        fileId: jpg.id,
        fileName: jpg.name,
        fromParentIds: [...(jpg.parents ?? [])],
        toFolder: 'jpg',
      });
    }
    if (raw) {
      ops.push({
        type: 'move',
        fileId: raw.id,
        fileName: raw.name,
        fromParentIds: [...(raw.parents ?? [])],
        toFolder: 'raw',
      });
    }
    if (jpg) {
      // 捷徑名稱使用 JPG 檔名，指向移動後仍維持相同 ID 的 JPG 檔案
      ops.push({
        type: 'create_shortcut',
        targetFileId: jpg.id,
        shortcutName: jpg.name,
        parentFolder: 'favorites',
      });
      ops.push({
        type: 'create_shortcut',
        targetFileId: jpg.id,
        shortcutName: jpg.name,
        parentFolder: 'global_favorites',
      });
    }
    return ops;
  }

  // decision === 'discard'
  if (jpg) {
    ops.push({
      type: 'move',
      fileId: jpg.id,
      fileName: jpg.name,
      fromParentIds: [...(jpg.parents ?? [])],
      toFolder: 'pending_delete',
    });
  }
  if (raw) {
    ops.push({
      type: 'move',
      fileId: raw.id,
      fileName: raw.name,
      fromParentIds: [...(raw.parents ?? [])],
      toFolder: 'pending_delete',
    });
  }
  return ops;
}

/** 將未分類影片及其附屬檔轉為搬移至「影片/」的 Drive 操作清單 */
export function planVideoMoveActions(videos: DriveFileWithPath[]): DriveOp[] {
  return videos.map((video) => ({
    type: 'move',
    fileId: video.id,
    fileName: video.name,
    fromParentIds: [...(video.parents ?? [])],
    toFolder: 'videos',
  }));
}

/**
 * 針對已執行的操作紀錄產生反向復原操作（依相反順序）：
 * - 搬移檔案 -> 搬回原本的父資料夾
 * - 建立捷徑 -> 將該捷徑丟進垃圾桶（trashed: true，絕不永久刪除）
 */
export function buildUndoOps(executedSteps: ExecutedOpRecord[]): DriveOp[] {
  const undoOps: DriveOp[] = [];

  for (let i = executedSteps.length - 1; i >= 0; i -= 1) {
    const record = executedSteps[i];
    const { op } = record;

    if (op.type === 'move') {
      const originalParentId = op.fromParentIds[0];
      if (originalParentId && record.resolvedToFolderId) {
        undoOps.push({
          type: 'move_to_id',
          fileId: op.fileId,
          fileName: op.fileName,
          fromParentIds: [record.resolvedToFolderId],
          toParentId: originalParentId,
        });
      }
      continue;
    }

    if (op.type === 'create_shortcut' && record.createdShortcutId) {
      undoOps.push({
        type: 'trash',
        fileId: record.createdShortcutId,
        fileName: op.shortcutName,
      });
    }
  }

  return undoOps;
}

export function getDecisionLabel(decision: SortDecision): string {
  switch (decision) {
    case 'keep_jpg':
      return '留 JPG';
    case 'keep_both':
      return '★ 都留';
    case 'discard':
      return '都不留';
  }
}
