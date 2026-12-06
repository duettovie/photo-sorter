/**
 * 從 JPEG 或 ARW（TIFF）開頭位元組解析 EXIF 的 35mm 等效焦距（FocalLengthIn35mmFilm，tag 0xA405）。
 *
 * 支援格式：
 * - JPEG：SOI（FF D8）後的 APP1（FF E1）內 `Exif\0\0` 之後的 TIFF 結構
 * - ARW / TIFF：開頭即為 `II*\0`（小端）或 `MM\0*`（大端）
 *
 * 所有邊界都做嚴格檢查；資料截斷、格式異常或找不到 tag 時回傳 null，絕不拋出錯誤。
 */

const TAG_EXIF_IFD_POINTER = 0x8769;
const TAG_FOCAL_LENGTH_35MM = 0xa405;
const TIFF_TYPE_SHORT = 3;
const TIFF_TYPE_LONG = 4;
const TIFF_TYPE_IFD = 13;

function readUint16(
  bytes: Uint8Array,
  offset: number,
  littleEndian: boolean,
): number {
  if (littleEndian) {
    return bytes[offset] | (bytes[offset + 1] << 8);
  }
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint32(
  bytes: Uint8Array,
  offset: number,
  littleEndian: boolean,
): number {
  if (littleEndian) {
    return (
      (bytes[offset] |
        (bytes[offset + 1] << 8) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 24)) >>>
      0
    );
  }
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function hasExifHeader(bytes: Uint8Array, offset: number, end: number): boolean {
  if (offset + 6 > end) {
    return false;
  }
  return (
    bytes[offset] === 0x45 && // 'E'
    bytes[offset + 1] === 0x78 && // 'x'
    bytes[offset + 2] === 0x69 && // 'i'
    bytes[offset + 3] === 0x66 && // 'f'
    bytes[offset + 4] === 0x00 &&
    bytes[offset + 5] === 0x00
  );
}

function parseFocalLength35FromTiff(
  bytes: Uint8Array,
  tiffStart: number,
  tiffEnd: number,
): number | null {
  if (tiffStart < 0 || tiffEnd > bytes.length || tiffEnd - tiffStart < 8) {
    return null;
  }

  let littleEndian: boolean;
  if (bytes[tiffStart] === 0x49 && bytes[tiffStart + 1] === 0x49) {
    // 'II' 小端
    littleEndian = true;
  } else if (bytes[tiffStart] === 0x4d && bytes[tiffStart + 1] === 0x4d) {
    // 'MM' 大端
    littleEndian = false;
  } else {
    return null;
  }

  const magic = readUint16(bytes, tiffStart + 2, littleEndian);
  if (magic !== 42) {
    return null;
  }

  const ifd0Offset = readUint32(bytes, tiffStart + 4, littleEndian);
  if (ifd0Offset < 8) {
    return null;
  }

  const ifd0Pos = tiffStart + ifd0Offset;
  if (ifd0Pos + 2 > tiffEnd) {
    return null;
  }

  const ifd0Count = readUint16(bytes, ifd0Pos, littleEndian);
  let exifIfdOffset: number | null = null;

  for (let i = 0; i < ifd0Count; i += 1) {
    const entryPos = ifd0Pos + 2 + i * 12;
    if (entryPos + 12 > tiffEnd) {
      break;
    }

    const tag = readUint16(bytes, entryPos, littleEndian);
    if (tag === TAG_EXIF_IFD_POINTER) {
      const type = readUint16(bytes, entryPos + 2, littleEndian);
      const count = readUint32(bytes, entryPos + 4, littleEndian);
      if (count >= 1 && (type === TIFF_TYPE_LONG || type === TIFF_TYPE_IFD)) {
        exifIfdOffset = readUint32(bytes, entryPos + 8, littleEndian);
      }
      break;
    }
  }

  if (exifIfdOffset === null || exifIfdOffset < 8) {
    return null;
  }

  const exifIfdPos = tiffStart + exifIfdOffset;
  if (exifIfdPos + 2 > tiffEnd) {
    return null;
  }

  const exifCount = readUint16(bytes, exifIfdPos, littleEndian);
  for (let i = 0; i < exifCount; i += 1) {
    const entryPos = exifIfdPos + 2 + i * 12;
    if (entryPos + 12 > tiffEnd) {
      break;
    }

    const tag = readUint16(bytes, entryPos, littleEndian);
    if (tag !== TAG_FOCAL_LENGTH_35MM) {
      continue;
    }

    const type = readUint16(bytes, entryPos + 2, littleEndian);
    const count = readUint32(bytes, entryPos + 4, littleEndian);
    if (count < 1) {
      return null;
    }

    if (type === TIFF_TYPE_SHORT) {
      const value = readUint16(bytes, entryPos + 8, littleEndian);
      // EXIF 規格中 0 代表未知
      return value > 0 ? value : null;
    }

    if (type === TIFF_TYPE_LONG) {
      const value = readUint32(bytes, entryPos + 8, littleEndian);
      return value > 0 ? value : null;
    }

    return null;
  }

  return null;
}

function parseFocalLength35FromJpeg(bytes: Uint8Array): number | null {
  const length = bytes.length;
  let pos = 2; // 跳過 FF D8

  while (pos + 1 < length) {
    if (bytes[pos] !== 0xff) {
      return null;
    }

    // 略過連續的 0xFF 填補位元組
    while (pos < length && bytes[pos] === 0xff) {
      pos += 1;
    }
    if (pos >= length) {
      return null;
    }

    const marker = bytes[pos];
    pos += 1;

    // 遇到填充、EOI 或 SOS（影像掃描開始）即停止
    if (marker === 0x00 || marker === 0xd9 || marker === 0xda) {
      return null;
    }

    // 無長度欄位的獨立 marker（RST0–RST7, SOI, TEM）
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      continue;
    }

    if (pos + 1 >= length) {
      return null;
    }

    const segmentLength = (bytes[pos] << 8) | bytes[pos + 1];
    if (segmentLength < 2) {
      return null;
    }

    const dataStart = pos + 2;
    const segmentEnd = pos + segmentLength;
    const clampedEnd = Math.min(length, segmentEnd);

    if (marker === 0xe1 && hasExifHeader(bytes, dataStart, clampedEnd)) {
      const parsed = parseFocalLength35FromTiff(bytes, dataStart + 6, clampedEnd);
      if (parsed !== null) {
        return parsed;
      }
    }

    if (segmentEnd > length) {
      return null;
    }
    pos = segmentEnd;
  }

  return null;
}

/**
 * 從 JPEG 或 ARW（TIFF）開頭位元組解析 35mm 等效焦距（單位 mm）。
 * 找不到、數值為 0、格式不符或位元組遭截斷時皆回傳 null，不拋出錯誤。
 */
export function parseFocalLength35(bytes: Uint8Array): number | null {
  if (bytes.length < 8) {
    return null;
  }

  // JPEG SOI: FF D8
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    return parseFocalLength35FromJpeg(bytes);
  }

  // TIFF / ARW: II*\0 或 MM\0*
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d)
  ) {
    return parseFocalLength35FromTiff(bytes, 0, bytes.length);
  }

  return null;
}
