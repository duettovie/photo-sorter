import { describe, expect, it } from 'vitest';
import type { DriveFile, DriveFileWithPath } from '../drive/types';
import {
  applyRescueToGroups,
  findMatchingJpgForStem,
  getPendingGroupKindLabel,
  groupPendingDeleteFiles,
  planRescueActions,
  summarizePendingGroups,
  type PendingDeleteGroup,
} from './pendingReview';

function makePendingFile(
  id: string,
  name: string,
  size = '1000',
  mimeType?: string,
): DriveFileWithPath {
  const resolvedMime =
    mimeType ??
    (name.toLowerCase().endsWith('.arw')
      ? 'image/x-sony-arw'
      : name.toLowerCase().endsWith('.jpg') || name.toLowerCase().endsWith('.jpeg')
        ? 'image/jpeg'
        : 'application/octet-stream');
  return {
    id,
    name,
    mimeType: resolvedMime,
    size,
    parents: ['pending-delete-folder'],
    pathSegments: [],
    relativePath: name,
  };
}

describe('groupPendingDeleteFiles 與統計', () => {
  it('能將待刪除檔案配對為 JPG＋RAW、只有 RAW 與只有 JPG', () => {
    const files = [
      makePendingFile('r1', 'DSC00001.ARW', '24000000'),
      makePendingFile('j1', 'DSC00001.JPG', '5000000'),
      makePendingFile('r2', 'DSC00002.ARW', '25000000'),
      makePendingFile('j3', 'DSC00003.JPG', '4500000'),
    ];

    const groups = groupPendingDeleteFiles(files);

    expect(groups).toHaveLength(3);
    expect(groups[0]).toMatchObject({
      stem: 'DSC00001',
      kind: 'pair',
      jpg: { id: 'j1' },
      raw: { id: 'r1' },
    });
    expect(groups[1]).toMatchObject({
      stem: 'DSC00002',
      kind: 'raw_only',
      raw: { id: 'r2' },
    });
    expect(groups[2]).toMatchObject({
      stem: 'DSC00003',
      kind: 'jpg_only',
      jpg: { id: 'j3' },
    });

    expect(getPendingGroupKindLabel('pair')).toBe('JPG＋RAW');
    expect(getPendingGroupKindLabel('raw_only')).toBe('只有 RAW');
    expect(getPendingGroupKindLabel('jpg_only')).toBe('只有 JPG');

    const summary = summarizePendingGroups(groups);
    expect(summary.groupCount).toBe(3);
    expect(summary.fileCount).toBe(4);
    expect(summary.totalBytes).toBe(58500000);
  });

  it('findMatchingJpgForStem 不分大小寫尋找 JPG/ 資料夾中的同名 JPG', () => {
    const jpgFolderFiles: DriveFile[] = [
      { id: 'jpg-in-folder', name: 'DSC00002.JPG', mimeType: 'image/jpeg' },
      { id: 'jpg-other', name: 'DSC00099.jpeg', mimeType: 'image/jpeg' },
    ];

    expect(findMatchingJpgForStem('dsc00002', jpgFolderFiles)?.id).toBe('jpg-in-folder');
    expect(findMatchingJpgForStem('DSC00099', jpgFolderFiles)?.id).toBe('jpg-other');
    expect(findMatchingJpgForStem('DSC00005', jpgFolderFiles)).toBeUndefined();
  });
});

describe('planRescueActions（待刪除救回規則）', () => {
  const pairGroup: PendingDeleteGroup = {
    id: 'j1:r1',
    stem: 'DSC00001',
    kind: 'pair',
    jpg: makePendingFile('j1', 'DSC00001.JPG', '5000000'),
    raw: makePendingFile('r1', 'DSC00001.ARW', '24000000'),
  };

  const rawOnlyGroup: PendingDeleteGroup = {
    id: 'r2',
    stem: 'DSC00002',
    kind: 'raw_only',
    raw: makePendingFile('r2', 'DSC00002.ARW', '25000000'),
  };

  const jpgOnlyGroup: PendingDeleteGroup = {
    id: 'j3',
    stem: 'DSC00003',
    kind: 'jpg_only',
    jpg: makePendingFile('j3', 'DSC00003.JPG', '4500000'),
  };

  const existingJpgInFolder: DriveFile = {
    id: 'existing-jpg-2',
    name: 'DSC00002.JPG',
    mimeType: 'image/jpeg',
    parents: ['jpg-folder-id'],
  };

  it('JPG＋RAW 選「救回：留 JPG」：只把 JPG 搬到 JPG/，RAW 留在待刪除/', () => {
    expect(planRescueActions(pairGroup, 'keep_jpg')).toEqual([
      {
        type: 'move',
        fileId: 'j1',
        fileName: 'DSC00001.JPG',
        fromParentIds: ['pending-delete-folder'],
        toFolder: 'jpg',
      },
    ]);
  });

  it('JPG＋RAW 選「救回：★ 都留」：JPG 搬到 JPG/、RAW 搬到 RAW/，並建兩個指向 JPG 的捷徑', () => {
    expect(planRescueActions(pairGroup, 'keep_both')).toEqual([
      {
        type: 'move',
        fileId: 'j1',
        fileName: 'DSC00001.JPG',
        fromParentIds: ['pending-delete-folder'],
        toFolder: 'jpg',
      },
      {
        type: 'move',
        fileId: 'r1',
        fileName: 'DSC00001.ARW',
        fromParentIds: ['pending-delete-folder'],
        toFolder: 'raw',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'j1',
        shortcutName: 'DSC00001.JPG',
        parentFolder: 'favorites',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'j1',
        shortcutName: 'DSC00001.JPG',
        parentFolder: 'global_favorites',
      },
    ]);
  });

  it('只有 RAW（JPG 已在 JPG/）選「救回：★ 都留」：RAW 搬到 RAW/，並為 JPG/ 裡同名 JPG 建精選捷徑', () => {
    expect(planRescueActions(rawOnlyGroup, 'keep_both', existingJpgInFolder)).toEqual([
      {
        type: 'move',
        fileId: 'r2',
        fileName: 'DSC00002.ARW',
        fromParentIds: ['pending-delete-folder'],
        toFolder: 'raw',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'existing-jpg-2',
        shortcutName: 'DSC00002.JPG',
        parentFolder: 'favorites',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'existing-jpg-2',
        shortcutName: 'DSC00002.JPG',
        parentFolder: 'global_favorites',
      },
    ]);
  });

  it('只有 RAW（原本就是落單 RAW、JPG/ 裡無同名 JPG）選「救回：★ 都留」：RAW 搬到 RAW/，捷徑指向該 RAW', () => {
    expect(planRescueActions(rawOnlyGroup, 'keep_both', undefined)).toEqual([
      {
        type: 'move',
        fileId: 'r2',
        fileName: 'DSC00002.ARW',
        fromParentIds: ['pending-delete-folder'],
        toFolder: 'raw',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'r2',
        shortcutName: 'DSC00002.ARW',
        parentFolder: 'favorites',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'r2',
        shortcutName: 'DSC00002.ARW',
        parentFolder: 'global_favorites',
      },
    ]);
  });

  it('只有 RAW 選「救回：留 JPG」：把 RAW 搬到 RAW/', () => {
    expect(planRescueActions(rawOnlyGroup, 'keep_jpg', existingJpgInFolder)).toEqual([
      {
        type: 'move',
        fileId: 'r2',
        fileName: 'DSC00002.ARW',
        fromParentIds: ['pending-delete-folder'],
        toFolder: 'raw',
      },
    ]);
  });

  it('只有 JPG 選「救回：留 JPG」與「救回：★ 都留」', () => {
    expect(planRescueActions(jpgOnlyGroup, 'keep_jpg')).toEqual([
      {
        type: 'move',
        fileId: 'j3',
        fileName: 'DSC00003.JPG',
        fromParentIds: ['pending-delete-folder'],
        toFolder: 'jpg',
      },
    ]);

    expect(planRescueActions(jpgOnlyGroup, 'keep_both')).toEqual([
      {
        type: 'move',
        fileId: 'j3',
        fileName: 'DSC00003.JPG',
        fromParentIds: ['pending-delete-folder'],
        toFolder: 'jpg',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'j3',
        shortcutName: 'DSC00003.JPG',
        parentFolder: 'favorites',
      },
      {
        type: 'create_shortcut',
        targetFileId: 'j3',
        shortcutName: 'DSC00003.JPG',
        parentFolder: 'global_favorites',
      },
    ]);
  });

  it('applyRescueToGroups：JPG＋RAW 救回留 JPG 後保留為只有 RAW；其他皆移出清單', () => {
    const initial = [pairGroup, rawOnlyGroup, jpgOnlyGroup];

    const afterPairKeepJpg = applyRescueToGroups(initial, 'j1:r1', 'keep_jpg');
    expect(afterPairKeepJpg).toHaveLength(3);
    expect(afterPairKeepJpg[0]).toMatchObject({
      id: 'r1',
      stem: 'DSC00001',
      kind: 'raw_only',
      raw: { id: 'r1' },
    });
    expect(afterPairKeepJpg[0].jpg).toBeUndefined();

    const afterPairKeepBoth = applyRescueToGroups(initial, 'j1:r1', 'keep_both');
    expect(afterPairKeepBoth.map((g) => g.id)).toEqual(['r2', 'j3']);

    const afterRawRescue = applyRescueToGroups(initial, 'r2', 'keep_both');
    expect(afterRawRescue.map((g) => g.id)).toEqual(['j1:r1', 'j3']);
  });
});
