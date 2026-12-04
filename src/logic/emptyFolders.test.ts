import { describe, expect, it, vi } from 'vitest';
import type {
  DriveFileWithPath,
  DriveFolderNode,
  DriveFolderTree,
} from '../drive/types';
import {
  findEmptyFoldersToTrash,
  trashEmptyImportFolders,
} from './emptyFolders';

function makeFolder(
  id: string,
  parentId: string,
  pathSegments: string[],
): DriveFolderNode {
  return {
    id,
    name: pathSegments[pathSegments.length - 1] ?? '',
    parentId,
    pathSegments,
  };
}

function makeFile(
  id: string,
  name: string,
  parentId: string,
  pathSegments: string[],
): DriveFileWithPath {
  return {
    id,
    name,
    mimeType: 'application/octet-stream',
    parents: [parentId],
    pathSegments,
    relativePath:
      pathSegments.length > 0 ? `${pathSegments.join('/')}/${name}` : name,
  };
}

describe('findEmptyFoldersToTrash', () => {
  it('絕不處理五個分類資料夾（即使全空）以及匯入資料夾本身', () => {
    const tree: DriveFolderTree = {
      rootFolderId: 'import-root',
      folders: [
        // 防禦性測試：就算不小心把 rootFolderId 放進 folders 也不應處理
        { id: 'import-root', name: '2026-12-03 台南', parentId: 'camera-root', pathSegments: [] },
        makeFolder('f-jpg', 'import-root', ['JPG']),
        makeFolder('f-raw', 'import-root', ['RAW']),
        makeFolder('f-star', 'import-root', ['★精選']),
        makeFolder('f-vid', 'import-root', ['影片']),
        makeFolder('f-del', 'import-root', ['待刪除']),
        // 分類資料夾底下的空子資料夾也絕不處理
        makeFolder('f-del-sub', 'f-del', ['待刪除', 'nested']),
      ],
      files: [],
    };

    expect(findEmptyFoldersToTrash(tree)).toEqual([]);
  });

  it('巢狀的空資料夾會嚴格由最深層往上排列', () => {
    const tree: DriveFolderTree = {
      rootFolderId: 'import-root',
      folders: [
        makeFolder('dcim', 'import-root', ['DCIM']),
        makeFolder('msdcf', 'dcim', ['DCIM', '100MSDCF']),
        makeFolder('priv', 'import-root', ['PRIVATE']),
        makeFolder('m4root', 'priv', ['PRIVATE', 'M4ROOT']),
        makeFolder('clip', 'm4root', ['PRIVATE', 'M4ROOT', 'CLIP']),
        makeFolder('thmbnl', 'm4root', ['PRIVATE', 'M4ROOT', 'THMBNL']),
        makeFolder('f-del', 'import-root', ['待刪除']),
      ],
      files: [],
    };

    const result = findEmptyFoldersToTrash(tree);
    expect(result.map((f) => f.pathSegments.join('/'))).toEqual([
      'PRIVATE/M4ROOT/CLIP',
      'PRIVATE/M4ROOT/THMBNL',
      'DCIM/100MSDCF',
      'PRIVATE/M4ROOT',
      'DCIM',
      'PRIVATE',
    ]);
  });

  it('子資料夾裡還有任何檔案（包含其他檔案）就不處理該資料夾及其祖先', () => {
    const tree: DriveFolderTree = {
      rootFolderId: 'import-root',
      folders: [
        makeFolder('dcim', 'import-root', ['DCIM']),
        makeFolder('d100', 'dcim', ['DCIM', '100MSDCF']),
        makeFolder('d101', 'dcim', ['DCIM', '101MSDCF']),
        makeFolder('priv', 'import-root', ['PRIVATE']),
        makeFolder('m4root', 'priv', ['PRIVATE', 'M4ROOT']),
        makeFolder('clip', 'm4root', ['PRIVATE', 'M4ROOT', 'CLIP']),
      ],
      files: [
        // 101MSDCF 還有一個「其他檔案」，所以 101MSDCF 和 DCIM 都不能動；但 100MSDCF 是空的要清掉
        makeFile('o1', 'SONYCARD.IND', 'd101', ['DCIM', '101MSDCF']),
        // M4ROOT 還有 MEDIAPRO.XML，所以 M4ROOT 和 PRIVATE 不能動；但 CLIP 是空的要清掉
        makeFile('o2', 'MEDIAPRO.XML', 'm4root', ['PRIVATE', 'M4ROOT']),
      ],
    };

    const result = findEmptyFoldersToTrash(tree);
    expect(result.map((f) => f.pathSegments.join('/'))).toEqual([
      'PRIVATE/M4ROOT/CLIP',
      'DCIM/100MSDCF',
    ]);
  });

  it('匯入資料夾根目錄有其他檔案時，不影響已清空的子資料夾被處理', () => {
    const tree: DriveFolderTree = {
      rootFolderId: 'import-root',
      folders: [
        makeFolder('dcim', 'import-root', ['DCIM']),
        makeFolder('d100', 'dcim', ['DCIM', '100MSDCF']),
      ],
      files: [makeFile('root-other', 'AVF_INFO.BIN', 'import-root', [])],
    };

    const result = findEmptyFoldersToTrash(tree);
    expect(result.map((f) => f.pathSegments.join('/'))).toEqual([
      'DCIM/100MSDCF',
      'DCIM',
    ]);
  });
});

describe('trashEmptyImportFolders', () => {
  it('會排除分類資料夾掃描，並依最深層往上逐一呼叫 trashFile', async () => {
    const listFolderTree = vi.fn(async (): Promise<DriveFolderTree> => ({
      rootFolderId: 'import-1',
      folders: [
        makeFolder('dcim', 'import-1', ['DCIM']),
        makeFolder('d100', 'dcim', ['DCIM', '100MSDCF']),
      ],
      files: [],
    }));
    const trashFile = vi.fn(async (id: string) => ({
      id,
      name: id,
      mimeType: 'application/vnd.google-apps.folder',
    }));

    const result = await trashEmptyImportFolders(
      { listFolderTree, trashFile },
      'import-1',
    );

    expect(listFolderTree).toHaveBeenCalledTimes(1);
    expect(trashFile.mock.calls.map((c) => c[0])).toEqual(['d100', 'dcim']);
    expect(result.trashedFolders.map((f) => f.id)).toEqual(['d100', 'dcim']);
    expect(result.failedFolders).toEqual([]);
  });

  it('最深層資料夾移入垃圾桶失敗時，會略過其父資料夾避免誤刪', async () => {
    const listFolderTree = vi.fn(async (): Promise<DriveFolderTree> => ({
      rootFolderId: 'import-1',
      folders: [
        makeFolder('dcim', 'import-1', ['DCIM']),
        makeFolder('d100', 'dcim', ['DCIM', '100MSDCF']),
      ],
      files: [],
    }));
    const trashFile = vi.fn(async (id: string) => {
      if (id === 'd100') {
        throw new Error('暫時性網路錯誤');
      }
      return { id, name: id, mimeType: 'application/vnd.google-apps.folder' };
    });

    const result = await trashEmptyImportFolders(
      { listFolderTree, trashFile },
      'import-1',
    );

    expect(trashFile).toHaveBeenCalledTimes(1);
    expect(trashFile).toHaveBeenCalledWith('d100');
    expect(result.trashedFolders).toEqual([]);
    expect(result.failedFolders).toHaveLength(2);
  });
});
