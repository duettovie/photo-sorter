import { describe, expect, it } from 'vitest';
import {
  buildHistogramSvgPath,
  computeHistogram,
  getLuminanceZoneLabel,
} from './histogram';

describe('computeHistogram', () => {
  it('空陣列回傳全 0 的直方圖與 0 像素統計', () => {
    const result = computeHistogram(new Uint8ClampedArray(0));
    expect(result.totalPixels).toBe(0);
    expect(result.meanY).toBe(0);
    expect(result.meanR).toBe(0);
    expect(result.meanG).toBe(0);
    expect(result.meanB).toBe(0);
    expect(result.clipPercent).toBe(0);
    expect(result.y.length).toBe(256);
  });

  it('正確計算純黑、純白、純紅、純綠、純藍像素的 Y 與 RGB 分佈', () => {
    // 4 個像素：純黑、純白、純紅、純綠
    const pixels = new Uint8ClampedArray([
      0, 0, 0, 255,
      255, 255, 255, 255,
      255, 0, 0, 255,
      0, 255, 0, 255,
    ]);

    const result = computeHistogram(pixels);

    expect(result.totalPixels).toBe(4);
    expect(result.r[0]).toBe(2);
    expect(result.r[255]).toBe(2);
    expect(result.g[0]).toBe(2);
    expect(result.g[255]).toBe(2);
    expect(result.b[0]).toBe(3);
    expect(result.b[255]).toBe(1);

    // Rec.709 亮度：
    // (0,0,0) -> 0
    // (255,255,255) -> 255
    // (255,0,0) -> round(0.2126 * 255) = 54
    // (0,255,0) -> round(0.7152 * 255) = 182
    expect(result.y[0]).toBe(1);
    expect(result.y[54]).toBe(1);
    expect(result.y[182]).toBe(1);
    expect(result.y[255]).toBe(1);

    // 4 像素中有 1 像素亮度 255 -> 25%
    expect(result.clipPercent).toBe(25);
    expect(result.meanR).toBe(128);
    expect(result.meanG).toBe(128);
    expect(result.meanB).toBe(64);
    expect(result.meanY).toBe(Math.round((0 + 255 + 54 + 182) / 4));
  });

  it('忽略尾端不足 4 位元組的殘餘資料', () => {
    const pixels = new Uint8ClampedArray([10, 20, 30, 255, 99, 88]);
    const result = computeHistogram(pixels);
    expect(result.totalPixels).toBe(1);
    expect(result.r[10]).toBe(1);
    expect(result.g[20]).toBe(1);
    expect(result.b[30]).toBe(1);
  });
});

describe('buildHistogramSvgPath', () => {
  it('空直方圖產生貼底封閉路徑', () => {
    const empty = new Uint32Array(256);
    expect(buildHistogramSvgPath(empty, 200, 56, 32)).toBe('M0 56 L200 56 Z');
  });

  it('有數值時會將最大值正規化到頂部留白高度內', () => {
    const bins = new Uint32Array(256);
    bins[128] = 100;
    const path = buildHistogramSvgPath(bins, 200, 56, 4);
    expect(path.startsWith('M0 56 ')).toBe(true);
    expect(path.endsWith('L200 56 Z')).toBe(true);
    // 最大值對應 y = 56 - (56 - 4) = 4.0
    expect(path).toContain('4.0');
  });
});

describe('getLuminanceZoneLabel', () => {
  it('依平均亮度回傳 LOW / MID / HIGH', () => {
    expect(getLuminanceZoneLabel(30)).toBe('LOW');
    expect(getLuminanceZoneLabel(128)).toBe('MID');
    expect(getLuminanceZoneLabel(210)).toBe('HIGH');
  });
});
