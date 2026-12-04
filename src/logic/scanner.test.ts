import { describe, expect, it, vi } from 'vitest';
import { DRIVE_FOLDER_MIME_TYPE, type DriveFileWithPath } from '../drive';
import { scanImportFolders } from './scanner';

function fileWithPath(
  id: string,
  name: string,
  pathSegments: string[],
  mimeType: string,
): DriveFileWithPath {
  return {
    id,
    name,
    mimeType,
    pathSegments,
    relativePath: pathSegments.length > 0 ? `${pathSegments.join('/')}/${name}` : name,
  };
}

describe('scanImportFolders', () => {
  it('會排除「★全部精選」並正確彙整每個匯入資料夾的統計數字', async () => {
    const listSubfolders = vi.fn(async () => [
      { id: 'fav', name: '★全部精選', mimeType: DRIVE_FOLDER_MIME_TYPE },
      { id: 'trip1', name: '2026-12-03 台南', mimeType: DRIVE_FOLDER_MIME_TYPE },
      { id: 'trip2', name: '2026-11-20 已整理完', mimeType: DRIVE_FOLDER_MIME_TYPE },
    ]);

    const listFilesRecursive = vi.fn(async (folderId: string) => {
      if (folderId === 'trip1') {
        return [
          fileWithPath('1', 'DSC00001.JPG', ['DCIM', '100MSDCF'], 'image/jpeg'),
          fileWithPath('2', 'DSC00001.ARW', ['DCIM', '100MSDCF'], 'image/x-sony-arw'),
          fileWithPath('3', 'DSC00002.JPG', ['DCIM', '100MSDCF'], 'image/jpeg'),
          fileWithPath('4', 'C0001.MP4', ['PRIVATE', 'M4ROOT', 'CLIP'], 'video/mp4'),
          fileWithPath('5', 'C0001.XML', ['PRIVATE', 'M4ROOT', 'CLIP'], 'application/xml'),
          fileWithPath('6', 'SONYCARD.IND', [], 'application/octet-stream'),
          fileWithPath('7', 'DSC00009.ARW', ['待刪除'], 'image/x-sony-arw'),
        ];
      }
      return [
        fileWithPath('8', 'DSC00100.JPG', ['JPG'], 'image/jpeg'),
        fileWithPath('9', 'DSC00100.ARW', ['RAW'], 'image/x-sony-arw'),
      ];
    });

    const progressEvents: number[] = [];
    const results = await scanImportFolders(
      { listSubfolders, listFilesRecursive },
      'root-camera',
      (p) => progressEvents.push(p.completed),
    );

    expect(listFilesRecursive).toHaveBeenCalledTimes(2);
    expect(listFilesRecursive).not.toHaveBeenCalledWith('fav');

    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      folder: { id: 'trip1', name: '2026-12-03 台南' },
      unclassifiedPhotoCount: 2,
      orphanPhotoCount: 1,
      videoCount: 2,
      otherFileCount: 1,
      pendingDeleteCount: 1,
      needsAttention: true,
    });
    expect(results[1]).toMatchObject({
      folder: { id: 'trip2', name: '2026-11-20 已整理完' },
      unclassifiedPhotoCount: 0,
      orphanPhotoCount: 0,
      videoCount: 0,
      otherFileCount: 0,
      pendingDeleteCount: 0,
      needsAttention: false,
    });
    expect(progressEvents).toContain(0);
    expect(progressEvents).toContain(2);
  });
});
