import { describe, expect, it, vi } from 'vitest';
import type { DriveFileWithPath } from '../drive/types';
import type { PhotoPair } from './pairing';
import {
  fetchPairRating,
  RATING_RANGE_END,
  RATING_RANGE_START,
  RatingLoader,
} from './ratingLoader';

function makeFile(id: string, name: string): DriveFileWithPath {
  return {
    id,
    name,
    mimeType: name.toLowerCase().endsWith('.arw') ? 'image/x-sony-arw' : 'image/jpeg',
    parents: ['folder-1'],
    pathSegments: [],
    relativePath: name,
  };
}

function makePair(stem: string, opts: { jpg?: boolean; raw?: boolean } = {}): PhotoPair {
  const hasJpg = opts.jpg ?? true;
  const hasRaw = opts.raw ?? true;
  return {
    stem,
    jpg: hasJpg ? makeFile(`${stem}-jpg`, `${stem}.JPG`) : undefined,
    raw: hasRaw ? makeFile(`${stem}-raw`, `${stem}.ARW`) : undefined,
  };
}

function encodeRating(rating: number | null): Uint8Array {
  const xml =
    rating === null
      ? '<x:xmpmeta><rdf:Description/></x:xmpmeta>'
      : `<x:xmpmeta><rdf:Description><xmp:Rating>${rating}</xmp:Rating></rdf:Description></x:xmpmeta>`;
  return new TextEncoder().encode(xml);
}

describe('fetchPairRating', () => {
  it('成對照片 JPG 有星號（> 0）時直接採用，不讀 RAW', async () => {
    const downloadFileRange = vi.fn().mockResolvedValueOnce(encodeRating(4));
    const pair = makePair('DSC00001');

    const result = await fetchPairRating({ downloadFileRange }, pair);

    expect(result).toBe(4);
    expect(downloadFileRange).toHaveBeenCalledTimes(1);
    expect(downloadFileRange).toHaveBeenCalledWith(
      'DSC00001-jpg',
      RATING_RANGE_START,
      RATING_RANGE_END,
    );
  });

  it('成對照片 JPG 為 0 或 null 時會再讀 RAW，任一有星號就算', async () => {
    const downloadFileRange = vi
      .fn()
      .mockResolvedValueOnce(encodeRating(0))
      .mockResolvedValueOnce(encodeRating(5));
    const pair = makePair('DSC00002');

    const result = await fetchPairRating({ downloadFileRange }, pair);

    expect(result).toBe(5);
    expect(downloadFileRange).toHaveBeenCalledTimes(2);
    expect(downloadFileRange).toHaveBeenNthCalledWith(1, 'DSC00002-jpg', 0, 65535);
    expect(downloadFileRange).toHaveBeenNthCalledWith(2, 'DSC00002-raw', 0, 65535);
  });

  it('沒有 JPG 時直接讀 RAW', async () => {
    const downloadFileRange = vi.fn().mockResolvedValueOnce(encodeRating(2));
    const pair = makePair('DSC00003', { jpg: false, raw: true });

    const result = await fetchPairRating({ downloadFileRange }, pair);

    expect(result).toBe(2);
    expect(downloadFileRange).toHaveBeenCalledTimes(1);
    expect(downloadFileRange).toHaveBeenCalledWith('DSC00003-raw', 0, 65535);
  });

  it('下載失敗時靜默回傳 undefined，不拋出錯誤', async () => {
    const downloadFileRange = vi.fn().mockRejectedValue(new Error('network error'));
    const pair = makePair('DSC00004');

    const result = await fetchPairRating({ downloadFileRange }, pair);

    expect(result).toBeUndefined();
  });
});

describe('RatingLoader', () => {
  it('快取星號結果、不重複請求，並正確累計 ratedCount', async () => {
    const ratingByFile: Record<string, number | null> = {
      'DSC00001-jpg': 3,
      'DSC00002-jpg': 0,
      'DSC00002-raw': 0,
      'DSC00003-jpg': null,
      'DSC00003-raw': 5,
    };

    const downloadFileRange = vi.fn(async (fileId: string) => {
      return encodeRating(ratingByFile[fileId] ?? null);
    });

    const loader = new RatingLoader({ driveClient: { downloadFileRange } });
    const pairs = [makePair('DSC00001'), makePair('DSC00002'), makePair('DSC00003')];

    loader.prioritize(pairs);
    // 重複呼叫 prioritize 不應造成重複請求
    loader.prioritize(pairs);
    loader.startBackgroundScan(pairs);

    await vi.waitFor(() => {
      expect(loader.getSnapshot().ratings.size).toBe(3);
    });

    const snapshot = loader.getSnapshot();
    expect(snapshot.ratings.get('DSC00001')).toBe(3);
    expect(snapshot.ratings.get('DSC00002')).toBe(0);
    expect(snapshot.ratings.get('DSC00003')).toBe(5);
    expect(snapshot.ratedCount).toBe(2);
    // DSC00001 只讀 JPG（1），DSC00002 讀 JPG+RAW（2），DSC00003 讀 JPG+RAW（2）
    expect(downloadFileRange).toHaveBeenCalledTimes(5);

    loader.dispose();
  });

  it('高優先權並行數上限為 3，背景掃描並行數上限為 2', async () => {
    let active = 0;
    let maxActive = 0;
    const resolvers: Array<() => void> = [];

    const downloadFileRange = vi.fn(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise<void>((resolve) => {
        resolvers.push(() => {
          active -= 1;
          resolve();
        });
      });
      return encodeRating(1);
    });

    // 先測背景掃描最多 2 並行
    const bgLoader = new RatingLoader({
      driveClient: { downloadFileRange },
      priorityConcurrency: 3,
      backgroundConcurrency: 2,
    });
    const bgPairs = [
      makePair('BG1', { raw: false }),
      makePair('BG2', { raw: false }),
      makePair('BG3', { raw: false }),
      makePair('BG4', { raw: false }),
    ];
    bgLoader.startBackgroundScan(bgPairs);
    expect(active).toBe(2);
    expect(maxActive).toBe(2);

    while (resolvers.length > 0) {
      resolvers.shift()!();
      await Promise.resolve();
      await Promise.resolve();
    }
    expect(maxActive).toBe(2);
    bgLoader.dispose();

    // 再測高優先權預載最多 3 並行
    maxActive = 0;
    const prioLoader = new RatingLoader({
      driveClient: { downloadFileRange },
      priorityConcurrency: 3,
      backgroundConcurrency: 2,
    });
    const prioPairs = [
      makePair('P1', { raw: false }),
      makePair('P2', { raw: false }),
      makePair('P3', { raw: false }),
      makePair('P4', { raw: false }),
    ];
    prioLoader.prioritize(prioPairs);
    expect(active).toBe(3);
    expect(maxActive).toBe(3);

    while (resolvers.length > 0) {
      resolvers.shift()!();
      await Promise.resolve();
      await Promise.resolve();
    }
    expect(maxActive).toBe(3);
    prioLoader.dispose();
  });
});
