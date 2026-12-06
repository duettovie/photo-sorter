/**
 * 分類畫面的鍵盤覆蓋層層級管理。
 * 最上層獨佔鍵盤，優先順序：
 * 1. zoom（放大檢視）
 * 2. confirm（確認框）
 * 3. menu（相機分頁選單）
 * 4. sort（分類畫面本身）
 */
export type OverlayLayer = 'zoom' | 'confirm' | 'menu' | 'sort';

export type ModalOverlayLayer = Exclude<OverlayLayer, 'sort'>;

export interface OverlayFlags {
  isZoomOpen: boolean;
  isConfirmOpen: boolean;
  isMenuOpen: boolean;
}

export type SortKeyCommand =
  | 'keep_jpg'
  | 'discard'
  | 'keep_both'
  | 'undo'
  | 'zoom'
  | 'cycle_display'
  | 'toggle_clean'
  | 'open_menu';

export interface DispatchedKeyResult {
  /** 本次按鍵被分派到的最上層覆蓋層 */
  activeLayer: OverlayLayer;
  /** 僅當 activeLayer === 'sort' 時才可能產生分類畫面指令；其餘層級一律為 null */
  sortCommand: SortKeyCommand | null;
}

const LAYER_PRIORITY: readonly ModalOverlayLayer[] = ['zoom', 'confirm', 'menu'];

/** 依優先順序（zoom > confirm > menu > sort）取得目前獨佔鍵盤的覆蓋層 */
export function getActiveKeyboardLayer(flags: OverlayFlags): OverlayLayer {
  if (flags.isZoomOpen) {
    return 'zoom';
  }
  if (flags.isConfirmOpen) {
    return 'confirm';
  }
  if (flags.isMenuOpen) {
    return 'menu';
  }
  return 'sort';
}

/** 將單一按鍵轉為分類畫面指令（僅在沒有任何上層覆蓋層時呼叫） */
export function mapKeyToSortCommand(key: string): SortKeyCommand | null {
  switch (key) {
    case 'ArrowRight':
      return 'keep_jpg';
    case 'ArrowLeft':
      return 'discard';
    case 'ArrowUp':
    case ' ':
      return 'keep_both';
    case 'ArrowDown':
    case 'z':
    case 'Z':
      return 'undo';
    case 'f':
    case 'F':
      return 'zoom';
    case 'd':
    case 'D':
    case 'i':
    case 'I':
      return 'cycle_display';
    case 'h':
    case 'H':
      return 'toggle_clean';
    case 'm':
    case 'M':
      return 'open_menu';
    default:
      return null;
  }
}

/**
 * 依據目前覆蓋層狀態分派鍵盤事件：
 * 當放大檢視、確認框或選單開啟時，一律由最上層獨佔鍵盤，不會產生任何分類指令。
 */
export function dispatchSortKeyEvent(
  key: string,
  flags: OverlayFlags,
): DispatchedKeyResult {
  const activeLayer = getActiveKeyboardLayer(flags);
  if (activeLayer !== 'sort') {
    return { activeLayer, sortCommand: null };
  }
  return {
    activeLayer,
    sortCommand: mapKeyToSortCommand(key),
  };
}

/** 覆蓋層堆疊 reducer 狀態與動作（可選用於多層狀態管理） */
export interface OverlayStackState {
  layers: ModalOverlayLayer[];
}

export type OverlayStackAction =
  | { type: 'open'; layer: ModalOverlayLayer }
  | { type: 'close'; layer: ModalOverlayLayer }
  | { type: 'toggle'; layer: ModalOverlayLayer }
  | { type: 'close_top' }
  | { type: 'reset' };

export const INITIAL_OVERLAY_STACK: OverlayStackState = {
  layers: [],
};

export function getTopOverlayLayer(state: OverlayStackState): OverlayLayer {
  for (const candidate of LAYER_PRIORITY) {
    if (state.layers.includes(candidate)) {
      return candidate;
    }
  }
  return 'sort';
}

export function overlayStackReducer(
  state: OverlayStackState,
  action: OverlayStackAction,
): OverlayStackState {
  switch (action.type) {
    case 'open': {
      if (state.layers.includes(action.layer)) {
        return state;
      }
      return { layers: [...state.layers, action.layer] };
    }
    case 'close': {
      if (!state.layers.includes(action.layer)) {
        return state;
      }
      return { layers: state.layers.filter((l) => l !== action.layer) };
    }
    case 'toggle': {
      if (state.layers.includes(action.layer)) {
        return { layers: state.layers.filter((l) => l !== action.layer) };
      }
      return { layers: [...state.layers, action.layer] };
    }
    case 'close_top': {
      const top = getTopOverlayLayer(state);
      if (top === 'sort') {
        return state;
      }
      return { layers: state.layers.filter((l) => l !== top) };
    }
    case 'reset':
      return INITIAL_OVERLAY_STACK;
  }
}
