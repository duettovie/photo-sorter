import { describe, expect, it, vi } from 'vitest';
import { OriginalBlobCache } from './originalBlobCache';

describe('OriginalBlobCache', () => {
  it('同一個 fileId 只會下載一次，後續命中快取直接回傳同一份 Blob', async () => {
    const sampleBlob = new Blob(['jpeg-data'], { type: 'image/jpeg' });
    const downloadFileBlob = vi.fn().mockResolvedValue(sampleBlob);
    const cache = new OriginalBlobCache({ downloadFileBlob }, 4);

    const first = await cache.getOrFetch('file-1');
    const second = await cache.getOrFetch('file-1');

    expect(first).toBe(sampleBlob);
    expect(second).toBe(sampleBlob);
    expect(downloadFileBlob).toHaveBeenCalledTimes(1);
  });

  it('並行請求同一 fileId 時會合併去重，不重複發送網路請求', async () => {
    let resolveFn!: (blob: Blob) => void;
    const downloadFileBlob = vi.fn(
      () =>
        new Promise<Blob>((resolve) => {
          resolveFn = resolve;
        }),
    );
    const cache = new OriginalBlobCache({ downloadFileBlob }, 4);

    const p1 = cache.getOrFetch('file-2');
    const p2 = cache.getOrFetch('file-2');

    const blob = new Blob(['shared'], { type: 'image/jpeg' });
    resolveFn(blob);

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(blob);
    expect(r2).toBe(blob);
    expect(downloadFileBlob).toHaveBeenCalledTimes(1);
  });

  it('超過上限時依 LRU 淘汰最久未使用的項目', async () => {
    const downloadFileBlob = vi.fn(async (id: string) => new Blob([id]));
    const cache = new OriginalBlobCache({ downloadFileBlob }, 2);

    await cache.getOrFetch('a');
    await cache.getOrFetch('b');
    // 存取 a 使其成為最新
    await cache.getOrFetch('a');
    await cache.getOrFetch('c');

    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
    expect(cache.has('c')).toBe(true);
  });

  it('單一呼叫端中止 signal 時只中斷該呼叫端，不影響快取寫入與其他等待者', async () => {
    let resolveFn!: (blob: Blob) => void;
    const downloadFileBlob = vi.fn(
      () =>
        new Promise<Blob>((resolve) => {
          resolveFn = resolve;
        }),
    );
    const cache = new OriginalBlobCache({ downloadFileBlob }, 4);

    const controller = new AbortController();
    const p1 = cache.getOrFetch('file-3', controller.signal);
    const p2 = cache.getOrFetch('file-3');

    controller.abort();
    await expect(p1).rejects.toThrow();

    const blob = new Blob(['ok']);
    resolveFn(blob);
    await expect(p2).resolves.toBe(blob);
    expect(cache.has('file-3')).toBe(true);
  });
});
