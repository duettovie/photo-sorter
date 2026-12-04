import { describe, expect, it, vi } from 'vitest';
import { DRIVE_FOLDER_MIME_TYPE } from '../drive/types';
import { DriveFolderCache } from './folderCache';

describe('DriveFolderCache', () => {
  it('第一次用到各個資料夾才查詢／建立，之後重用快取不重複呼叫 API', async () => {
    const findOrCreateSubfolder = vi.fn(async (parentId: string, name: string) => ({
      id: `${parentId}:${name}`,
      name,
      mimeType: DRIVE_FOLDER_MIME_TYPE,
    }));

    const cache = new DriveFolderCache(
      { findOrCreateSubfolder },
      'root-camera',
      'import-tainan',
    );

    expect(findOrCreateSubfolder).not.toHaveBeenCalled();

    const jpg1 = await cache.getFolderId('jpg');
    const jpg2 = await cache.getFolderId('jpg');
    const globalFav = await cache.getFolderId('global_favorites');
    const localFav = await cache.getFolderId('favorites');

    expect(jpg1).toBe('import-tainan:JPG');
    expect(jpg2).toBe('import-tainan:JPG');
    expect(globalFav).toBe('root-camera:★全部精選');
    expect(localFav).toBe('import-tainan:★精選');
    expect(findOrCreateSubfolder).toHaveBeenCalledTimes(3);
  });

  it('並行請求同一個資料夾時只會呼叫一次 findOrCreateSubfolder，失敗後會清除快取允許重試', async () => {
    let attempt = 0;
    const findOrCreateSubfolder = vi.fn(async (parentId: string, name: string) => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('暫時網路錯誤');
      }
      return {
        id: `${parentId}:${name}`,
        name,
        mimeType: DRIVE_FOLDER_MIME_TYPE,
      };
    });

    const cache = new DriveFolderCache(
      { findOrCreateSubfolder },
      'root-camera',
      'import-tainan',
    );

    // 第一次並行請求失敗後應移除快取
    await expect(
      Promise.all([cache.getFolderId('raw'), cache.getFolderId('raw')]),
    ).rejects.toThrow('暫時網路錯誤');
    expect(findOrCreateSubfolder).toHaveBeenCalledTimes(1);

    // 再次請求應能重新嘗試並成功快取
    const [raw1, raw2] = await Promise.all([
      cache.getFolderId('raw'),
      cache.getFolderId('raw'),
    ]);
    expect(raw1).toBe('import-tainan:RAW');
    expect(raw2).toBe('import-tainan:RAW');
    expect(findOrCreateSubfolder).toHaveBeenCalledTimes(2);
  });
});
