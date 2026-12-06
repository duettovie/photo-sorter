export interface HistogramData {
  /** 亮度（Rec.709）256 階計數 */
  y: Uint32Array;
  /** 紅通道 256 階計數 */
  r: Uint32Array;
  /** 綠通道 256 階計數 */
  g: Uint32Array;
  /** 藍通道 256 階計數 */
  b: Uint32Array;
  /** 總像素數 */
  totalPixels: number;
  /** 各通道平均值（0–255） */
  meanY: number;
  meanR: number;
  meanG: number;
  meanB: number;
  /** 高光裁切比例（亮度 255 或 RGB 任一達 255 的像素百分比，0–100） */
  clipPercent: number;
}

/**
 * 計算 RGBA 像素陣列的 Y（Rec.709 亮度）與 R/G/B 256 階直方圖。
 * 純函式，不依賴 DOM，可直接單元測試。
 */
export function computeHistogram(
  pixels: Uint8ClampedArray | Uint8Array,
): HistogramData {
  const y = new Uint32Array(256);
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);

  const usableLength = pixels.length - (pixels.length % 4);
  const totalPixels = usableLength / 4;

  if (totalPixels === 0) {
    return {
      y,
      r,
      g,
      b,
      totalPixels: 0,
      meanY: 0,
      meanR: 0,
      meanG: 0,
      meanB: 0,
      clipPercent: 0,
    };
  }

  let sumY = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let clippedCount = 0;

  for (let i = 0; i < usableLength; i += 4) {
    const rv = pixels[i];
    const gv = pixels[i + 1];
    const bv = pixels[i + 2];
    const yv = Math.min(255, Math.max(0, Math.round(0.2126 * rv + 0.7152 * gv + 0.0722 * bv)));

    r[rv] += 1;
    g[gv] += 1;
    b[bv] += 1;
    y[yv] += 1;

    sumR += rv;
    sumG += gv;
    sumB += bv;
    sumY += yv;

    if (yv >= 255) {
      clippedCount += 1;
    }
  }

  return {
    y,
    r,
    g,
    b,
    totalPixels,
    meanY: Math.round(sumY / totalPixels),
    meanR: Math.round(sumR / totalPixels),
    meanG: Math.round(sumG / totalPixels),
    meanB: Math.round(sumB / totalPixels),
    clipPercent: Number(((clippedCount / totalPixels) * 100).toFixed(1)),
  };
}

/**
 * 將 256 階直方圖轉成 SVG 面積圖 path（支援 downsample 成較少 bucket 以保持曲線平滑）。
 */
export function buildHistogramSvgPath(
  bins: Uint32Array | readonly number[],
  width = 200,
  height = 56,
  bucketCount = 64,
): string {
  const safeBuckets = Math.max(2, Math.min(256, Math.floor(bucketCount)));
  const aggregated = new Float64Array(safeBuckets);

  for (let i = 0; i < 256; i += 1) {
    const idx = Math.min(safeBuckets - 1, Math.floor((i * safeBuckets) / 256));
    aggregated[idx] += bins[i] ?? 0;
  }

  let maxVal = 0;
  for (let i = 0; i < safeBuckets; i += 1) {
    if (aggregated[i] > maxVal) {
      maxVal = aggregated[i];
    }
  }

  if (maxVal <= 0) {
    return `M0 ${height} L${width} ${height} Z`;
  }

  const maxDrawHeight = height - 4;
  const parts: string[] = [`M0 ${height}`];

  for (let i = 0; i < safeBuckets; i += 1) {
    const x = (i / (safeBuckets - 1)) * width;
    const ratio = aggregated[i] / maxVal;
    const yCoord = height - ratio * maxDrawHeight;
    parts.push(`L${x.toFixed(1)} ${yCoord.toFixed(1)}`);
  }

  parts.push(`L${width} ${height} Z`);
  return parts.join(' ');
}

/** 計算直方圖曝光區間標籤（暗 / 中 / 亮） */
export function getLuminanceZoneLabel(meanY: number): 'LOW' | 'MID' | 'HIGH' {
  if (meanY < 85) return 'LOW';
  if (meanY > 170) return 'HIGH';
  return 'MID';
}

function loadImageFromBlobUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('無法解碼圖片以計算直方圖'));
    img.src = url;
  });
}

/**
 * 從同源 Blob 解碼並縮小至約 targetWidth（預設 512px）畫入離屏 canvas 後計算直方圖。
 * 僅使用 Blob（透過 createImageBitmap 或同源 blob: URL），避免跨域 taint canvas。
 */
export async function computeHistogramFromBlob(
  blob: Blob,
  targetWidth = 512,
): Promise<HistogramData> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('瀏覽器無法建立 2D Canvas 內容');
  }

  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(blob);
      const srcW = bitmap.width;
      const srcH = bitmap.height;
      if (srcW <= 0 || srcH <= 0) {
        throw new Error('圖片尺寸無效');
      }
      const scale = srcW > targetWidth ? targetWidth / srcW : 1;
      const drawW = Math.max(1, Math.round(srcW * scale));
      const drawH = Math.max(1, Math.round(srcH * scale));
      canvas.width = drawW;
      canvas.height = drawH;
      ctx.drawImage(bitmap, 0, 0, drawW, drawH);
      const imageData = ctx.getImageData(0, 0, drawW, drawH);
      return computeHistogram(imageData.data);
    } catch {
      // 若 createImageBitmap 在部分環境不支援此格式，改用 Object URL + Image 回退
    } finally {
      bitmap?.close();
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await loadImageFromBlobUrl(objectUrl);
    const srcW = img.naturalWidth;
    const srcH = img.naturalHeight;
    if (srcW <= 0 || srcH <= 0) {
      throw new Error('圖片尺寸無效');
    }
    const scale = srcW > targetWidth ? targetWidth / srcW : 1;
    const drawW = Math.max(1, Math.round(srcW * scale));
    const drawH = Math.max(1, Math.round(srcH * scale));
    canvas.width = drawW;
    canvas.height = drawH;
    ctx.drawImage(img, 0, 0, drawW, drawH);
    const imageData = ctx.getImageData(0, 0, drawW, drawH);
    return computeHistogram(imageData.data);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
