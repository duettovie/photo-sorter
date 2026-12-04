import {
  DRIVE_FOLDER_MIME_TYPE,
  type DriveClient,
  type DriveFile,
} from '../drive';
import type { RootFolderConfig } from '../storage/rootFolder';
import { parseFilename } from './pairing';

const IMPORT_MEDIA_EXTENSIONS = new Set(['.jpg', '.jpeg', '.arw', '.mp4']);

/**
 * 判斷資料夾的直接子項目是否看起來像「單次匯入資料夾」而不是根資料夾：
 * - 直接含有 JPG、JPEG、ARW 或 MP4 檔案
 * - 或直接含有名為 DCIM（不分大小寫）的子資料夾
 */
export function looksLikeImportFolder(
  children: ReadonlyArray<Pick<DriveFile, 'name' | 'mimeType'>>,
): boolean {
  for (const item of children) {
    if (item.mimeType === DRIVE_FOLDER_MIME_TYPE) {
      if (item.name.trim().toLowerCase() === 'dcim') {
        return true;
      }
      continue;
    }

    const { ext } = parseFilename(item.name);
    if (IMPORT_MEDIA_EXTENSIONS.has(ext)) {
      return true;
    }
  }

  return false;
}

export interface RootFolderInspection {
  looksLikeImport: boolean;
  parentFolder: RootFolderConfig | null;
}

/**
 * 檢查指定資料夾是否直接含有照片／影片或 DCIM 子資料夾；
 * 若是，回傳其上一層資料夾資訊（可由呼叫端直接傳入 knownParent，或自動向 Drive 查詢）。
 */
export async function inspectRootFolderCandidate(
  driveClient: Pick<DriveClient, 'listFolderChildren' | 'getFileMetadata'>,
  folderId: string,
  knownParent?: RootFolderConfig | null,
): Promise<RootFolderInspection> {
  const children = await driveClient.listFolderChildren(folderId);
  const looksLikeImport = looksLikeImportFolder(children);
  if (!looksLikeImport) {
    return { looksLikeImport: false, parentFolder: null };
  }

  if (knownParent !== undefined) {
    return { looksLikeImport: true, parentFolder: knownParent };
  }

  if (folderId === 'root') {
    return { looksLikeImport: true, parentFolder: null };
  }

  try {
    const meta = await driveClient.getFileMetadata(folderId);
    const parentId = meta.parents?.[0];
    if (!parentId) {
      return { looksLikeImport: true, parentFolder: null };
    }
    const parentMeta = await driveClient.getFileMetadata(parentId);
    return {
      looksLikeImport: true,
      parentFolder: {
        id: parentMeta.id,
        name: parentMeta.name,
      },
    };
  } catch {
    return { looksLikeImport: true, parentFolder: null };
  }
}
