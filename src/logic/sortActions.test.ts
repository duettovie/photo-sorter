import { describe, expect, it } from 'vitest';
import type { DriveFileWithPath } from '../drive/types';
import type { PhotoPair } from './pairing';
import {
  buildUndoOps,
  planPairActions,
  planVideoMoveActions,
  type ExecutedOpRecord,
} from './sortActions';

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

const samplePair: PhotoPair = {
  stem: 'DSC01234',
  jpg: makeFile('jpg-1', 'DSC01234.JPG', 'src-folder', 'image/jpeg'),
  raw: makeFile('raw-1', 'DSC01234.ARW', 'src-folder', 'image/x-sony-arw'),
};

describe('planPairActions（三種決定 × 成對照片）', () => {
  it('留 JPG：JPG 搬到 JPG/，RAW 搬到 待刪除/', () => {
    const ops = planPairActions(samplePair, 'keep_jpg');

    expect(ops).toEqual([
      {
        type: 'move',
        fileId: 'jpg-1',
        fileName: 'DSC01234.JPG',
        fromParentIds: ['src-folder'],
        toFolder: 'jpg',
      },
      {
        type: 'move',
        fileId: 'raw-1',
        fileName: 'DSC01234.ARW',
        fromParentIds: ['src-folder'],
        toFolder: 'pending_delete',
      },
    ]);
  });

  it('★ 都留：JPG 搬到 JPG/、RAW 搬到 RAW/，並在 ★精選/ 與 ★全部精選/ 各建指向 JPG 的捷徑', () => {
    const ops = planPairActions(samplePair, 'keep_both');

    expect(ops).toEqual([
      {
        type: 'move',
        fileId: 'jpg-1',
        fileName: 'DSC01234.JPG',
        fromParentIds: ['src-folder'],
        toFolder: 'jpg',
      },
      {
        type: 'move',
        fileId: 'raw-1',
        fileName: 'DSC01234.ARW',
        fromParentIds: ['src-folder'],
        toFolder: 'raw',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'jpg-1',
        shortcutName: 'DSC01234.JPG',
        parentFolder: 'favorites',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'jpg-1',
        shortcutName: 'DSC01234.JPG',
        parentFolder: 'global_favorites',
      },
    ]);
  });

  it('都不留：JPG 與 RAW 皆搬到 待刪除/', () => {
    const ops = planPairActions(samplePair, 'discard');

    expect(ops).toEqual([
      {
        type: 'move',
        fileId: 'jpg-1',
        fileName: 'DSC01234.JPG',
        fromParentIds: ['src-folder'],
        toFolder: 'pending_delete',
      },
      {
        type: 'move',
        fileId: 'raw-1',
        fileName: 'DSC01234.ARW',
        fromParentIds: ['src-folder'],
        toFolder: 'pending_delete',
      },
    ]);
  });
});

describe('planVideoMoveActions 與 buildUndoOps', () => {
  it('影片與附屬檔全部規劃搬至 影片/', () => {
    const videos = [
      makeFile('v1', 'C0001.MP4', 'clip-folder', 'video/mp4'),
      makeFile('x1', 'C0001.XML', 'clip-folder', 'application/xml'),
    ];

    expect(planVideoMoveActions(videos)).toEqual([
      {
        type: 'move',
        fileId: 'v1',
        fileName: 'C0001.MP4',
        fromParentIds: ['clip-folder'],
        toFolder: 'videos',
      },
      {
        type: 'move',
        fileId: 'x1',
        fileName: 'C0001.XML',
        fromParentIds: ['clip-folder'],
        toFolder: 'videos',
      },
    ]);
  });

  it('buildUndoOps 會依相反順序搬回原資料夾，並將捷徑丟垃圾桶', () => {
    const ops = planPairActions(samplePair, 'keep_both');
    const executed: ExecutedOpRecord[] = [
      { op: ops[0], resolvedToFolderId: 'folder-jpg' },
      { op: ops[1], resolvedToFolderId: 'folder-raw' },
      { op: ops[2], createdShortcutId: 'sc-local-1' },
      { op: ops[3], createdShortcutId: 'sc-global-1' },
    ];

    const undoOps = buildUndoOps(executed);

    expect(undoOps).toEqual([
      { type: 'trash', fileId: 'sc-global-1', fileName: 'DSC01234.JPG' },
      { type: 'trash', fileId: 'sc-local-1', fileName: 'DSC01234.JPG' },
      {
        type: 'move_to_id',
        fileId: 'raw-1',
        fileName: 'DSC01234.ARW',
        fromParentIds: ['folder-raw'],
        toParentId: 'src-folder',
      },
      {
        type: 'move_to_id',
        fileId: 'jpg-1',
        fileName: 'DSC01234.JPG',
        fromParentIds: ['folder-jpg'],
        toParentId: 'src-folder',
      },
    ]);
  });
});

describe('planPairActions（三種決定 × 落單照片：規格第 7 節）', () => {
  const jpgOnlyPair: PhotoPair = {
    stem: 'DSC02001',
    jpg: makeFile('jpg-only-1', 'DSC02001.JPG', 'src-folder', 'image/jpeg'),
  };

  const rawOnlyPair: PhotoPair = {
    stem: 'DSC02002',
    raw: makeFile('raw-only-1', 'DSC02002.ARW', 'src-folder', 'image/x-sony-arw'),
  };

  it('只有 JPG：留 JPG -> JPG 搬到 JPG/', () => {
    expect(planPairActions(jpgOnlyPair, 'keep_jpg')).toEqual([
      {
        type: 'move',
        fileId: 'jpg-only-1',
        fileName: 'DSC02001.JPG',
        fromParentIds: ['src-folder'],
        toFolder: 'jpg',
      },
    ]);
  });

  it('只有 JPG：★ 都留 -> JPG 搬到 JPG/，並建兩個指向 JPG 的精選捷徑', () => {
    expect(planPairActions(jpgOnlyPair, 'keep_both')).toEqual([
      {
        type: 'move',
        fileId: 'jpg-only-1',
        fileName: 'DSC02001.JPG',
        fromParentIds: ['src-folder'],
        toFolder: 'jpg',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'jpg-only-1',
        shortcutName: 'DSC02001.JPG',
        parentFolder: 'favorites',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'jpg-only-1',
        shortcutName: 'DSC02001.JPG',
        parentFolder: 'global_favorites',
      },
    ]);
  });

  it('只有 JPG：都不留 -> JPG 搬到 待刪除/', () => {
    expect(planPairActions(jpgOnlyPair, 'discard')).toEqual([
      {
        type: 'move',
        fileId: 'jpg-only-1',
        fileName: 'DSC02001.JPG',
        fromParentIds: ['src-folder'],
        toFolder: 'pending_delete',
      },
    ]);
  });

  it('只有 RAW：留 JPG（留下）-> RAW 搬到 RAW/，不會丟進待刪除', () => {
    expect(planPairActions(rawOnlyPair, 'keep_jpg')).toEqual([
      {
        type: 'move',
        fileId: 'raw-only-1',
        fileName: 'DSC02002.ARW',
        fromParentIds: ['src-folder'],
        toFolder: 'raw',
      },
    ]);
  });

  it('只有 RAW：★ 都留 -> RAW 搬到 RAW/，並在 ★精選/ 與 ★全部精選/ 各建指向該 RAW 的捷徑', () => {
    expect(planPairActions(rawOnlyPair, 'keep_both')).toEqual([
      {
        type: 'move',
        fileId: 'raw-only-1',
        fileName: 'DSC02002.ARW',
        fromParentIds: ['src-folder'],
        toFolder: 'raw',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'raw-only-1',
        shortcutName: 'DSC02002.ARW',
        parentFolder: 'favorites',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'raw-only-1',
        shortcutName: 'DSC02002.ARW',
        parentFolder: 'global_favorites',
      },
    ]);
  });

  it('只有 RAW：都不留 -> RAW 搬到 待刪除/', () => {
    expect(planPairActions(rawOnlyPair, 'discard')).toEqual([
      {
        type: 'move',
        fileId: 'raw-only-1',
        fileName: 'DSC02002.ARW',
        fromParentIds: ['src-folder'],
        toFolder: 'pending_delete',
      },
    ]);
  });

  it('只有 RAW 按 ★ 都留後，buildUndoOps 可將指向 RAW 的兩個捷徑丟垃圾桶並將 RAW 搬回原資料夾', () => {
    const ops = planPairActions(rawOnlyPair, 'keep_both');
    const executed: ExecutedOpRecord[] = [
      { op: ops[0], resolvedToFolderId: 'folder-raw' },
      { op: ops[1], createdShortcutId: 'sc-raw-local' },
      { op: ops[2], createdShortcutId: 'sc-raw-global' },
    ];

    expect(buildUndoOps(executed)).toEqual([
      { type: 'trash', fileId: 'sc-raw-global', fileName: 'DSC02002.ARW' },
      { type: 'trash', fileId: 'sc-raw-local', fileName: 'DSC02002.ARW' },
      {
        type: 'move_to_id',
        fileId: 'raw-only-1',
        fileName: 'DSC02002.ARW',
        fromParentIds: ['folder-raw'],
        toParentId: 'src-folder',
      },
    ]);
  });
});
