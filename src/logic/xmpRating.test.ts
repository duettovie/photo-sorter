import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseXmpRating } from './xmpRating';

const currentDir = dirname(fileURLToPath(import.meta.url));

function readFixture(filename: string): Uint8Array {
  const buffer = readFileSync(resolve(currentDir, '__fixtures__', filename));
  return new Uint8Array(buffer);
}

function encodeLatin1(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

describe('parseXmpRating', () => {
  it('從仿造 JPEG 測試檔（FFD8 + APP1 Exif + XMP APP1）讀出星號 3', () => {
    const bytes = readFixture('sample-rating-3.jpg');

    // 確認測試檔開頭符合 JPEG SOI 與 APP1 結構
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]).toBe(0xd8);
    expect(bytes[2]).toBe(0xff);
    expect(bytes[3]).toBe(0xe1);

    expect(parseXmpRating(bytes)).toBe(3);
  });

  it('從仿造 ARW 測試檔（II*\\0 + 第 400 位元組處 XMP）讀出星號 0', () => {
    const bytes = readFixture('sample-rating-0.arw');

    // 確認測試檔開頭為 TIFF Little-Endian（II*\0）且第 400 位元組為 XMP 開頭
    expect(bytes[0]).toBe(0x49); // I
    expect(bytes[1]).toBe(0x49); // I
    expect(bytes[2]).toBe(0x2a); // *
    expect(bytes[3]).toBe(0x00); // \0
    expect(String.fromCharCode(...bytes.slice(400, 409))).toBe('<?xpacket');

    expect(parseXmpRating(bytes)).toBe(0);
  });

  it('支援元素形式與前後空白（0–5）', () => {
    for (const value of [0, 1, 2, 3, 4, 5]) {
      const bytes = encodeLatin1(`<rdf:Description><xmp:Rating> ${value} </xmp:Rating></rdf:Description>`);
      expect(parseXmpRating(bytes)).toBe(value);
    }
  });

  it('支援屬性形式（雙引號與單引號）', () => {
    const doubleQuoted = encodeLatin1(
      '<rdf:Description rdf:about="" xmp:Rating="4" xmp:CreatorTool="DSC-RX100M7"/>',
    );
    const singleQuoted = encodeLatin1(
      "<rdf:Description rdf:about='' xmp:Rating='5'/>",
    );

    expect(parseXmpRating(doubleQuoted)).toBe(4);
    expect(parseXmpRating(singleQuoted)).toBe(5);
  });

  it('找不到評等欄位時回傳 null', () => {
    expect(parseXmpRating(new Uint8Array())).toBeNull();
    expect(parseXmpRating(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10]))).toBeNull();
    expect(
      parseXmpRating(
        encodeLatin1('<x:xmpmeta><rdf:Description xmp:Label="Red"/></x:xmpmeta>'),
      ),
    ).toBeNull();
  });

  it('負數評等（例如 -1 代表拒絕）視為 0', () => {
    expect(
      parseXmpRating(encodeLatin1('<xmp:Rating>-1</xmp:Rating>')),
    ).toBe(0);
    expect(
      parseXmpRating(encodeLatin1('<rdf:Description xmp:Rating="-1"/>')),
    ).toBe(0);
  });

  it('XMP 被截斷時安全回傳 null', () => {
    const truncatedElement = encodeLatin1(
      '<x:xmpmeta><rdf:Description><xmp:Rating>3</xmp:Rat',
    );
    const truncatedElementBeforeClose = encodeLatin1(
      '<x:xmpmeta><rdf:Description><xmp:Rating>4',
    );
    const truncatedAttr = encodeLatin1(
      '<rdf:Description rdf:about="" xmp:Rating="5',
    );

    expect(parseXmpRating(truncatedElement)).toBeNull();
    expect(parseXmpRating(truncatedElementBeforeClose)).toBeNull();
    expect(parseXmpRating(truncatedAttr)).toBeNull();
  });

  it('前置包含高位元組（0x80–0xFF）時仍能正確解析', () => {
    const binaryPrefix = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) {
      binaryPrefix[i] = i;
    }
    const xmpBytes = encodeLatin1('<xmp:Rating>2</xmp:Rating>');
    const combined = new Uint8Array(binaryPrefix.length + xmpBytes.length);
    combined.set(binaryPrefix, 0);
    combined.set(xmpBytes, binaryPrefix.length);

    expect(parseXmpRating(combined)).toBe(2);
  });
});
