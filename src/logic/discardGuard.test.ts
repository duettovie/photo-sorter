import { describe, expect, it } from 'vitest';
import {
  evaluateDiscardGuard,
  formatDiscardWarning,
  INITIAL_DISCARD_GUARD_STATE,
  resetDiscardGuard,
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
    });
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
});
