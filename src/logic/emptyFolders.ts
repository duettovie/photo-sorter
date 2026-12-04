import type { DriveClient } from '../drive/client';
import {
  DRIVE_FOLDER_MIME_TYPE,
  type DriveFolderNode,
  type DriveFolderTree,
} from '../drive/types';
import { CLASSIFIED_FOLDER_NAMES } from './pairing';

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
}

function toPathKey(segments: ReadonlyArray<string>): string {
  return segments.join('/');
}

/**
 * 從匯入資料夾的目錄樹中，找出可以丟進垃圾桶的空子資料夾：
 * - 絕不處理匯入資料夾本身（rootFolderId）
 * - 絕不處理五個分類資料夾（JPG/、RAW/、★精選/、影片/、待刪除/）及其底下任何子資料夾
 * - 子資料夾或其任何深層子資料夾裡只要還有任何檔案（包含其他檔案），就不會被處理
 * - 回傳順序嚴格從最深的一層往上排列，確保逐一丟進垃圾桶時先清子層再清父層
 */
export function findEmptyFoldersToTrash(tree: DriveFolderTree): DriveFolderNode[] {
  const folderById = new Map<string, DriveFolderNode>();
  const folderIdByPath = new Map<string, string>();

  for (const folder of tree.folders) {
    if (folder.id === tree.rootFolderId) {
      continue;
    }
    if (folder.pathSegments.length === 0) {
      continue;
    }
    folderById.set(folder.id, folder);
    folderIdByPath.set(toPathKey(folder.pathSegments), folder.id);
  }

  // 建立父資料夾 -> 直接子資料夾 ID 列表
  const childFolderIds = new Map<string, string[]>();
  for (const folder of folderById.values()) {
    const list = childFolderIds.get(folder.parentId) ?? [];
    list.push(folder.id);
    childFolderIds.set(folder.parentId, list);
  }

  // 標記直接含有任何非資料夾檔案的資料夾
  const foldersWithDirectFiles = new Set<string>();
  for (const file of tree.files) {
    if (file.mimeType === DRIVE_FOLDER_MIME_TYPE) {
      continue;
    }

    if (file.parents) {
      for (const parentId of file.parents) {
        if (folderById.has(parentId)) {
          foldersWithDirectFiles.add(parentId);
        }
      }
    }

    if (file.pathSegments.length > 0) {
      const pathFolderId = folderIdByPath.get(toPathKey(file.pathSegments));
      if (pathFolderId) {
        foldersWithDirectFiles.add(pathFolderId);
      }
    }
  }

  // 只考慮「不在五個分類資料夾內」的候選資料夾，依深度由深到淺排序
  const candidates = Array.from(folderById.values())
    .filter((folder) => !CLASSIFIED_FOLDER_NAMES.has(folder.pathSegments[0]))
    .sort((a, b) => {
      if (b.pathSegments.length !== a.pathSegments.length) {
        return b.pathSegments.length - a.pathSegments.length;
      }
      return compareText(toPathKey(a.pathSegments), toPathKey(b.pathSegments));
    });

  // 自底向上判斷哪些候選資料夾是完全空的
  const emptyFolderIds = new Set<string>();
  const orderedResult: DriveFolderNode[] = [];

  for (const folder of candidates) {
    if (foldersWithDirectFiles.has(folder.id)) {
      continue;
    }

    const children = childFolderIds.get(folder.id) ?? [];
    const allChildrenEmpty = children.every((childId) => emptyFolderIds.has(childId));
    if (!allChildrenEmpty) {
      continue;
    }

    emptyFolderIds.add(folder.id);
    orderedResult.push(folder);
  }

  return orderedResult;
}

export interface EmptyFolderCleanupProgress {
  completed: number;
  total: number;
  currentFolderPath?: string;
}

export interface EmptyFolderCleanupResult {
  trashedFolders: DriveFolderNode[];
  failedFolders: Array<{ folder: DriveFolderNode; error: string }>;
}

/**
 * 掃描匯入資料夾並將已清空的原始上傳子資料夾依最深層往上順序丟進 Drive 垃圾桶（trashed: true）。
 * 若某個子資料夾丟進垃圾桶失敗，會略過其父資料夾，避免誤將仍有未處理子資料夾的父層丟進垃圾桶。
 */
export async function trashEmptyImportFolders(
  driveClient: Pick<DriveClient, 'listFolderTree' | 'trashFile'>,
  importFolderId: string,
  onProgress?: (progress: EmptyFolderCleanupProgress) => void,
): Promise<EmptyFolderCleanupResult> {
  const tree = await driveClient.listFolderTree(importFolderId, {
    excludeTopLevelNames: CLASSIFIED_FOLDER_NAMES,
  });

  const foldersToTrash = findEmptyFoldersToTrash(tree);
  const trashedFolders: DriveFolderNode[] = [];
  const failedFolders: Array<{ folder: DriveFolderNode; error: string }> = [];
  const failedFolderIds = new Set<string>();

  const total = foldersToTrash.length;
  onProgress?.({ completed: 0, total });

  for (let i = 0; i < foldersToTrash.length; i += 1) {
    const folder = foldersToTrash[i];
    const folderPath = toPathKey(folder.pathSegments);

    // 若任何子孫資料夾清理失敗，跳過該祖先資料夾
    const hasFailedDescendant = Array.from(failedFolderIds).some((failedId) => {
      const failedNode = foldersToTrash.find((item) => item.id === failedId);
      if (!failedNode) {
        return false;
      }
      const failedPath = toPathKey(failedNode.pathSegments);
      return failedPath.startsWith(`${folderPath}/`);
    });

    if (hasFailedDescendant) {
      failedFolderIds.add(folder.id);
      failedFolders.push({
        folder,
        error: '因底層子資料夾未能移入垃圾桶，已略過此資料夾。',
      });
      onProgress?.({ completed: i + 1, total, currentFolderPath: folderPath });
      continue;
    }

    onProgress?.({ completed: i, total, currentFolderPath: folderPath });

    try {
      await driveClient.trashFile(folder.id);
      trashedFolders.push(folder);
    } catch (err: unknown) {
      failedFolderIds.add(folder.id);
      const message = err instanceof Error ? err.message : '移入垃圾桶失敗';
      failedFolders.push({ folder, error: message });
    }

    onProgress?.({ completed: i + 1, total, currentFolderPath: folderPath });
  }

  return {
    trashedFolders,
    failedFolders,
  };
}
