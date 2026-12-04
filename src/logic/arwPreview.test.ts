import { describe, expect, it, vi } from 'vitest';
import {
  ARW_PREVIEW_RANGE_END,
  ARW_PREVIEW_RANGE_START,
  extractLargestEmbeddedJpeg,
  fetchArwEmbeddedPreviewBlob,
} from './arwPreview';

/** 合成一段具基本合法結構的 JPEG 位元組（SOI + APP1 + SOS + 資料 + EOI） */
function buildSyntheticJpeg(payloadSize: number, fillByte = 0x42): Uint8Array {
  // FF D8 FF E0 00 04 4A 46 FF DA 00 04 01 00 <payload...> FF D9
  const header = [
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, // APP0 (length=4)
    0xff, 0xda, 0x00, 0x04, 0x01, 0x00, // SOS (length=4)
  ];
  const result = new Uint8Array(header.length + payloadSize + 2);
  result.set(header, 0);
  result.fill(fillByte, header.length, header.length + payloadSize);
  result[result.length - 2] = 0xff;
  result[result.length - 1] = 0xd9;
  return result;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

describe('extractLargestEmbeddedJpeg', () => {
  it('從多段內嵌 JPEG 中找出完整且最大的一段（模擬 ARW 內含三段預覽）', () => {
    const tiffHeader = new Uint8Array(128).fill(0x11);
    const smallThumb = buildSyntheticJpeg(200, 0x22);
    const gap1 = new Uint8Array(64).fill(0x33);
    const mediumPreview = buildSyntheticJpeg(1200, 0x44);
    const gap2 = new Uint8Array(64).fill(0x55);
    const largePreview = buildSyntheticJpeg(4000, 0x66);
    const trailingRaw = new Uint8Array(512).fill(0x77);

    const syntheticArw = concatBytes(
      tiffHeader,
      smallThumb,
      gap1,
      mediumPreview,
      gap2,
      largePreview,
      trailingRaw,
    );

    const extracted = extractLargestEmbeddedJpeg(syntheticArw);
    expect(extracted).not.toBeNull();
    expect(extracted!.length).toBe(largePreview.length);
    expect(Array.from(extracted!)).toEqual(Array.from(largePreview));
  });

  it('忽略結尾不完整（被截斷、缺少 FFD9）的較大區段，回傳最大的完整區段', () => {
    const completeSmall = buildSyntheticJpeg(300, 0x21);
    const truncatedLarge = buildSyntheticJpeg(3000, 0x55).slice(0, -2); // 移除尾端 FF D9

    const buffer = concatBytes(
      new Uint8Array([0x49, 0x49, 0x2a, 0x00]),
      completeSmall,
      new Uint8Array(32),
      truncatedLarge,
    );

    const extracted = extractLargestEmbeddedJpeg(buffer);
    expect(extracted).not.toBeNull();
    expect(extracted!.length).toBe(completeSmall.length);
    expect(Array.from(extracted!)).toEqual(Array.from(completeSmall));
  });

  it('外層 JPEG 的 APP1 裡嵌有小縮圖（內含 FFD8FF...FFD9）時，不會提早截斷外層 JPEG', () => {
    const innerThumb = buildSyntheticJpeg(40, 0xaa);
    const app1Length = 2 + innerThumb.length;
    const outerPayload = new Uint8Array(600).fill(0xbb);

    const outerJpeg = concatBytes(
      new Uint8Array([0xff, 0xd8]), // SOI
      new Uint8Array([0xff, 0xe1, (app1Length >> 8) & 0xff, app1Length & 0xff]), // APP1
      innerThumb, // APP1 裡面的小縮圖
      new Uint8Array([0xff, 0xda, 0x00, 0x04, 0x01, 0x00]), // SOS
      outerPayload,
      new Uint8Array([0xff, 0xd9]), // 外層 EOI
    );

    const extracted = extractLargestEmbeddedJpeg(outerJpeg);
    expect(extracted).not.toBeNull();
    expect(extracted!.length).toBe(outerJpeg.length);
    expect(Array.from(extracted!)).toEqual(Array.from(outerJpeg));
  });

  it('非標準簡化位元組序列（僅有 FFD8FF...FFD9）也能正確擷取最大完整段', () => {
    const seg1 = new Uint8Array([0xff, 0xd8, 0xff, 0x01, 0x02, 0xff, 0xd9]);
    const seg2 = new Uint8Array([
      0xff, 0xd8, 0xff, 0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0xff, 0xd9,
    ]);
    const buffer = concatBytes(new Uint8Array([0x00, 0x01]), seg1, new Uint8Array([0x99]), seg2);

    const extracted = extractLargestEmbeddedJpeg(buffer);
    expect(extracted).not.toBeNull();
    expect(Array.from(extracted!)).toEqual(Array.from(seg2));
  });

  it('完全沒有完整 JPEG 時回傳 null', () => {
    expect(extractLargestEmbeddedJpeg(new Uint8Array([]))).toBeNull();
    expect(extractLargestEmbeddedJpeg(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toBeNull();
    // 只有 SOI 沒有 EOI
    expect(
      extractLargestEmbeddedJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x12, 0x34])),
    ).toBeNull();
  });
});

describe('fetchArwEmbeddedPreviewBlob', () => {
  it('使用前 2.5MB Range 請求讀取 ARW 並回傳 image/jpeg Blob', async () => {
    const jpeg = buildSyntheticJpeg(256, 0x7a);
    const downloadFileRange = vi.fn(async () =>
      concatBytes(new Uint8Array(16), jpeg, new Uint8Array(16)),
    );

    const blob = await fetchArwEmbeddedPreviewBlob({ downloadFileRange }, 'raw-123');

    expect(downloadFileRange).toHaveBeenCalledWith(
      'raw-123',
      ARW_PREVIEW_RANGE_START,
      ARW_PREVIEW_RANGE_END,
    );
    expect(blob).not.toBeNull();
    expect(blob!.type).toBe('image/jpeg');
    expect(blob!.size).toBe(jpeg.length);
  });

  it('找不到內嵌預覽時回傳 null', async () => {
    const downloadFileRange = vi.fn(async () => new Uint8Array(64).fill(0x00));
    const blob = await fetchArwEmbeddedPreviewBlob({ downloadFileRange }, 'raw-empty');
    expect(blob).toBeNull();
  });
});
