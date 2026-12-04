import type { DriveClient } from '../drive/client';
import { GLOBAL_FAVORITES_FOLDER_NAME, PENDING_DELETE_FOLDER_NAME } from './pairing';

export type TargetFolderKey =
  | 'jpg'
  | 'raw'
  | 'favorites'
  | 'videos'
  | 'pending_delete'
  | 'global_favorites';

export const TARGET_FOLDER_NAMES: Record<TargetFolderKey, string> = {
  jpg: 'JPG',
  raw: 'RAW',
  favorites: '★精選',
  videos: '影片',
  pending_delete: PENDING_DELETE_FOLDER_NAME,
  global_favorites: GLOBAL_FAVORITES_FOLDER_NAME,
};

export interface FolderResolver {
  getFolderId(key: TargetFolderKey): Promise<string>;
}

/**
 * 懶建立並快取分類過程中需要的子資料夾 ID。
 * - 每個目標資料夾只有在第一次真正用到時才會呼叫 findOrCreateSubfolder。
 * - 並行請求同一個資料夾時共用同一個 Promise，避免在 Drive 建出重複的同名資料夾。
 * - 若查詢／建立失敗，會自動移除失敗的 Promise，讓重試機制能再次嘗試。
 */
export class DriveFolderCache implements FolderResolver {
  private readonly driveClient: Pick<DriveClient, 'findOrCreateSubfolder'>;
  private readonly rootFolderId: string;
  private readonly importFolderId: string;
  private readonly cache = new Map<TargetFolderKey, Promise<string>>();

  constructor(
    driveClient: Pick<DriveClient, 'findOrCreateSubfolder'>,
    rootFolderId: string,
    importFolderId: string,
  ) {
    this.driveClient = driveClient;
    this.rootFolderId = rootFolderId;
    this.importFolderId = importFolderId;
  }

  getFolderId(key: TargetFolderKey): Promise<string> {
    const existing = this.cache.get(key);
    if (existing) {
      return existing;
    }

    const parentId =
      key === 'global_favorites' ? this.rootFolderId : this.importFolderId;
    const folderName = TARGET_FOLDER_NAMES[key];

    const promise = this.driveClient
      .findOrCreateSubfolder(parentId, folderName)
      .then((folder) => folder.id)
      .catch((error: unknown) => {
        this.cache.delete(key);
        throw error;
      });

    this.cache.set(key, promise);
    return promise;
  }
}
