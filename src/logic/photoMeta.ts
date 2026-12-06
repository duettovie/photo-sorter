import type { DriveFile, DriveImageMediaMetadata } from '../drive/types';

export type FocalDisplayMode = 'osd' | 'detail';

export interface ShootingInfo {
  shutterSpeed: string;
  aperture: string;
  iso: string;
  exposureBias: string;
  /** OSD 參數列用的焦距顯示（35mm 等效或估算） */
  focalLength: string;
  /** 詳細模式與放大檢視用的焦距顯示（含實際焦距） */
  focalLengthDetail: string;
  captureTime: string;
  dimensions: string;
  camera: string;
  exposureMode: string;
  meteringMode: string;
  whiteBalance: string;
  flashUsed: string;
  width?: number;
  height?: number;
}

function formatTrimmedNumber(value: number, maxFractionDigits = 1): string {
  const fixed = value.toFixed(maxFractionDigits);
  return fixed.replace(/\.0+$/, '').replace(/(\.\d*?[1-9])0+$/, '$1');
}

/**
 * 將 Drive 的 thumbnailLink 轉成大尺寸縮圖（預設 =s2048）。
 * Google Drive 回傳的 thumbnailLink 通常以 =s220 等尺寸參數結尾。
 */
export function toLargeThumbnailUrl(
  thumbnailLink?: string,
  size = 2048,
): string | null {
  if (!thumbnailLink) {
    return null;
  }

  const trimmed = thumbnailLink.trim();
  if (!trimmed) {
    return null;
  }

  // 處理常見的 Google 縮圖尾端參數，例如 =s220、=s220-c、=w400-h300
  if (/=[swh]\d+[^/?#]*$/i.test(trimmed)) {
    return trimmed.replace(/=[swh]\d+[^/?#]*$/i, `=s${size}`);
  }

  // 若 URL 含 query string 且尚未帶縮圖尺寸參數，直接附上不會破壞路徑
  if (trimmed.includes('?')) {
    return trimmed;
  }

  return `${trimmed}=s${size}`;
}

/**
 * 將秒數形式的快門時間（imageMediaMetadata.exposureTime）格式化為攝影慣用格式：
 * - 小於 1 秒且接近整數分之一：例如 0.004 -> "1/250"、0.0166667 -> "1/60"、0.5 -> "1/2"
 * - 0.4、0.6、0.8 這類非整數分之一秒或 >= 1 秒：例如 0.6 -> "0.6s"、2.5 -> "2.5s"、1 -> "1s"
 */
export function formatShutterSpeed(exposureTime?: number): string {
  if (
    typeof exposureTime !== 'number' ||
    !Number.isFinite(exposureTime) ||
    exposureTime <= 0
  ) {
    return '—';
  }

  if (exposureTime >= 1) {
    return `${formatTrimmedNumber(exposureTime, 1)}s`;
  }

  const reciprocal = 1 / exposureTime;
  const roundedDenominator = Math.round(reciprocal);

  if (roundedDenominator >= 2) {
    const reconstructed = 1 / roundedDenominator;
    const relativeError = Math.abs(reconstructed - exposureTime) / exposureTime;
    // 常見 1/N 快門誤差通常小於 5%（如 1/60 ≈ 0.01667）；0.4s / 0.6s / 0.8s 誤差大於 10%
    if (relativeError <= 0.1) {
      return `1/${roundedDenominator}`;
    }
  }

  return `${formatTrimmedNumber(exposureTime, 1)}s`;
}

/** 格式化光圈值（例如 2.8 -> "f/2.8"、4 -> "f/4"） */
export function formatAperture(aperture?: number): string {
  if (typeof aperture !== 'number' || !Number.isFinite(aperture) || aperture <= 0) {
    return '—';
  }
  return `f/${formatTrimmedNumber(aperture, 1)}`;
}

/** 格式化 ISO（例如 100 -> "ISO 100"） */
export function formatIso(isoSpeed?: number): string {
  if (typeof isoSpeed !== 'number' || !Number.isFinite(isoSpeed) || isoSpeed <= 0) {
    return '—';
  }
  return `ISO ${Math.round(isoSpeed)}`;
}

/**
 * 格式化曝光補償（imageMediaMetadata.exposureBias）：
 * - 0（或四捨五入至小數一位為 0）-> "±0.0"
 * - 正值 -> "+0.7"、"+1.0"
 * - 負值 -> "-1.3"、"-0.3"
 * - 缺值或無效數值 -> "—"
 */
export function formatExposureBias(exposureBias?: number): string {
  if (typeof exposureBias !== 'number' || !Number.isFinite(exposureBias)) {
    return '—';
  }

  const rounded = Math.round(exposureBias * 10) / 10;
  if (Math.abs(rounded) < 0.05) {
    return '±0.0';
  }

  if (rounded > 0) {
    return `+${rounded.toFixed(1)}`;
  }

  return `-${Math.abs(rounded).toFixed(1)}`;
}

/** 格式化焦距（例如 24 -> "24mm"、72.5 -> "72.5mm"） */
export function formatFocalLength(focalLength?: number): string {
  if (
    typeof focalLength !== 'number' ||
    !Number.isFinite(focalLength) ||
    focalLength <= 0
  ) {
    return '—';
  }
  return `${formatTrimmedNumber(focalLength, 1)}mm`;
}

/** 1 吋感光元件（RX100M7）的 35mm 等效焦距估算倍率 */
const FOCAL_35MM_ESTIMATE_FACTOR = 2.7;

function isValidFocal(value?: number | null): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * 格式化 35mm 等效焦距顯示：
 * - `osd` 模式（分類畫面 OSD 參數列）：
 *   - 有等效焦距 -> `24mm`
 *   - 無等效焦距、有實際焦距 -> 以實際焦距 × 2.7 四捨五入估算，顯示 `約24mm`
 *   - 皆無 -> `—`
 * - `detail` 模式（詳細模式與放大檢視）：
 *   - 兩者皆有 -> `24mm（實際 9.0mm）`
 *   - 只有等效焦距 -> `24mm`
 *   - 只有實際焦距 -> `約24mm（實際 9.0mm）`
 *   - 皆無 -> `—`
 */
export function formatFocalDisplay(
  focal35: number | null | undefined,
  focalActual: number | null | undefined,
  mode: FocalDisplayMode,
): string {
  const has35 = isValidFocal(focal35);
  const hasActual = isValidFocal(focalActual);

  if (!has35 && !hasActual) {
    return '—';
  }

  const primaryText = has35
    ? `${Math.round(focal35)}mm`
    : `約${Math.round(focalActual! * FOCAL_35MM_ESTIMATE_FACTOR)}mm`;

  if (mode === 'detail' && hasActual) {
    return `${primaryText}（實際 ${focalActual.toFixed(1)}mm）`;
  }

  return primaryText;
}

/**
 * 格式化拍攝時間：
 * Drive 的 imageMediaMetadata.time 常見為 EXIF 格式 "2026:12:03 14:30:15"，
 * 轉為易讀的 "2026-12-03 14:30:15"。
 */
export function formatCaptureTime(time?: string): string {
  if (!time || !time.trim()) {
    return '—';
  }

  const trimmed = time.trim();
  const exifMatch = trimmed.match(/^(\d{4}):(\d{2}):(\d{2})(.*)$/);
  if (exifMatch) {
    return `${exifMatch[1]}-${exifMatch[2]}-${exifMatch[3]}${exifMatch[4]}`;
  }

  return trimmed;
}

/** 格式化曝光模式 */
export function formatExposureMode(mode?: string): string {
  if (!mode || !mode.trim()) {
    return '—';
  }
  const normalized = mode.trim().toLowerCase();
  if (normalized === 'auto') return '自動';
  if (normalized === 'manual') return '手動 (M)';
  if (normalized === 'auto bracket' || normalized === 'bracket') return '包圍曝光';
  return mode.trim();
}

/** 格式化測光模式 */
export function formatMeteringMode(mode?: string): string {
  if (!mode || !mode.trim()) {
    return '—';
  }
  const normalized = mode.trim().toLowerCase();
  if (normalized === 'pattern' || normalized === 'multi-segment') return '多重測光';
  if (normalized === 'centerweightedaverage' || normalized === 'center weighted average') {
    return '中央偏重';
  }
  if (normalized === 'spot') return '點測光';
  if (normalized === 'average') return '平均測光';
  if (normalized === 'partial') return '局部測光';
  return mode.trim();
}

/** 格式化白平衡 */
export function formatWhiteBalance(wb?: string): string {
  if (!wb || !wb.trim()) {
    return '—';
  }
  const normalized = wb.trim().toLowerCase();
  if (normalized === 'auto') return '自動 (AWB)';
  if (normalized === 'manual') return '手動';
  return wb.trim();
}

/** 格式化閃光燈狀態 */
export function formatFlashUsed(flashUsed?: boolean): string {
  if (typeof flashUsed !== 'boolean') {
    return '—';
  }
  return flashUsed ? '已閃光' : '未閃光';
}

/** 從照片組的 JPG（若缺欄則回退 RAW）整理出顯示用的拍攝資訊 */
export function extractShootingInfo(
  jpg?: Pick<DriveFile, 'imageMediaMetadata'>,
  raw?: Pick<DriveFile, 'imageMediaMetadata'>,
  focal35?: number | null,
): ShootingInfo {
  const primary: DriveImageMediaMetadata = jpg?.imageMediaMetadata ?? {};
  const fallback: DriveImageMediaMetadata = raw?.imageMediaMetadata ?? {};

  const exposureTime = primary.exposureTime ?? fallback.exposureTime;
  const aperture = primary.aperture ?? fallback.aperture;
  const isoSpeed = primary.isoSpeed ?? fallback.isoSpeed;
  const exposureBias = primary.exposureBias ?? fallback.exposureBias;
  const focalLength = primary.focalLength ?? fallback.focalLength;
  const time = primary.time ?? fallback.time;
  const width = primary.width ?? fallback.width;
  const height = primary.height ?? fallback.height;
  const cameraMake = primary.cameraMake ?? fallback.cameraMake;
  const cameraModel = primary.cameraModel ?? fallback.cameraModel;
  const exposureMode = primary.exposureMode ?? fallback.exposureMode;
  const meteringMode = primary.meteringMode ?? fallback.meteringMode;
  const whiteBalance = primary.whiteBalance ?? fallback.whiteBalance;
  const flashUsed = primary.flashUsed ?? fallback.flashUsed;

  const dimensions = width && height ? `${width} × ${height}` : '—';

  let camera = '—';
  if (cameraModel) {
    camera =
      cameraMake && !cameraModel.toLowerCase().startsWith(cameraMake.toLowerCase())
        ? `${cameraMake} ${cameraModel}`
        : cameraModel;
  } else if (cameraMake) {
    camera = cameraMake;
  }

  return {
    shutterSpeed: formatShutterSpeed(exposureTime),
    aperture: formatAperture(aperture),
    iso: formatIso(isoSpeed),
    exposureBias: formatExposureBias(exposureBias),
    focalLength: formatFocalDisplay(focal35, focalLength, 'osd'),
    focalLengthDetail: formatFocalDisplay(focal35, focalLength, 'detail'),
    captureTime: formatCaptureTime(time),
    dimensions,
    camera,
    exposureMode: formatExposureMode(exposureMode),
    meteringMode: formatMeteringMode(meteringMode),
    whiteBalance: formatWhiteBalance(whiteBalance),
    flashUsed: formatFlashUsed(flashUsed),
    width,
    height,
  };
}
