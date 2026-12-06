import type { DriveClient } from '../drive/client';
import { parseFocalLength35 } from './exifFocal35';
import type { PhotoPair } from './pairing';
import { parseXmpRating } from './xmpRating';

export const RATING_RANGE_START = 0;
export const RATING_RANGE_END = 65535;
export const DEFAULT_PRIORITY_CONCURRENCY = 3;
export const DEFAULT_BACKGROUND_CONCURRENCY = 2;

export type RatingRangeDownloader = Pick<DriveClient, 'downloadFileRange'>;

export interface RatingLoaderOptions {
  driveClient: RatingRangeDownloader;
  /** 預載視窗（目前這張＋接下來 5 張）的最大並行數，預設 3 */
  priorityConcurrency?: number;
  /** 背景全佇列掃描的最大並行數，預設 2 */
  backgroundConcurrency?: number;
}

export interface RatingLoaderSnapshot {
  /** 已成功讀出結果的評等快取（stem -> 0–5 或 null）；尚未讀完或失敗的不會在內 */
  ratings: ReadonlyMap<string, number | null>;
  /** 已成功讀出結果的 35mm 等效焦距快取（stem -> mm 或 null）；尚未讀完或失敗的不會在內 */
  focal35: ReadonlyMap<string, number | null>;
  /** 目前已讀到有相機星號（rating > 0）的照片張數 */
  ratedCount: number;
}

export interface PairHeaderMetadata {
  rating: number | null;
  focal35: number | null;
}

/**
 * 在同一次前 64KB Range 下載中同時解析相機評等與 35mm 等效焦距：
 * - 有 JPG 時先讀 JPG 前 64KB；若評等 > 0 直接採用，不再讀 RAW。
 * - 成對照片中 JPG 評等為 0 或 null（或讀取失敗）時，再讀 RAW 前 64KB（任一檔案有星號就算）。
 * - 等效焦距優先採用 JPG 的結果，JPG 讀不到才用 RAW 的。
 * - 只有 RAW 時直接讀 RAW 前 64KB。
 * - 讀取失敗時回傳 undefined，不拋出錯誤。
 */
export async function fetchPairHeaderMetadata(
  driveClient: RatingRangeDownloader,
  pair: PhotoPair,
): Promise<PairHeaderMetadata | undefined> {
  if (pair.jpg) {
    let jpgRating: number | null = null;
    let jpgFocal35: number | null = null;
    let jpgFailed = false;

    try {
      const jpgBytes = await driveClient.downloadFileRange(
        pair.jpg.id,
        RATING_RANGE_START,
        RATING_RANGE_END,
      );
      jpgRating = parseXmpRating(jpgBytes);
      jpgFocal35 = parseFocalLength35(jpgBytes);
    } catch {
      jpgFailed = true;
    }

    if (!jpgFailed && jpgRating !== null && jpgRating > 0) {
      return { rating: jpgRating, focal35: jpgFocal35 };
    }

    if (!pair.raw) {
      return jpgFailed ? undefined : { rating: jpgRating, focal35: jpgFocal35 };
    }

    try {
      const rawBytes = await driveClient.downloadFileRange(
        pair.raw.id,
        RATING_RANGE_START,
        RATING_RANGE_END,
      );
      const rawRating = parseXmpRating(rawBytes);
      const rawFocal35 = parseFocalLength35(rawBytes);
      const focal35 = jpgFocal35 ?? rawFocal35;

      if (rawRating !== null && rawRating > 0) {
        return { rating: rawRating, focal35 };
      }
      if (jpgRating === 0 || rawRating === 0) {
        return { rating: 0, focal35 };
      }
      return { rating: null, focal35 };
    } catch {
      return jpgFailed ? undefined : { rating: jpgRating, focal35: jpgFocal35 };
    }
  }

  if (pair.raw) {
    try {
      const rawBytes = await driveClient.downloadFileRange(
        pair.raw.id,
        RATING_RANGE_START,
        RATING_RANGE_END,
      );
      return {
        rating: parseXmpRating(rawBytes),
        focal35: parseFocalLength35(rawBytes),
      };
    } catch {
      return undefined;
    }
  }

  return { rating: null, focal35: null };
}

/**
 * 讀取單一照片組的相機評等：
 * - 有 JPG 時先讀 JPG 前 64KB；若 > 0 直接採用。
 * - 成對照片中 JPG 為 0 或 null（或讀取失敗）時，再讀 RAW 前 64KB（任一檔案有星號就算）。
 * - 只有 RAW 時直接讀 RAW 前 64KB。
 * - 讀取失敗時回傳 undefined，不拋出錯誤。
 */
export async function fetchPairRating(
  driveClient: RatingRangeDownloader,
  pair: PhotoPair,
): Promise<number | null | undefined> {
  const result = await fetchPairHeaderMetadata(driveClient, pair);
  return result?.rating;
}

/**
 * 相機星號讀取器：
 * - 支援高優先權預載視窗（最多 3 並行）與低優先權背景全佇列掃描（最多 2 並行）。
 * - 以 Map<stem, rating> 快取結果，同一組照片不重複發請求。
 * - 讀取失敗時靜默略過，不影響分類操作。
 */
export class RatingLoader {
  private readonly driveClient: RatingRangeDownloader;
  private readonly priorityConcurrency: number;
  private readonly backgroundConcurrency: number;

  private readonly ratings = new Map<string, number | null>();
  private readonly focal35 = new Map<string, number | null>();
  private readonly attemptedStems = new Set<string>();
  private readonly inFlightStems = new Set<string>();
  private readonly listeners = new Set<() => void>();

  private priorityQueue: PhotoPair[] = [];
  private backgroundQueue: PhotoPair[] = [];
  private activeCount = 0;
  private ratedCount = 0;
  private paused = false;
  private disposed = false;

  private snapshot: RatingLoaderSnapshot = {
    ratings: new Map(),
    focal35: new Map(),
    ratedCount: 0,
  };

  constructor(options: RatingLoaderOptions) {
    this.driveClient = options.driveClient;
    this.priorityConcurrency = Math.max(
      1,
      options.priorityConcurrency ?? DEFAULT_PRIORITY_CONCURRENCY,
    );
    this.backgroundConcurrency = Math.max(
      1,
      options.backgroundConcurrency ?? DEFAULT_BACKGROUND_CONCURRENCY,
    );
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): RatingLoaderSnapshot => {
    return this.snapshot;
  };

  /** 設定目前視窗（目前這張＋接下來 5 張）為高優先權預載 */
  prioritize(pairs: PhotoPair[]): void {
    if (this.disposed) {
      return;
    }
    this.priorityQueue = pairs.filter(
      (pair) => !this.attemptedStems.has(pair.stem) && !this.inFlightStems.has(pair.stem),
    );
    this.pump();
  }

  /** 啟動背景低並行數掃描，把整個佇列的星號讀完 */
  startBackgroundScan(pairs: PhotoPair[]): void {
    if (this.disposed) {
      return;
    }
    this.backgroundQueue = pairs.filter(
      (pair) => !this.attemptedStems.has(pair.stem) && !this.inFlightStems.has(pair.stem),
    );
    this.pump();
  }

  /** 暫停派發後續請求（配合 React StrictMode / 卸載使用） */
  pause(): void {
    this.paused = true;
  }

  /** 恢復派發請求 */
  resume(): void {
    if (this.disposed) {
      return;
    }
    this.paused = false;
    this.pump();
  }

  /** 停止派發後續請求並清除佇列 */
  dispose(): void {
    this.disposed = true;
    this.paused = true;
    this.priorityQueue = [];
    this.backgroundQueue = [];
    this.listeners.clear();
  }

  private dequeueNext(queue: PhotoPair[]): PhotoPair | null {
    while (queue.length > 0) {
      const pair = queue.shift()!;
      if (!this.attemptedStems.has(pair.stem) && !this.inFlightStems.has(pair.stem)) {
        return pair;
      }
    }
    return null;
  }

  private pump(): void {
    if (this.disposed || this.paused) {
      return;
    }

    while (this.activeCount < this.priorityConcurrency) {
      const next = this.dequeueNext(this.priorityQueue);
      if (!next) {
        break;
      }
      this.startPair(next);
    }

    while (this.activeCount < this.backgroundConcurrency) {
      const next = this.dequeueNext(this.backgroundQueue);
      if (!next) {
        break;
      }
      this.startPair(next);
    }
  }

  private startPair(pair: PhotoPair): void {
    this.activeCount += 1;
    this.inFlightStems.add(pair.stem);

    void fetchPairHeaderMetadata(this.driveClient, pair)
      .then((metadata) => {
        if (this.disposed) {
          return;
        }
        this.attemptedStems.add(pair.stem);
        if (metadata !== undefined) {
          this.ratings.set(pair.stem, metadata.rating);
          this.focal35.set(pair.stem, metadata.focal35);
          if (metadata.rating !== null && metadata.rating > 0) {
            this.ratedCount += 1;
          }
          this.snapshot = {
            ratings: new Map(this.ratings),
            focal35: new Map(this.focal35),
            ratedCount: this.ratedCount,
          };
          for (const listener of this.listeners) {
            listener();
          }
        }
      })
      .finally(() => {
        this.activeCount -= 1;
        this.inFlightStems.delete(pair.stem);
        if (!this.disposed && !this.paused) {
          this.pump();
        }
      });
  }
}
