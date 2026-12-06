import type { DriveClient } from '../drive/client';

export type BlobDownloader = Pick<DriveClient, 'downloadFileBlob'>;

/**
 * 共用的完整 JPG Blob 快取（LRU）：
 * - 供詳細模式計算真實直方圖與 F 放大檢視共用同一份完整 JPG 下載結果，避免重複下載約 10MB 的檔案。
 * - 同一 fileId 並行請求會自動合併去重。
 * - 僅快取 Blob，不建立長期 Object URL；呼叫端建立的 blob URL 必須由呼叫端自行 revoke。
 */
export class OriginalBlobCache {
  private readonly downloader: BlobDownloader;
  private readonly maxEntries: number;
  private readonly cache = new Map<string, Blob>();
  private readonly inflight = new Map<string, Promise<Blob>>();

  constructor(downloader: BlobDownloader, maxEntries = 12) {
    this.downloader = downloader;
    this.maxEntries = Math.max(1, maxEntries);
  }

  getCached(fileId: string): Blob | undefined {
    const hit = this.cache.get(fileId);
    if (!hit) {
      return undefined;
    }
    // 刷新 LRU 順序
    this.cache.delete(fileId);
    this.cache.set(fileId, hit);
    return hit;
  }

  has(fileId: string): boolean {
    return this.cache.has(fileId);
  }

  /**
   * 取得指定 fileId 的完整 Blob：
   * 若已快取直接回傳；若進行中則共用同一個下載 Promise。
   * 注意：若傳入 signal，abort 只會中斷本次呼叫端等待，不會取消其他人共用的背景下載。
   */
  async getOrFetch(fileId: string, signal?: AbortSignal): Promise<Blob> {
    if (signal?.aborted) {
      throw new DOMException('已取消下載', 'AbortError');
    }

    const cached = this.getCached(fileId);
    if (cached) {
      return cached;
    }

    let pending = this.inflight.get(fileId);
    if (!pending) {
      pending = this.downloader
        .downloadFileBlob(fileId)
        .then((blob) => {
          this.setCached(fileId, blob);
          return blob;
        })
        .finally(() => {
          this.inflight.delete(fileId);
        });
      this.inflight.set(fileId, pending);
    }

    if (!signal) {
      return pending;
    }

    return new Promise<Blob>((resolve, reject) => {
      const onAbort = () => {
        reject(new DOMException('已取消下載', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      pending.then(
        (blob) => {
          signal.removeEventListener('abort', onAbort);
          resolve(blob);
        },
        (err: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      );
    });
  }

  clear(): void {
    this.cache.clear();
  }

  private setCached(fileId: string, blob: Blob): void {
    if (this.cache.has(fileId)) {
      this.cache.delete(fileId);
    }
    this.cache.set(fileId, blob);
    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.cache.delete(oldestKey);
    }
  }
}
