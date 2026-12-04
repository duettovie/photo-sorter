import {
  DRIVE_FOLDER_MIME_TYPE,
  type DriveFile,
  type DriveFileWithPath,
} from '../drive/types';
import { parseFilename } from './pairing';
import type { DriveOp } from './sortActions';
import { parseFileSizeBytes } from './storageStats';

export type RescueDecision = 'keep_jpg' | 'keep_both';

export type PendingDeleteGroupKind = 'pair' | 'raw_only' | 'jpg_only' | 'other';

export interface PendingDeleteGroup {
  /** 唯一識別鍵，用於 React key 與清單更新 */
  id: string;
  /** 顯示用檔名主體（其他類型則為完整檔名） */
  stem: string;
  kind: PendingDeleteGroupKind;
  jpg?: DriveFileWithPath;
  raw?: DriveFileWithPath;
  /** 若待刪除資料夾內有非 JPG/ARW 的檔案，仍保留以供丟進垃圾桶 */
  otherFile?: DriveFileWithPath;
}

const JPG_EXTENSIONS = new Set(['.jpg', '.jpeg']);
const RAW_EXTENSIONS = new Set(['.arw']);

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
}

/** 取得待刪除格子的類型標示文字 */
export function getPendingGroupKindLabel(kind: PendingDeleteGroupKind): string {
  switch (kind) {
    case 'pair':
      return 'JPG＋RAW';
    case 'raw_only':
      return '只有 RAW';
    case 'jpg_only':
      return '只有 JPG';
    case 'other':
      return '其他檔案';
  }
}

/** 取得單一待刪除群組內包含的所有檔案 */
export function getPendingGroupFiles(group: PendingDeleteGroup): DriveFileWithPath[] {
  const files: DriveFileWithPath[] = [];
  if (group.jpg) {
    files.push(group.jpg);
  }
  if (group.raw) {
    files.push(group.raw);
  }
  if (group.otherFile) {
    files.push(group.otherFile);
  }
  return files;
}

/** 取得單一待刪除群組的總位元組數 */
export function getPendingGroupSizeBytes(group: PendingDeleteGroup): number {
  return getPendingGroupFiles(group).reduce(
    (sum, file) => sum + parseFileSizeBytes(file.size),
    0,
  );
}

/** 計算所有待刪除群組的檔案總數與總位元組數 */
export function summarizePendingGroups(groups: ReadonlyArray<PendingDeleteGroup>): {
  groupCount: number;
  fileCount: number;
  totalBytes: number;
  allFiles: DriveFileWithPath[];
} {
  const allFiles: DriveFileWithPath[] = [];
  let totalBytes = 0;

  for (const group of groups) {
    const files = getPendingGroupFiles(group);
    for (const file of files) {
      allFiles.push(file);
      totalBytes += parseFileSizeBytes(file.size);
    }
  }

  return {
    groupCount: groups.length,
    fileCount: allFiles.length,
    totalBytes,
    allFiles,
  };
}

/**
 * 將「待刪除/」資料夾中的所有檔案依檔名主體（不分大小寫）配對成縮圖牆群組：
 * - 同主體同時有 JPG 與 RAW -> 合併成一格「JPG＋RAW」
 * - 只有 RAW -> 「只有 RAW」（通常代表當初選了「留 JPG」）
 * - 只有 JPG -> 「只有 JPG」
 * - 其餘非照片檔 -> 保留為「其他檔案」，避免漏丟垃圾桶
 */
export function groupPendingDeleteFiles(
  files: ReadonlyArray<DriveFileWithPath>,
): PendingDeleteGroup[] {
  const sorted = [...files]
    .filter((file) => file.mimeType !== DRIVE_FOLDER_MIME_TYPE)
    .sort(
      (a, b) => compareText(a.name, b.name) || compareText(a.relativePath, b.relativePath),
    );

  const buckets = new Map<
    string,
    { jpgs: DriveFileWithPath[]; raws: DriveFileWithPath[] }
  >();
  const others: DriveFileWithPath[] = [];

  for (const file of sorted) {
    const parsed = parseFilename(file.name);
    if (JPG_EXTENSIONS.has(parsed.ext)) {
      const bucket = buckets.get(parsed.normalizedStem) ?? { jpgs: [], raws: [] };
      bucket.jpgs.push(file);
      buckets.set(parsed.normalizedStem, bucket);
    } else if (RAW_EXTENSIONS.has(parsed.ext)) {
      const bucket = buckets.get(parsed.normalizedStem) ?? { jpgs: [], raws: [] };
      bucket.raws.push(file);
      buckets.set(parsed.normalizedStem, bucket);
    } else {
      others.push(file);
    }
  }

  const groups: PendingDeleteGroup[] = [];

  for (const bucket of buckets.values()) {
    const matchedCount = Math.min(bucket.jpgs.length, bucket.raws.length);
    for (let i = 0; i < matchedCount; i += 1) {
      const jpg = bucket.jpgs[i];
      const raw = bucket.raws[i];
      groups.push({
        id: `${jpg.id}:${raw.id}`,
        stem: parseFilename(jpg.name).stem,
        kind: 'pair',
        jpg,
        raw,
      });
    }

    for (let i = matchedCount; i < bucket.jpgs.length; i += 1) {
      const jpg = bucket.jpgs[i];
      groups.push({
        id: jpg.id,
        stem: parseFilename(jpg.name).stem,
        kind: 'jpg_only',
        jpg,
      });
    }

    for (let i = matchedCount; i < bucket.raws.length; i += 1) {
      const raw = bucket.raws[i];
      groups.push({
        id: raw.id,
        stem: parseFilename(raw.name).stem,
        kind: 'raw_only',
        raw,
      });
    }
  }

  for (const file of others) {
    groups.push({
      id: file.id,
      stem: file.name,
      kind: 'other',
      otherFile: file,
    });
  }

  groups.sort(
    (a, b) => compareText(a.stem, b.stem) || compareText(a.id, b.id),
  );

  return groups;
}

/**
 * 在「JPG/」資料夾中尋找與指定主體同名的 JPG 檔案（不分大小寫）。
 */
export function findMatchingJpgForStem(
  stem: string,
  jpgFolderFiles: ReadonlyArray<DriveFile>,
): DriveFile | undefined {
  const normalizedTarget = stem.toLowerCase();
  for (const file of jpgFolderFiles) {
    const parsed = parseFilename(file.name);
    if (JPG_EXTENSIONS.has(parsed.ext) && parsed.normalizedStem === normalizedTarget) {
      return file;
    }
  }
  return undefined;
}

/**
 * 規劃從「待刪除/」救回一組照片的 Drive 操作（規格 6.2、第 7 節、第 8 節）：
 *
 * 1. JPG＋RAW（當初選「都不留」，兩者都在 待刪除/）：
 *    - 救回：留 JPG -> JPG 搬到 JPG/（RAW 留在 待刪除/ 不動）
 *    - 救回：★ 都留 -> JPG 搬到 JPG/、RAW 搬到 RAW/，並在 ★精選/ 與 ★全部精選/ 建指向該 JPG 的捷徑
 *
 * 2. 只有 RAW（當初選「留 JPG」所以 JPG 已在 JPG/ 裡，或原本就是落單 RAW）：
 *    - 救回：留 JPG -> RAW 搬到 RAW/
 *    - 救回：★ 都留 -> RAW 搬到 RAW/；若 JPG/ 裡有同名 JPG，則為該 JPG 建精選捷徑；
 *      若 JPG/ 裡沒有同名 JPG（原本即落單 RAW），則為這個 RAW 建精選捷徑
 *
 * 3. 只有 JPG（原本是落單 JPG）：
 *    - 救回：留 JPG -> JPG 搬到 JPG/
 *    - 救回：★ 都留 -> JPG 搬到 JPG/，並為該 JPG 建兩個精選捷徑
 */
export function planRescueActions(
  group: PendingDeleteGroup,
  decision: RescueDecision,
  existingJpgInFolder?: DriveFile,
): DriveOp[] {
  const ops: DriveOp[] = [];
  const { jpg, raw } = group;

  if (group.kind === 'pair' && jpg && raw) {
    if (decision === 'keep_jpg') {
      ops.push({
        type: 'move',
        fileId: jpg.id,
        fileName: jpg.name,
        fromParentIds: [...(jpg.parents ?? [])],
        toFolder: 'jpg',
      });
      return ops;
    }

    // decision === 'keep_both'
    ops.push({
      type: 'move',
      fileId: jpg.id,
      fileName: jpg.name,
      fromParentIds: [...(jpg.parents ?? [])],
      toFolder: 'jpg',
    });
    ops.push({
      type: 'move',
      fileId: raw.id,
      fileName: raw.name,
      fromParentIds: [...(raw.parents ?? [])],
      toFolder: 'raw',
    });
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
    return ops;
  }

  if (group.kind === 'raw_only' && raw) {
    ops.push({
      type: 'move',
      fileId: raw.id,
      fileName: raw.name,
      fromParentIds: [...(raw.parents ?? [])],
      toFolder: 'raw',
    });

    if (decision === 'keep_both') {
      const shortcutTarget = existingJpgInFolder ?? raw;
      ops.push({
        type: 'create_shortcut',
        targetFileId: shortcutTarget.id,
        shortcutName: shortcutTarget.name,
        parentFolder: 'favorites',
      });
      ops.push({
        type: 'create_shortcut',
        targetFileId: shortcutTarget.id,
        shortcutName: shortcutTarget.name,
        parentFolder: 'global_favorites',
      });
    }
    return ops;
  }

  if (group.kind === 'jpg_only' && jpg) {
    ops.push({
      type: 'move',
      fileId: jpg.id,
      fileName: jpg.name,
      fromParentIds: [...(jpg.parents ?? [])],
      toFolder: 'jpg',
    });

    if (decision === 'keep_both') {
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

  return ops;
}

/**
 * 計算救回某個群組後，待刪除縮圖牆的新清單：
 * - 若是 JPG＋RAW 選「留 JPG」，JPG 被救走、RAW 仍留在待刪除裡，該格轉為「只有 RAW」。
 * - 其餘情況整格移出待刪除清單。
 */
export function applyRescueToGroups(
  groups: ReadonlyArray<PendingDeleteGroup>,
  groupId: string,
  decision: RescueDecision,
): PendingDeleteGroup[] {
  const next: PendingDeleteGroup[] = [];

  for (const group of groups) {
    if (group.id !== groupId) {
      next.push(group);
      continue;
    }

    if (group.kind === 'pair' && decision === 'keep_jpg' && group.raw) {
      next.push({
        id: group.raw.id,
        stem: group.stem,
        kind: 'raw_only',
        raw: group.raw,
      });
    }
    // 其餘情況皆完全移出待刪除清單
  }

  return next;
}
