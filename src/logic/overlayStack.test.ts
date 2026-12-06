import { describe, expect, it } from 'vitest';
import {
  dispatchSortKeyEvent,
  getActiveKeyboardLayer,
  getTopOverlayLayer,
  INITIAL_OVERLAY_STACK,
  overlayStackReducer,
} from './overlayStack';

describe('overlayStack 鍵盤層級管理', () => {
  it('依照 放大檢視 > 確認框 > 選單 > 分類畫面 的優先順序決定獨佔層級', () => {
    expect(
      getActiveKeyboardLayer({
        isZoomOpen: false,
        isConfirmOpen: false,
        isMenuOpen: false,
      }),
    ).toBe('sort');

    expect(
      getActiveKeyboardLayer({
        isZoomOpen: false,
        isConfirmOpen: false,
        isMenuOpen: true,
      }),
    ).toBe('menu');

    expect(
      getActiveKeyboardLayer({
        isZoomOpen: false,
        isConfirmOpen: true,
        isMenuOpen: true,
      }),
    ).toBe('confirm');

    expect(
      getActiveKeyboardLayer({
        isZoomOpen: true,
        isConfirmOpen: true,
        isMenuOpen: true,
      }),
    ).toBe('zoom');
  });

  it('選單開著時，← → ↑ 空白鍵 ↓ Z 都不會觸發分類指令', () => {
    const flags = { isZoomOpen: false, isConfirmOpen: false, isMenuOpen: true };
    const sortKeys = [
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      ' ',
      'ArrowDown',
      'z',
      'Z',
      'd',
      'i',
      'h',
      'f',
    ];

    for (const key of sortKeys) {
      const result = dispatchSortKeyEvent(key, flags);
      expect(result.activeLayer).toBe('menu');
      expect(result.sortCommand).toBeNull();
    }
  });

  it('確認框開著時，← → ↑ 空白鍵 ↓ Z 都不會觸發分類指令', () => {
    const flags = { isZoomOpen: false, isConfirmOpen: true, isMenuOpen: false };
    const sortKeys = [
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      ' ',
      'ArrowDown',
      'z',
      'Z',
      'd',
      'm',
      'f',
    ];

    for (const key of sortKeys) {
      const result = dispatchSortKeyEvent(key, flags);
      expect(result.activeLayer).toBe('confirm');
      expect(result.sortCommand).toBeNull();
    }
  });

  it('放大檢視開著時，所有按鍵由 zoom 層獨佔，不會觸發分類', () => {
    const flags = { isZoomOpen: true, isConfirmOpen: false, isMenuOpen: false };
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'z', 'Z', 'm', 'd']) {
      const result = dispatchSortKeyEvent(key, flags);
      expect(result.activeLayer).toBe('zoom');
      expect(result.sortCommand).toBeNull();
    }
  });

  it('沒有任何覆蓋層時，分類畫面按鍵正確對應指令', () => {
    const flags = { isZoomOpen: false, isConfirmOpen: false, isMenuOpen: false };
    expect(dispatchSortKeyEvent('ArrowRight', flags)).toEqual({
      activeLayer: 'sort',
      sortCommand: 'keep_jpg',
    });
    expect(dispatchSortKeyEvent('ArrowLeft', flags)).toEqual({
      activeLayer: 'sort',
      sortCommand: 'discard',
    });
    expect(dispatchSortKeyEvent('ArrowUp', flags)).toEqual({
      activeLayer: 'sort',
      sortCommand: 'keep_both',
    });
    expect(dispatchSortKeyEvent(' ', flags)).toEqual({
      activeLayer: 'sort',
      sortCommand: 'keep_both',
    });
    expect(dispatchSortKeyEvent('z', flags)).toEqual({
      activeLayer: 'sort',
      sortCommand: 'undo',
    });
    expect(dispatchSortKeyEvent('Z', flags)).toEqual({
      activeLayer: 'sort',
      sortCommand: 'undo',
    });
    expect(dispatchSortKeyEvent('ArrowDown', flags)).toEqual({
      activeLayer: 'sort',
      sortCommand: 'undo',
    });
    expect(dispatchSortKeyEvent('d', flags)).toEqual({
      activeLayer: 'sort',
      sortCommand: 'cycle_display',
    });
    expect(dispatchSortKeyEvent('I', flags)).toEqual({
      activeLayer: 'sort',
      sortCommand: 'cycle_display',
    });
    expect(dispatchSortKeyEvent('h', flags)).toEqual({
      activeLayer: 'sort',
      sortCommand: 'toggle_clean',
    });
    expect(dispatchSortKeyEvent('m', flags)).toEqual({
      activeLayer: 'sort',
      sortCommand: 'open_menu',
    });
    expect(dispatchSortKeyEvent('f', flags)).toEqual({
      activeLayer: 'sort',
      sortCommand: 'zoom',
    });
  });

  it('overlayStackReducer 能正確開關、切換與依優先序關閉最上層', () => {
    let state = INITIAL_OVERLAY_STACK;
    expect(getTopOverlayLayer(state)).toBe('sort');

    state = overlayStackReducer(state, { type: 'open', layer: 'menu' });
    expect(getTopOverlayLayer(state)).toBe('menu');

    state = overlayStackReducer(state, { type: 'open', layer: 'confirm' });
    expect(getTopOverlayLayer(state)).toBe('confirm');

    state = overlayStackReducer(state, { type: 'open', layer: 'zoom' });
    expect(getTopOverlayLayer(state)).toBe('zoom');

    state = overlayStackReducer(state, { type: 'close_top' });
    expect(getTopOverlayLayer(state)).toBe('confirm');

    state = overlayStackReducer(state, { type: 'close_top' });
    expect(getTopOverlayLayer(state)).toBe('menu');

    state = overlayStackReducer(state, { type: 'toggle', layer: 'menu' });
    expect(getTopOverlayLayer(state)).toBe('sort');
  });
});
