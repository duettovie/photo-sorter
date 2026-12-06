import { describe, expect, it } from 'vitest';
import {
  evaluateDiscardGuard,
  formatDiscardWarning,
  INITIAL_DISCARD_GUARD_STATE,
  isDiscardGuardActiveForPhoto,
  resetDiscardGuard,
  resolveDiscardDialogKey,
  resolveStandardConfirmKey,
  selectDiscardDialogOption,
} from './discardGuard';

describe('discardGuard', () => {
  it('有星號的照片第一次按「都不留」會被攔截並進入等待確認狀態', () => {
    const first = evaluateDiscardGuard({
      state: INITIAL_DISCARD_GUARD_STATE,
      decision: 'discard',
      photoKey: 'DSC00001',
      rating: 4,
    });

    expect(first.shouldExecute).toBe(false);
    expect(first.nextState).toEqual({
      pendingPhotoKey: 'DSC00001',
      rating: 4,
      selectedOption: 'confirm',
    });
    expect(isDiscardGuardActiveForPhoto(first.nextState, 'DSC00001')).toBe(true);
    expect(isDiscardGuardActiveForPhoto(first.nextState, 'DSC00002')).toBe(false);
    expect(formatDiscardWarning(4)).toBe('這張在相機上打過 4 星，再按一次確認刪除');
  });

  it('同一張有星號照片第二次按「都不留」會放行並清除狀態', () => {
    const first = evaluateDiscardGuard({
      state: INITIAL_DISCARD_GUARD_STATE,
      decision: 'discard',
      photoKey: 'DSC00001',
      rating: 3,
    });

    const second = evaluateDiscardGuard({
      state: first.nextState,
      decision: 'discard',
      photoKey: 'DSC00001',
      rating: 3,
    });

    expect(second.shouldExecute).toBe(true);
    expect(second.nextState).toEqual(INITIAL_DISCARD_GUARD_STATE);
  });

  it('在等待確認狀態下改按「留 JPG」或「★ 都留」會直接執行並取消提示', () => {
    const warned = evaluateDiscardGuard({
      state: INITIAL_DISCARD_GUARD_STATE,
      decision: 'discard',
      photoKey: 'DSC00001',
      rating: 5,
    });

    const keepJpg = evaluateDiscardGuard({
      state: warned.nextState,
      decision: 'keep_jpg',
      photoKey: 'DSC00001',
      rating: 5,
    });
    expect(keepJpg.shouldExecute).toBe(true);
    expect(keepJpg.nextState).toEqual(INITIAL_DISCARD_GUARD_STATE);

    const keepBoth = evaluateDiscardGuard({
      state: warned.nextState,
      decision: 'keep_both',
      photoKey: 'DSC00001',
      rating: 5,
    });
    expect(keepBoth.shouldExecute).toBe(true);
    expect(keepBoth.nextState).toEqual(INITIAL_DISCARD_GUARD_STATE);
  });

  it('換到另一張有星號照片時不會誤用前一張的確認狀態', () => {
    const warnedFirst = evaluateDiscardGuard({
      state: INITIAL_DISCARD_GUARD_STATE,
      decision: 'discard',
      photoKey: 'DSC00001',
      rating: 2,
    });

    const secondPhoto = evaluateDiscardGuard({
      state: warnedFirst.nextState,
      decision: 'discard',
      photoKey: 'DSC00002',
      rating: 5,
    });

    expect(secondPhoto.shouldExecute).toBe(false);
    expect(secondPhoto.nextState).toEqual({
      pendingPhotoKey: 'DSC00002',
      rating: 5,
      selectedOption: 'confirm',
    });
  });

  it('星號尚未讀完（undefined）、無星號（null）或 0 星時按「都不留」直接執行', () => {
    for (const rating of [undefined, null, 0]) {
      const result = evaluateDiscardGuard({
        state: INITIAL_DISCARD_GUARD_STATE,
        decision: 'discard',
        photoKey: 'DSC00003',
        rating,
      });
      expect(result.shouldExecute).toBe(true);
      expect(result.nextState).toEqual(INITIAL_DISCARD_GUARD_STATE);
    }
  });

  it('resetDiscardGuard 會清除等待確認狀態', () => {
    expect(resetDiscardGuard()).toEqual(INITIAL_DISCARD_GUARD_STATE);
  });

  it('確認框開著時再按一次 ← 等於確定，→/↑/↓ 可切換選項，Enter 執行選中項，Esc 取消', () => {
    // 即使目前停在 cancel，按 ArrowLeft 仍直接等於確定（第二次按都不留）
    expect(resolveDiscardDialogKey('ArrowLeft', 'cancel')).toEqual({
      type: 'confirm',
    });
    expect(resolveDiscardDialogKey('ArrowLeft', 'confirm')).toEqual({
      type: 'confirm',
    });

    // → / ↑ / ↓ 移動選項
    expect(resolveDiscardDialogKey('ArrowRight', 'confirm')).toEqual({
      type: 'select',
      option: 'cancel',
    });
    expect(resolveDiscardDialogKey('ArrowUp', 'cancel')).toEqual({
      type: 'select',
      option: 'confirm',
    });
    expect(resolveDiscardDialogKey('ArrowDown', 'confirm')).toEqual({
      type: 'select',
      option: 'cancel',
    });

    // Enter 依選中項決定
    expect(resolveDiscardDialogKey('Enter', 'confirm')).toEqual({
      type: 'confirm',
    });
    expect(resolveDiscardDialogKey('Enter', 'cancel')).toEqual({
      type: 'cancel',
    });

    // Esc 取消
    expect(resolveDiscardDialogKey('Escape', 'confirm')).toEqual({
      type: 'cancel',
    });

    // 其他分類鍵（空白鍵、Z 等）不動作
    expect(resolveDiscardDialogKey(' ', 'confirm')).toEqual({ type: 'noop' });
    expect(resolveDiscardDialogKey('z', 'confirm')).toEqual({ type: 'noop' });
    expect(resolveDiscardDialogKey('Z', 'confirm')).toEqual({ type: 'noop' });
  });

  it('selectDiscardDialogOption 僅在有待確認照片時更新選中項', () => {
    expect(selectDiscardDialogOption(INITIAL_DISCARD_GUARD_STATE, 'cancel')).toBe(
      INITIAL_DISCARD_GUARD_STATE,
    );

    const active = evaluateDiscardGuard({
      state: INITIAL_DISCARD_GUARD_STATE,
      decision: 'discard',
      photoKey: 'DSC00001',
      rating: 1,
    }).nextState;
    const moved = selectDiscardDialogOption(active, 'cancel');
    expect(moved.selectedOption).toBe('cancel');
  });

  it('一般確認框支援 ←/↑ 選取消、→/↓ 選確定、Enter 執行、Esc 取消', () => {
    expect(resolveStandardConfirmKey('ArrowLeft', 'confirm')).toEqual({
      type: 'select',
      option: 'cancel',
    });
    expect(resolveStandardConfirmKey('ArrowUp', 'confirm')).toEqual({
      type: 'select',
      option: 'cancel',
    });
    expect(resolveStandardConfirmKey('ArrowRight', 'cancel')).toEqual({
      type: 'select',
      option: 'confirm',
    });
    expect(resolveStandardConfirmKey('ArrowDown', 'cancel')).toEqual({
      type: 'select',
      option: 'confirm',
    });
    expect(resolveStandardConfirmKey('Enter', 'confirm')).toEqual({
      type: 'confirm',
    });
    expect(resolveStandardConfirmKey('Enter', 'cancel')).toEqual({
      type: 'cancel',
    });
    expect(resolveStandardConfirmKey('Escape', 'confirm')).toEqual({
      type: 'cancel',
    });
    expect(resolveStandardConfirmKey('z', 'confirm')).toEqual({ type: 'noop' });
  });
});
