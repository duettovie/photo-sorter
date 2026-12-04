import type { SortDecision } from './sortActions';

export interface DiscardGuardState {
  /** 目前已觸發第一次警告、等待第二次確認的照片識別鍵；null 代表未處於確認狀態 */
  pendingPhotoKey: string | null;
  /** 觸發確認時的星號（1–5） */
  rating: number | null;
}

export const INITIAL_DISCARD_GUARD_STATE: DiscardGuardState = {
  pendingPhotoKey: null,
  rating: null,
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

/** 產生左滑保護的繁體中文提示文字 */
export function formatDiscardWarning(rating: number): string {
  return `這張在相機上打過 ${rating} 星，再按一次確認刪除`;
}

/** 清除左滑保護提示狀態（例如切換到別張照片或復原時呼叫） */
export function resetDiscardGuard(): DiscardGuardState {
  return INITIAL_DISCARD_GUARD_STATE;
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
    },
  };
}
