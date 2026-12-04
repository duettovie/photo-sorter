const ELEMENT_RATING_PATTERN = /<xmp:Rating>\s*(-?\d+)\s*<\/xmp:Rating>/;
const ATTRIBUTE_RATING_PATTERN =
  /(?:^|[\s<])xmp:Rating\s*=\s*(?:"\s*(-?\d+)\s*"|'\s*(-?\d+)\s*')/;

const latin1Decoder = new TextDecoder('latin1');

function normalizeRating(raw: string): number | null {
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) {
    return null;
  }
  if (parsed < 0) {
    return 0;
  }
  if (parsed > 5) {
    return 5;
  }
  return parsed;
}

/**
 * 從檔案前段位元組（例如 JPG 或 ARW 前 64KB）直接以 latin1 字串搜尋 XMP 的相機評等。
 * 支援元素形式（<xmp:Rating>N</xmp:Rating>）與屬性形式（xmp:Rating="N" / xmp:Rating='N'）。
 *
 * - 回傳 0–5 之間的整數
 * - 負數（例如 -1 代表拒絕）視為 0
 * - 找不到或格式不完整（例如被截斷）時回傳 null
 */
export function parseXmpRating(bytes: Uint8Array): number | null {
  if (bytes.length === 0) {
    return null;
  }

  const text = latin1Decoder.decode(bytes);

  const elementMatch = ELEMENT_RATING_PATTERN.exec(text);
  if (elementMatch) {
    return normalizeRating(elementMatch[1]);
  }

  const attributeMatch = ATTRIBUTE_RATING_PATTERN.exec(text);
  if (attributeMatch) {
    return normalizeRating(attributeMatch[1] ?? attributeMatch[2]);
  }

  return null;
}
