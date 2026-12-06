import { describe, expect, it } from 'vitest';
import { parseFocalLength35 } from './exifFocal35';

interface SyntheticTiffOptions {
  littleEndian: boolean;
  includeExifIfd?: boolean;
  focal35?: number;
  extraIfd0Entries?: number;
  extraExifEntries?: number;
  corruptExifPointer?: number;
}

function writeUint16(
  buf: Uint8Array,
  offset: number,
  value: number,
  littleEndian: boolean,
): void {
  if (littleEndian) {
    buf[offset] = value & 0xff;
    buf[offset + 1] = (value >>> 8) & 0xff;
  } else {
    buf[offset] = (value >>> 8) & 0xff;
    buf[offset + 1] = value & 0xff;
  }
}

function writeUint32(
  buf: Uint8Array,
  offset: number,
  value: number,
  littleEndian: boolean,
): void {
  if (littleEndian) {
    buf[offset] = value & 0xff;
    buf[offset + 1] = (value >>> 8) & 0xff;
    buf[offset + 2] = (value >>> 16) & 0xff;
    buf[offset + 3] = (value >>> 24) & 0xff;
  } else {
    buf[offset] = (value >>> 24) & 0xff;
    buf[offset + 1] = (value >>> 16) & 0xff;
    buf[offset + 2] = (value >>> 8) & 0xff;
    buf[offset + 3] = value & 0xff;
  }
}

/** 合成最小可用的 TIFF（等同 ARW 開頭結構） */
function buildSyntheticTiff(options: SyntheticTiffOptions): Uint8Array {
  const {
    littleEndian,
    includeExifIfd = true,
    focal35,
    extraIfd0Entries = 1,
    extraExifEntries = 1,
    corruptExifPointer,
  } = options;

  const ifd0Offset = 8;
  const ifd0EntryCount = extraIfd0Entries + (includeExifIfd ? 1 : 0);
  const ifd0Size = 2 + ifd0EntryCount * 12 + 4; // count + entries + nextIFD(0)
  const exifIfdOffset = ifd0Offset + ifd0Size;

  const hasFocalEntry = focal35 !== undefined;
  const exifEntryCount = extraExifEntries + (hasFocalEntry ? 1 : 0);
  const exifIfdSize = includeExifIfd ? 2 + exifEntryCount * 12 + 4 : 0;

  const totalSize = ifd0Offset + ifd0Size + exifIfdSize;
  const buf = new Uint8Array(totalSize);

  // TIFF Header
  if (littleEndian) {
    buf[0] = 0x49; // 'I'
    buf[1] = 0x49; // 'I'
  } else {
    buf[0] = 0x4d; // 'M'
    buf[1] = 0x4d; // 'M'
  }
  writeUint16(buf, 2, 42, littleEndian);
  writeUint32(buf, 4, ifd0Offset, littleEndian);

  // IFD0
  writeUint16(buf, ifd0Offset, ifd0EntryCount, littleEndian);
  let cursor = ifd0Offset + 2;

  for (let i = 0; i < extraIfd0Entries; i += 1) {
    // 放個普通的 Orientation (0x0112) tag
    writeUint16(buf, cursor, 0x0112, littleEndian);
    writeUint16(buf, cursor + 2, 3, littleEndian); // SHORT
    writeUint32(buf, cursor + 4, 1, littleEndian);
    writeUint16(buf, cursor + 8, 1, littleEndian);
    cursor += 12;
  }

  if (includeExifIfd) {
    // ExifIFDPointer (0x8769)
    writeUint16(buf, cursor, 0x8769, littleEndian);
    writeUint16(buf, cursor + 2, 4, littleEndian); // LONG
    writeUint32(buf, cursor + 4, 1, littleEndian);
    writeUint32(
      buf,
      cursor + 8,
      corruptExifPointer ?? exifIfdOffset,
      littleEndian,
    );
    cursor += 12;
  }

  // Next IFD offset = 0
  writeUint32(buf, cursor, 0, littleEndian);

  // Exif IFD
  if (includeExifIfd) {
    writeUint16(buf, exifIfdOffset, exifEntryCount, littleEndian);
    let exifCursor = exifIfdOffset + 2;

    for (let i = 0; i < extraExifEntries; i += 1) {
      // 放個普通 tag（例如 ISO 0x8827）
      writeUint16(buf, exifCursor, 0x8827, littleEndian);
      writeUint16(buf, exifCursor + 2, 3, littleEndian); // SHORT
      writeUint32(buf, exifCursor + 4, 1, littleEndian);
      writeUint16(buf, exifCursor + 8, 100, littleEndian);
      exifCursor += 12;
    }

    if (hasFocalEntry) {
      // FocalLengthIn35mmFilm (0xA405), SHORT (3), count 1
      writeUint16(buf, exifCursor, 0xa405, littleEndian);
      writeUint16(buf, exifCursor + 2, 3, littleEndian);
      writeUint32(buf, exifCursor + 4, 1, littleEndian);
      writeUint16(buf, exifCursor + 8, focal35, littleEndian);
      exifCursor += 12;
    }

    writeUint32(buf, exifCursor, 0, littleEndian);
  }

  return buf;
}

/** 將合成的 TIFF 包成含 APP0 + APP1(Exif) 的 JPEG */
function wrapInJpeg(tiff: Uint8Array, withLeadingApp0 = true): Uint8Array {
  const parts: number[] = [0xff, 0xd8]; // SOI

  if (withLeadingApp0) {
    // 模擬 JFIF APP0 segment
    const app0Data = [0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01];
    const app0Len = app0Data.length + 2;
    parts.push(0xff, 0xe0, (app0Len >>> 8) & 0xff, app0Len & 0xff, ...app0Data);
  }

  // APP1 Exif\0\0 + TIFF
  const exifHeader = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
  const app1Len = 2 + exifHeader.length + tiff.length;
  parts.push(
    0xff,
    0xe1,
    (app1Len >>> 8) & 0xff,
    app1Len & 0xff,
    ...exifHeader,
    ...tiff,
  );

  // EOI
  parts.push(0xff, 0xd9);
  return new Uint8Array(parts);
}

describe('parseFocalLength35', () => {
  it('能從 JPG 小端 EXIF 正確解析 35mm 等效焦距', () => {
    const tiff = buildSyntheticTiff({ littleEndian: true, focal35: 24 });
    const jpeg = wrapInJpeg(tiff, true);

    expect(parseFocalLength35(jpeg)).toBe(24);
  });

  it('能從 ARW（TIFF）小端開頭正確解析 35mm 等效焦距', () => {
    const arw = buildSyntheticTiff({ littleEndian: true, focal35: 200 });

    expect(parseFocalLength35(arw)).toBe(200);
  });

  it('能正確支援大端（Big-Endian）的 JPG 與 ARW', () => {
    const bigEndianTiff = buildSyntheticTiff({ littleEndian: false, focal35: 70 });
    const bigEndianJpeg = wrapInJpeg(bigEndianTiff, false);

    expect(parseFocalLength35(bigEndianTiff)).toBe(70);
    expect(parseFocalLength35(bigEndianJpeg)).toBe(70);
  });

  it('找不到 tag 0xA405、沒有 Exif IFD 或數值為 0 時回傳 null', () => {
    const noFocalTag = buildSyntheticTiff({
      littleEndian: true,
      includeExifIfd: true,
      focal35: undefined,
    });
    const noExifIfd = buildSyntheticTiff({
      littleEndian: true,
      includeExifIfd: false,
    });
    const zeroFocal = buildSyntheticTiff({
      littleEndian: true,
      includeExifIfd: true,
      focal35: 0,
    });

    expect(parseFocalLength35(wrapInJpeg(noFocalTag))).toBeNull();
    expect(parseFocalLength35(noExifIfd)).toBeNull();
    expect(parseFocalLength35(zeroFocal)).toBeNull();
  });

  it('輸入遭到截斷或指標超出範圍時回傳 null 且不拋出錯誤', () => {
    const validJpeg = wrapInJpeg(
      buildSyntheticTiff({ littleEndian: true, focal35: 50 }),
    );
    const validArw = buildSyntheticTiff({ littleEndian: true, focal35: 50 });

    // 測試每一個截斷長度都不會拋錯
    for (let len = 0; len < validJpeg.length; len += 1) {
      const truncated = validJpeg.subarray(0, len);
      expect(() => parseFocalLength35(truncated)).not.toThrow();
    }
    for (let len = 0; len < validArw.length; len += 1) {
      const truncated = validArw.subarray(0, len);
      expect(() => parseFocalLength35(truncated)).not.toThrow();
    }

    // 截斷在 Exif IFD 中途應回傳 null
    expect(parseFocalLength35(validArw.subarray(0, validArw.length - 10))).toBeNull();
    expect(parseFocalLength35(new Uint8Array())).toBeNull();

    // ExifIFDPointer 指向超出範圍的位置
    const badPointer = buildSyntheticTiff({
      littleEndian: true,
      focal35: 35,
      corruptExifPointer: 0x00ffffff,
    });
    expect(parseFocalLength35(badPointer)).toBeNull();
  });

  it('非 JPEG/TIFF 資料回傳 null', () => {
    const textBytes = new TextEncoder().encode('hello world not an image');
    expect(parseFocalLength35(textBytes)).toBeNull();
  });
});
