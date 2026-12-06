import { describe, expect, it, vi } from 'vitest';
import type { DriveFileWithPath } from '../drive/types';
import type { PhotoPair } from './pairing';
import {
  fetchPairHeaderMetadata,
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

  it('在同一次 64KB 讀取中同步解析並快取 focal35（成對優先 JPG，JPG 讀不到才用 RAW）', async () => {
    const buildTiffWithFocalAndXmp = (
      focal35: number | null,
      rating: number | null,
    ): Uint8Array => {
      // 小端 TIFF：IFD0 有 ExifIFDPointer，Exif IFD 可選含 tag 0xA405，尾端附上 XMP
      const ifd0Offset = 8;
      const ifd0Size = 2 + 12 + 4;
      const exifOffset = ifd0Offset + ifd0Size;
      const exifCount = focal35 === null ? 0 : 1;
      const exifSize = 2 + exifCount * 12 + 4;
      const xmpBytes = encodeRating(rating);
      const buf = new Uint8Array(exifOffset + exifSize + xmpBytes.length);
      const view = new DataView(buf.buffer);

      // II*\0 + ifd0Offset
      buf[0] = 0x49;
      buf[1] = 0x49;
      view.setUint16(2, 42, true);
      view.setUint32(4, ifd0Offset, true);

      // IFD0: 1 entry (ExifIFDPointer 0x8769)
      view.setUint16(ifd0Offset, 1, true);
      view.setUint16(ifd0Offset + 2, 0x8769, true);
      view.setUint16(ifd0Offset + 4, 4, true);
      view.setUint32(ifd0Offset + 6, 1, true);
      view.setUint32(ifd0Offset + 10, exifOffset, true);

      // Exif IFD
      view.setUint16(exifOffset, exifCount, true);
      if (focal35 !== null) {
        view.setUint16(exifOffset + 2, 0xa405, true);
        view.setUint16(exifOffset + 4, 3, true);
        view.setUint32(exifOffset + 6, 1, true);
        view.setUint16(exifOffset + 10, focal35, true);
      }

      buf.set(xmpBytes, exifOffset + exifSize);
      return buf;
    };

    const wrapJpegWithXmp = (tiff: Uint8Array): Uint8Array => {
      // 把 TIFF 放進 APP1 Exif\0\0，讓 parseFocalLength35 與 parseXmpRating 都能從同一份位元組解析
      const exifHeader = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
      const app1Len = 2 + exifHeader.length + tiff.length;
      const out = new Uint8Array(2 + 2 + app1Len + 2);
      out[0] = 0xff;
      out[1] = 0xd8;
      out[2] = 0xff;
      out[3] = 0xe1;
      out[4] = (app1Len >>> 8) & 0xff;
      out[5] = app1Len & 0xff;
      out.set(exifHeader, 6);
      out.set(tiff, 12);
      out[out.length - 2] = 0xff;
      out[out.length - 1] = 0xd9;
      return out;
    };

    const files: Record<string, Uint8Array> = {
      // 成對：JPG 有星號也有 24mm，不應再讀 RAW
      'PAIR1-jpg': wrapJpegWithXmp(buildTiffWithFocalAndXmp(24, 4)),
      'PAIR1-raw': buildTiffWithFocalAndXmp(50, 4),
      // 成對：JPG 無星號且有 70mm，RAW 有 200mm -> 優先採用 JPG 的 70mm
      'PAIR2-jpg': wrapJpegWithXmp(buildTiffWithFocalAndXmp(70, 0)),
      'PAIR2-raw': buildTiffWithFocalAndXmp(200, 0),
      // 成對：JPG 無星號且讀不到焦距，RAW 有 135mm -> 回退採用 RAW 的 135mm
      'PAIR3-jpg': encodeRating(0),
      'PAIR3-raw': buildTiffWithFocalAndXmp(135, 3),
      // 只有 RAW：從 RAW 讀出 200mm
      'RAWONLY-raw': buildTiffWithFocalAndXmp(200, null),
    };

    const downloadFileRange = vi.fn(async (fileId: string) => {
      return files[fileId] ?? new Uint8Array();
    });

    // 先測單一函式
    const meta3 = await fetchPairHeaderMetadata(
      { downloadFileRange },
      makePair('PAIR3'),
    );
    expect(meta3).toEqual({ rating: 3, focal35: 135 });
    downloadFileRange.mockClear();

    const loader = new RatingLoader({ driveClient: { downloadFileRange } });
    const pairs = [
      makePair('PAIR1'),
      makePair('PAIR2'),
      makePair('PAIR3'),
      makePair('RAWONLY', { jpg: false, raw: true }),
    ];

    loader.prioritize(pairs);

    await vi.waitFor(() => {
      expect(loader.getSnapshot().focal35.size).toBe(4);
    });

    const snapshot = loader.getSnapshot();
    expect(snapshot.focal35.get('PAIR1')).toBe(24);
    expect(snapshot.focal35.get('PAIR2')).toBe(70);
    expect(snapshot.focal35.get('PAIR3')).toBe(135);
    expect(snapshot.focal35.get('RAWONLY')).toBe(200);
    // PAIR1(1) + PAIR2(2) + PAIR3(2) + RAWONLY(1) = 6，沒有多發任何請求
    expect(downloadFileRange).toHaveBeenCalledTimes(6);

    loader.dispose();
  });
});
