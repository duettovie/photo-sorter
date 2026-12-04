import { describe, expect, it, vi } from 'vitest';
import { DRIVE_FOLDER_MIME_TYPE, type DriveFile } from '../drive/types';
import {
  inspectRootFolderCandidate,
  looksLikeImportFolder,
} from './rootFolderGuard';

function makeFile(name: string, mimeType = 'image/jpeg'): DriveFile {
  return { id: name, name, mimeType };
}

function makeFolder(name: string, id = name): DriveFile {
  return { id, name, mimeType: DRIVE_FOLDER_MIME_TYPE };
}

describe('rootFolderGuard', () => {
  it('直接含有 JPG、JPEG、ARW、MP4 或 DCIM 子資料夾時判定為單次匯入', () => {
    expect(looksLikeImportFolder([makeFile('DSC00001.JPG')])).toBe(true);
    expect(looksLikeImportFolder([makeFile('photo.jpeg')])).toBe(true);
    expect(looksLikeImportFolder([makeFile('DSC00001.ARW', 'image/x-sony-arw')])).toBe(true);
    expect(looksLikeImportFolder([makeFile('C0001.MP4', 'video/mp4')])).toBe(true);
    expect(looksLikeImportFolder([makeFolder('DCIM')])).toBe(true);
    expect(looksLikeImportFolder([makeFolder('dcim')])).toBe(true);
  });

  it('只含有一般匯入子資料夾或其他文件時不判定為單次匯入', () => {
    expect(
      looksLikeImportFolder([
        makeFolder('2026-06-20 樣本'),
        makeFolder('★全部精選'),
      ]),
    ).toBe(false);
    expect(looksLikeImportFolder([makeFile('README.txt', 'text/plain')])).toBe(false);
    expect(looksLikeImportFolder([])).toBe(false);
  });

  it('inspectRootFolderCandidate 會優先使用 knownParent，不額外呼叫 getFileMetadata', async () => {
    const driveClient = {
      listFolderChildren: vi.fn().mockResolvedValue([makeFile('DSC00001.JPG')]),
      getFileMetadata: vi.fn(),
    };

    const result = await inspectRootFolderCandidate(driveClient, 'import-1', {
      id: 'camera-root',
      name: '相機',
    });

    expect(result).toEqual({
      looksLikeImport: true,
      parentFolder: { id: 'camera-root', name: '相機' },
    });
    expect(driveClient.getFileMetadata).not.toHaveBeenCalled();
  });

  it('inspectRootFolderCandidate 未提供 knownParent 時會向 Drive 查詢上層資料夾', async () => {
    const driveClient = {
      listFolderChildren: vi.fn().mockResolvedValue([makeFolder('DCIM')]),
      getFileMetadata: vi
        .fn()
        .mockResolvedValueOnce({
          id: 'import-1',
          name: '2026-06-20 樣本',
          mimeType: DRIVE_FOLDER_MIME_TYPE,
          parents: ['camera-root'],
        })
        .mockResolvedValueOnce({
          id: 'camera-root',
          name: '相機',
          mimeType: DRIVE_FOLDER_MIME_TYPE,
        }),
    };

    const result = await inspectRootFolderCandidate(driveClient, 'import-1');

    expect(result).toEqual({
      looksLikeImport: true,
      parentFolder: { id: 'camera-root', name: '相機' },
    });
    expect(driveClient.getFileMetadata).toHaveBeenCalledTimes(2);
  });

  it('inspectRootFolderCandidate 查詢上層失敗時仍回傳 looksLikeImport: true 與 parentFolder: null', async () => {
    const driveClient = {
      listFolderChildren: vi.fn().mockResolvedValue([makeFile('DSC00001.ARW')]),
      getFileMetadata: vi.fn().mockRejectedValue(new Error('network error')),
    };

    const result = await inspectRootFolderCandidate(driveClient, 'import-1');

    expect(result).toEqual({
      looksLikeImport: true,
      parentFolder: null,
    });
  });

  it('inspectRootFolderCandidate 沒有照片與 DCIM 時直接回傳 looksLikeImport: false', async () => {
    const driveClient = {
      listFolderChildren: vi.fn().mockResolvedValue([makeFolder('2026-06-20 樣本')]),
      getFileMetadata: vi.fn(),
    };

    const result = await inspectRootFolderCandidate(driveClient, 'camera-root');

    expect(result).toEqual({
      looksLikeImport: false,
      parentFolder: null,
    });
    expect(driveClient.getFileMetadata).not.toHaveBeenCalled();
  });
});
