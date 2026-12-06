export const ZOOM_MIN_SCALE = 1;
export const ZOOM_MAX_SCALE = 8;
export const ZOOM_PRESET_SCALES = [1, 2, 4, 6, 8] as const;

export interface ZoomMetricsInput {
  viewportWidth: number;
  viewportHeight: number;
  naturalWidth: number;
  naturalHeight: number;
  scale: number;
  focusX: number;
  focusY: number;
}

export interface ZoomMetrics {
  /** 在 scale = 1 時，object-fit: contain 呈現於視窗中的基準寬高 */
  baseWidth: number;
  baseHeight: number;
  /** 視窗目前涵蓋原圖寬高的比例（0..1） */
  visibleFracW: number;
  visibleFracH: number;
  /** 經過邊界 clamp 後的焦點中心（0..1） */
  focusX: number;
  focusY: number;
  /** CSS transform 的位移量（px） */
  translateX: number;
  translateY: number;
  /** 小地圖上的橘框百分比位置與大小（0..100） */
  minimapLeftPct: number;
  minimapTopPct: number;
  minimapWidthPct: number;
  minimapHeightPct: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function clampZoomScale(scale: number): number {
  if (!Number.isFinite(scale)) {
    return ZOOM_MIN_SCALE;
  }
  return clamp(scale, ZOOM_MIN_SCALE, ZOOM_MAX_SCALE);
}

/**
 * 依據視窗尺寸、原圖 naturalWidth / naturalHeight 與目前倍率／焦點中心，
 * 計算平移座標與小地圖橘框位置。
 */
export function computeZoomMetrics(input: ZoomMetricsInput): ZoomMetrics {
  const vw = Math.max(1, input.viewportWidth);
  const vh = Math.max(1, input.viewportHeight);
  const nw = Math.max(1, input.naturalWidth);
  const nh = Math.max(1, input.naturalHeight);
  const scale = clampZoomScale(input.scale);

  const imgAspect = nw / nh;
  const viewAspect = vw / vh;

  const baseWidth = viewAspect > imgAspect ? vh * imgAspect : vw;
  const baseHeight = viewAspect > imgAspect ? vh : vw / imgAspect;

  const visibleFracW = Math.min(1, vw / (baseWidth * scale));
  const visibleFracH = Math.min(1, vh / (baseHeight * scale));

  const minX = visibleFracW / 2;
  const maxX = 1 - visibleFracW / 2;
  const minY = visibleFracH / 2;
  const maxY = 1 - visibleFracH / 2;

  const focusX = visibleFracW >= 1 ? 0.5 : clamp(input.focusX, minX, maxX);
  const focusY = visibleFracH >= 1 ? 0.5 : clamp(input.focusY, minY, maxY);

  const translateX = (0.5 - focusX) * baseWidth * scale;
  const translateY = (0.5 - focusY) * baseHeight * scale;

  const minimapWidthPct = Math.max(6, visibleFracW * 100);
  const minimapHeightPct = Math.max(6, visibleFracH * 100);
  const minimapLeftPct = clamp(
    focusX * 100 - minimapWidthPct / 2,
    0,
    100 - minimapWidthPct,
  );
  const minimapTopPct = clamp(
    focusY * 100 - minimapHeightPct / 2,
    0,
    100 - minimapHeightPct,
  );

  return {
    baseWidth,
    baseHeight,
    visibleFracW,
    visibleFracH,
    focusX,
    focusY,
    translateX,
    translateY,
    minimapLeftPct,
    minimapTopPct,
    minimapWidthPct,
    minimapHeightPct,
  };
}

/** 計算小地圖寬高（依照片真實比例自動適配橫拍與直拍，不超出最大框） */
export function computeMinimapBoxSize(
  naturalWidth: number,
  naturalHeight: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  const nw = Math.max(1, naturalWidth);
  const nh = Math.max(1, naturalHeight);
  const aspect = nw / nh;

  if (maxWidth / maxHeight > aspect) {
    return {
      width: Math.round(maxHeight * aspect),
      height: Math.round(maxHeight),
    };
  }
  return {
    width: Math.round(maxWidth),
    height: Math.round(maxWidth / aspect),
  };
}
