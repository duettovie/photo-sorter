import type { SortDecision } from './sortActions';

export type DiscardDialogOption = 'cancel' | 'confirm';

export interface DiscardGuardState {
  /** 目前已觸發第一次警告、等待第二次確認的照片識別鍵；null 代表未處於確認狀態 */
  pendingPhotoKey: string | null;
  /** 觸發確認時的星號（1–5） */
  rating: number | null;
  /** 確認框目前反白選中的選項 */
  selectedOption: DiscardDialogOption;
}

export const INITIAL_DISCARD_GUARD_STATE: DiscardGuardState = {
  pendingPhotoKey: null,
  rating: null,
  selectedOption: 'confirm',
};

export interface EvaluateDiscardGuardInput {
  state: DiscardGuardState;
  decision: SortDecision;
  photoKey: string;
  /** 目前照片的星號：undefined 代表尚未讀完或讀取失敗；null 或 0 代表無星號；1–5 代表有星號 */
  rating: number | null | undefined;
}

export interface EvaluateDiscardGuardResult {
  /** true 代表可以立即執行該決定；false 代表被左滑保護攔截，僅顯示確認提示 */
  shouldExecute: boolean;
  nextState: DiscardGuardState;
}

export type ConfirmDialogKeyAction =
  | { type: 'confirm' }
  | { type: 'cancel' }
  | { type: 'select'; option: DiscardDialogOption }
  | { type: 'noop' };

/** 產生左滑保護的繁體中文提示文字 */
export function formatDiscardWarning(rating: number): string {
  return `這張在相機上打過 ${rating} 星，再按一次確認刪除`;
}

/** 清除左滑保護提示狀態（例如切換到別張照片或復原時呼叫） */
export function resetDiscardGuard(): DiscardGuardState {
  return INITIAL_DISCARD_GUARD_STATE;
}

/** 檢查目前是否處於某張照片的左滑保護確認狀態 */
export function isDiscardGuardActiveForPhoto(
  state: DiscardGuardState,
  photoKey: string | null,
): boolean {
  return Boolean(
    photoKey && state.pendingPhotoKey === photoKey && state.rating !== null,
  );
}

/** 切換確認框選中項目 */
export function selectDiscardDialogOption(
  state: DiscardGuardState,
  option: DiscardDialogOption,
): DiscardGuardState {
  if (!state.pendingPhotoKey || state.selectedOption === option) {
    return state;
  }
  return {
    ...state,
    selectedOption: option,
  };
}

/**
 * 處理「有星號照片左滑確認框」開啟時的鍵盤按鍵：
 * - 再按一次 ←（ArrowLeft）：符合規格「第二次按都不留就執行」，直接等於確定。
 * - →（ArrowRight）或 ↑↓（ArrowUp / ArrowDown）：在「取消／確定」間切換選項。
 * - Enter：執行目前反白選中的項目（確定或取消）。
 * - Esc：取消並關閉確認框。
 * - 其他按鍵：不動作（禁止觸發分類）。
 */
export function resolveDiscardDialogKey(
  key: string,
  selectedOption: DiscardDialogOption,
): ConfirmDialogKeyAction {
  if (key === 'ArrowLeft') {
    return { type: 'confirm' };
  }
  if (key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') {
    return {
      type: 'select',
      option: selectedOption === 'confirm' ? 'cancel' : 'confirm',
    };
  }
  if (key === 'Enter') {
    return selectedOption === 'confirm' ? { type: 'confirm' } : { type: 'cancel' };
  }
  if (key === 'Escape') {
    return { type: 'cancel' };
  }
  return { type: 'noop' };
}

/**
 * 處理一般相機確認框（非左滑保護，例如同步錯誤重試／離開確認）的鍵盤按鍵：
 * - ← / ↑ 選左項（取消）
 * - → / ↓ 選右項（確定）
 * - Enter 執行目前反白選項
 * - Esc 取消
 */
export function resolveStandardConfirmKey(
  key: string,
  selectedOption: DiscardDialogOption,
): ConfirmDialogKeyAction {
  if (key === 'ArrowLeft' || key === 'ArrowUp') {
    return { type: 'select', option: 'cancel' };
  }
  if (key === 'ArrowRight' || key === 'ArrowDown') {
    return { type: 'select', option: 'confirm' };
  }
  if (key === 'Enter') {
    return selectedOption === 'confirm' ? { type: 'confirm' } : { type: 'cancel' };
  }
  if (key === 'Escape') {
    return { type: 'cancel' };
  }
  return { type: 'noop' };
}

/**
 * 評估本次決定是否應被「有星號照片左滑保護」攔截：
 * - 非「都不留」決定：一律放行並清除提示。
 * - 星號尚未讀完（undefined）、無星號（null）或 0 星：一律放行，不等待。
 * - 星號 > 0：
 *   - 第一次按「都不留」（或前一次是針對別張照片）：攔截並記錄 pendingPhotoKey。
 *   - 同一張照片第二次按「都不留」：放行並清除提示。
 */
export function evaluateDiscardGuard({
  state,
  decision,
  photoKey,
  rating,
}: EvaluateDiscardGuardInput): EvaluateDiscardGuardResult {
  if (decision !== 'discard') {
    return {
      shouldExecute: true,
      nextState: INITIAL_DISCARD_GUARD_STATE,
    };
  }

  if (rating == null || rating <= 0) {
    return {
      shouldExecute: true,
      nextState: INITIAL_DISCARD_GUARD_STATE,
    };
  }

  if (state.pendingPhotoKey === photoKey) {
    return {
      shouldExecute: true,
      nextState: INITIAL_DISCARD_GUARD_STATE,
    };
  }

  return {
    shouldExecute: false,
    nextState: {
      pendingPhotoKey: photoKey,
      rating,
      selectedOption: 'confirm',
    },
  };
}
