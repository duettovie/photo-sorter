import type { DriveClient } from '../drive/client';

/** 讀取 ARW 內嵌預覽的位元組範圍：前 2.5 MB（涵蓋 Sony RX100M7 內嵌大尺寸預覽） */
export const ARW_PREVIEW_RANGE_START = 0;
export const ARW_PREVIEW_RANGE_END = 2_621_439; // 2.5 * 1024 * 1024 - 1

export type ArwRangeDownloader = Pick<DriveClient, 'downloadFileRange'>;

/**
 * 嘗試依 JPEG marker 結構從指定 SOI（`FF D8 FF`）走到對應的 EOI（`FF D9`）。
 * 透過跳過 APP0..APP15 等含長度標頭的區段，可避免被 EXIF 內嵌小縮圖的 `FF D9` 提早截斷。
 * 若該區段不符合標準 JPEG marker 結構或未在緩衝區內完整結束，回傳 -1。
 */
function findStructuredJpegEnd(bytes: Uint8Array, start: number): number {
  const length = bytes.length;
  let pos = start + 2; // 跳過 FF D8

  while (pos + 1 < length) {
    if (bytes[pos] !== 0xff) {
      return -1;
    }

    // 允許連續的 0xFF 填補位元組
    while (pos < length && bytes[pos] === 0xff) {
      pos += 1;
    }
    if (pos >= length) {
      return -1;
    }

    const marker = bytes[pos];
    pos += 1;

    // 填充位元組（0x00）不應出現在 marker header 階段
    if (marker === 0x00) {
      return -1;
    }

    // EOI（FF D9）
    if (marker === 0xd9) {
      return pos;
    }

    // 無長度欄位的獨立 marker（RST0–RST7, SOI, TEM）
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      continue;
    }

    // 讀取 2-byte big-endian 區段長度（長度包含這 2 個位元組本身）
    if (pos + 1 >= length) {
      return -1;
    }
    const segmentLength = (bytes[pos] << 8) | bytes[pos + 1];
    if (segmentLength < 2 || pos + segmentLength > length) {
      return -1;
    }

    pos += segmentLength;

    // SOS（FF DA）之後是熵編碼影像資料，需掃描到真正的 EOI（FF D9）
    if (marker === 0xda) {
      while (pos + 1 < length) {
        if (bytes[pos] !== 0xff) {
          pos += 1;
          continue;
        }
        const next = bytes[pos + 1];
        if (next === 0x00) {
          // 0xFF 0x00 為 byte stuffing，略過
          pos += 2;
          continue;
        }
        if (next === 0xff) {
          pos += 1;
          continue;
        }
        if (next === 0xd9) {
          return pos + 2;
        }
        if (next >= 0xd0 && next <= 0xd7) {
          // RST0–RST7 restart marker，仍在掃描資料內
          pos += 2;
          continue;
        }
        // 其他 marker（例如多掃描 progressive JPEG 的 DHT / SOS），回到外層 marker 解析迴圈
        break;
      }
      if (pos + 1 >= length) {
        return -1;
      }
    }
  }

  return -1;
}

/**
 * 簡易位元組掃描的回退邏輯：
 * 從 `start + 3` 往後找配對的 `FF D9`。
 * 若還沒遇到 `FF D9` 就先碰到新的 `FF D8 FF`，視為前一段不完整並放棄它（避免跨段誤拼）。
 */
function findFallbackJpegEnd(bytes: Uint8Array, start: number): number {
  const length = bytes.length;
  for (let i = start + 3; i + 1 < length; i += 1) {
    if (bytes[i] !== 0xff) {
      continue;
    }
    if (bytes[i + 1] === 0xd9) {
      return i + 2;
    }
    if (i + 2 < length && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      return -1;
    }
  }
  return -1;
}

/**
 * 從 ARW（或任何二進位資料）前段位元組中，找出所有以 `FFD8FF` 開頭、以 `FFD9` 完整結尾的
 * 內嵌 JPEG 區段，並回傳**完整**的最大一段。找不到完整區段時回傳 null。
 */
export function extractLargestEmbeddedJpeg(bytes: Uint8Array): Uint8Array | null {
  const length = bytes.length;
  let bestStart = -1;
  let bestEnd = -1;

  let i = 0;
  while (i + 4 < length) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      let end = findStructuredJpegEnd(bytes, i);
      if (end === -1) {
        end = findFallbackJpegEnd(bytes, i);
      }

      if (end > i) {
        if (end - i > bestEnd - bestStart) {
          bestStart = i;
          bestEnd = end;
        }
        i = end;
        continue;
      }
      i += 3;
      continue;
    }
    i += 1;
  }

  if (bestStart === -1 || bestEnd <= bestStart) {
    return null;
  }

  return bytes.slice(bestStart, bestEnd);
}

/**
 * 透過 Range 請求讀取 ARW 前 2.5MB，並嘗試擷取最大的完整內嵌預覽 JPEG Blob。
 * 找不到內嵌預覽時回傳 null（下載失敗會往上拋出或由呼叫端處理）。
 */
export async function fetchArwEmbeddedPreviewBlob(
  driveClient: ArwRangeDownloader,
  fileId: string,
): Promise<Blob | null> {
  const bytes = await driveClient.downloadFileRange(
    fileId,
    ARW_PREVIEW_RANGE_START,
    ARW_PREVIEW_RANGE_END,
  );
  const jpegBytes = extractLargestEmbeddedJpeg(bytes);
  if (!jpegBytes) {
    return null;
  }
  const buffer = new ArrayBuffer(jpegBytes.byteLength);
  new Uint8Array(buffer).set(jpegBytes);
  return new Blob([buffer], { type: 'image/jpeg' });
}

export type ArwPreviewEntry =
  | { status: 'loading' }
  | { status: 'ready'; url: string }
  | { status: 'unavailable' };

/**
 * ARW 內嵌預覽載入與快取器：
 * - 限制並行下載數（預設 2），避免在待刪除縮圖牆或快速滑動時同時發出過多 2.5MB Range 請求。
 * - 快取同一 fileId 的結果，不重複下載。
 * - dispose() 時統一呼叫 URL.revokeObjectURL 釋放記憶體。
 */
export class ArwPreviewLoader {
  private readonly driveClient: ArwRangeDownloader;
  private readonly concurrency: number;
  private readonly entries = new Map<string, ArwPreviewEntry>();
  private readonly queue: string[] = [];
  private readonly queuedSet = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private activeCount = 0;
  private disposed = false;
  private snapshot: ReadonlyMap<string, ArwPreviewEntry> = new Map();

  constructor(driveClient: ArwRangeDownloader, concurrency = 2) {
    this.driveClient = driveClient;
    this.concurrency = Math.max(1, concurrency);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): ReadonlyMap<string, ArwPreviewEntry> => {
    return this.snapshot;
  };

  /** 要求載入指定 ARW 檔案的內嵌預覽；若已存在快取或排隊中則不重複請求 */
  request(fileId: string, priority: 'high' | 'normal' = 'normal'): void {
    if (this.disposed) {
      return;
    }
    if (this.entries.has(fileId)) {
      return;
    }

    this.entries.set(fileId, { status: 'loading' });
    this.emitChange();

    if (!this.queuedSet.has(fileId)) {
      this.queuedSet.add(fileId);
      if (priority === 'high') {
        this.queue.unshift(fileId);
      } else {
        this.queue.push(fileId);
      }
    }

    this.pump();
  }

  /** 恢復派發請求（配合 React StrictMode 掛載／卸載生命週期使用） */
  resume(): void {
    this.disposed = false;
    this.pump();
  }

  /** 釋放所有建立過的 Blob URL 並停止後續派發 */
  dispose(): void {
    this.disposed = true;
    this.queue.length = 0;
    this.queuedSet.clear();
    for (const entry of this.entries.values()) {
      if (entry.status === 'ready') {
        URL.revokeObjectURL(entry.url);
      }
    }
    this.entries.clear();
    this.snapshot = new Map();
  }

  private pump(): void {
    if (this.disposed) {
      return;
    }

    while (this.activeCount < this.concurrency && this.queue.length > 0) {
      const fileId = this.queue.shift()!;
      this.queuedSet.delete(fileId);
      this.startLoad(fileId);
    }
  }

  private startLoad(fileId: string): void {
    this.activeCount += 1;

    void fetchArwEmbeddedPreviewBlob(this.driveClient, fileId)
      .then((blob) => {
        if (this.disposed) {
          return;
        }
        if (!blob) {
          this.entries.set(fileId, { status: 'unavailable' });
        } else {
          const url = URL.createObjectURL(blob);
          this.entries.set(fileId, { status: 'ready', url });
        }
        this.emitChange();
      })
      .catch(() => {
        if (this.disposed) {
          return;
        }
        this.entries.set(fileId, { status: 'unavailable' });
        this.emitChange();
      })
      .finally(() => {
        this.activeCount -= 1;
        this.pump();
      });
  }

  private emitChange(): void {
    this.snapshot = new Map(this.entries);
    for (const listener of this.listeners) {
      listener();
    }
  }
}
