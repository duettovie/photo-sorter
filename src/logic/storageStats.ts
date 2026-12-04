import type { DriveFile } from '../drive/types';
import type { PhotoPair } from './pairing';
import type { SortDecision } from './sortActions';

/** 1 GB 以二進位制 1024^3 位元組計算，與作業系統及 Drive 空間估算一致 */
export const BYTES_PER_GB = 1024 * 1024 * 1024;
export const BYTES_PER_MB = 1024 * 1024;

/** 安全解析 DriveFile.size 字串為非負位元組數 */
export function parseFileSizeBytes(size?: string): number {
  if (!size) {
    return 0;
  }
  const parsed = Number(size);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }
  return Math.floor(parsed);
}

/** 計算一組檔案的總位元組數 */
export function sumFileSizesBytes(
  files: ReadonlyArray<Pick<DriveFile, 'size'>>,
): number {
  let total = 0;
  for (const file of files) {
    total += parseFileSizeBytes(file.size);
  }
  return total;
}

/**
 * 計算對一組照片（成對或落單）做出某個決定時，會新增進入「待刪除/」的位元組數：
 * - 留 JPG：
 *   - 成對（JPG + RAW）：RAW 進入待刪除/
 *   - 只有 JPG 或只有 RAW：不進入待刪除/（0）
 * - ★ 都留：不進入待刪除/（0）
 * - 都不留：該組所有檔案都進入待刪除/
 */
export function calculateDecisionPendingDeleteBytes(
  pair: PhotoPair,
  decision: SortDecision,
): number {
  if (decision === 'keep_both') {
    return 0;
  }

  if (decision === 'keep_jpg') {
    if (pair.jpg && pair.raw) {
      return parseFileSizeBytes(pair.raw.size);
    }
    return 0;
  }

  // decision === 'discard'
  return parseFileSizeBytes(pair.jpg?.size) + parseFileSizeBytes(pair.raw?.size);
}

/**
 * 計算對一組照片做出決定時，新增進入「待刪除/」的檔案數量。
 */
export function calculateDecisionPendingDeleteCount(
  pair: PhotoPair,
  decision: SortDecision,
): number {
  if (decision === 'keep_both') {
    return 0;
  }

  if (decision === 'keep_jpg') {
    return pair.jpg && pair.raw ? 1 : 0;
  }

  return (pair.jpg ? 1 : 0) + (pair.raw ? 1 : 0);
}

/** 將位元組數格式化為「X.X GB」 */
export function formatGigabytes(bytes: number): string {
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  const gb = safeBytes / BYTES_PER_GB;
  return `${gb.toFixed(1)} GB`;
}

/** 將單張或單組檔案大小格式化為易讀的 MB／KB 文字（用於縮圖牆輔助顯示） */
export function formatCompactFileSize(bytes: number): string {
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safeBytes >= BYTES_PER_GB) {
    return `${(safeBytes / BYTES_PER_GB).toFixed(2)} GB`;
  }
  if (safeBytes >= BYTES_PER_MB) {
    return `${(safeBytes / BYTES_PER_MB).toFixed(1)} MB`;
  }
  if (safeBytes >= 1024) {
    return `${Math.round(safeBytes / 1024)} KB`;
  }
  return `${safeBytes} B`;
}
