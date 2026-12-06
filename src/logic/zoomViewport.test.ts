import { describe, expect, it } from 'vitest';
import {
  clampZoomScale,
  computeMinimapBoxSize,
  computeZoomMetrics,
} from './zoomViewport';

describe('zoomViewport', () => {
  it('倍率限制在 1x 到 8x 之間', () => {
    expect(clampZoomScale(0.5)).toBe(1);
    expect(clampZoomScale(1)).toBe(1);
    expect(clampZoomScale(4)).toBe(4);
    expect(clampZoomScale(12)).toBe(8);
    expect(clampZoomScale(Number.NaN)).toBe(1);
  });

  it('1x 時焦點固定在中心，橘框涵蓋整個小地圖', () => {
    const m = computeZoomMetrics({
      viewportWidth: 1440,
      viewportHeight: 900,
      naturalWidth: 5472,
      naturalHeight: 3648,
      scale: 1,
      focusX: 0.2,
      focusY: 0.8,
    });

    expect(m.focusX).toBe(0.5);
    expect(m.focusY).toBe(0.5);
    expect(m.translateX).toBeCloseTo(0);
    expect(m.translateY).toBeCloseTo(0);
    expect(m.minimapWidthPct).toBeCloseTo(100);
    expect(m.minimapHeightPct).toBeCloseTo(100);
    expect(m.minimapLeftPct).toBeCloseTo(0);
    expect(m.minimapTopPct).toBeCloseTo(0);
  });

  it('放大 4x 並移動至角落時，焦點與橘框會被 clamp 在合法邊界內', () => {
    const m = computeZoomMetrics({
      viewportWidth: 1200,
      viewportHeight: 800,
      naturalWidth: 6000,
      naturalHeight: 4000,
      scale: 4,
      focusX: 0,
      focusY: 1,
    });

    // 3:2 照片滿版 1200x800，4x 時可見 25% 寬高
    expect(m.visibleFracW).toBeCloseTo(0.25);
    expect(m.visibleFracH).toBeCloseTo(0.25);
    expect(m.focusX).toBeCloseTo(0.125);
    expect(m.focusY).toBeCloseTo(0.875);
    expect(m.minimapLeftPct).toBeCloseTo(0);
    expect(m.minimapTopPct).toBeCloseTo(75);
    expect(m.minimapWidthPct).toBeCloseTo(25);
    expect(m.minimapHeightPct).toBeCloseTo(25);
  });

  it('直拍照片（2:3）能正確計算小地圖寬高與橘框比例', () => {
    const box = computeMinimapBoxSize(3648, 5472, 204, 136);
    expect(box.height).toBe(136);
    expect(box.width).toBe(Math.round((136 * 2) / 3));

    const m = computeZoomMetrics({
      viewportWidth: 1440,
      viewportHeight: 900,
      naturalWidth: 3648,
      naturalHeight: 5472,
      scale: 4,
      focusX: 0.5,
      focusY: 0.5,
    });
    expect(m.baseHeight).toBe(900);
    expect(m.baseWidth).toBe(600);
    // 視窗寬 1440 / (600 * 4) = 0.6；視窗高 900 / (900 * 4) = 0.25
    expect(m.visibleFracW).toBeCloseTo(0.6);
    expect(m.visibleFracH).toBeCloseTo(0.25);
  });
});
