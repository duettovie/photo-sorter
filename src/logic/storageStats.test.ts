import { describe, expect, it } from 'vitest';
import type { DriveFileWithPath } from '../drive/types';
import type { PhotoPair } from './pairing';
import {
  BYTES_PER_GB,
  calculateDecisionPendingDeleteBytes,
  calculateDecisionPendingDeleteCount,
  formatCompactFileSize,
  formatGigabytes,
  parseFileSizeBytes,
  sumFileSizesBytes,
} from './storageStats';

function makeFile(id: string, name: string, size?: string): DriveFileWithPath {
  return {
    id,
    name,
    mimeType: name.endsWith('.ARW') ? 'image/x-sony-arw' : 'image/jpeg',
    size,
    parents: ['src'],
    pathSegments: ['DCIM'],
    relativePath: `DCIM/${name}`,
  };
}

describe('storageStats', () => {
  it('parseFileSizeBytes 與 sumFileSizesBytes 會安全處理字串與無效值', () => {
    expect(parseFileSizeBytes('24117248')).toBe(24117248);
    expect(parseFileSizeBytes(undefined)).toBe(0);
    expect(parseFileSizeBytes('')).toBe(0);
    expect(parseFileSizeBytes('-100')).toBe(0);
    expect(parseFileSizeBytes('not-a-number')).toBe(0);

    expect(
      sumFileSizesBytes([
        { size: '1000' },
        { size: undefined },
        { size: '2500' },
      ]),
    ).toBe(3500);
  });

  it('calculateDecisionPendingDeleteBytes 正確計算成對與落單照片的待刪除大小', () => {
    const paired: PhotoPair = {
      stem: 'DSC00001',
      jpg: makeFile('j1', 'DSC00001.JPG', '5000000'),
      raw: makeFile('r1', 'DSC00001.ARW', '24000000'),
    };
    const jpgOnly: PhotoPair = {
      stem: 'DSC00002',
      jpg: makeFile('j2', 'DSC00002.JPG', '6000000'),
    };
    const rawOnly: PhotoPair = {
      stem: 'DSC00003',
      raw: makeFile('r3', 'DSC00003.ARW', '25000000'),
    };

    // 成對
    expect(calculateDecisionPendingDeleteBytes(paired, 'keep_jpg')).toBe(24000000);
    expect(calculateDecisionPendingDeleteBytes(paired, 'keep_both')).toBe(0);
    expect(calculateDecisionPendingDeleteBytes(paired, 'discard')).toBe(29000000);
    expect(calculateDecisionPendingDeleteCount(paired, 'keep_jpg')).toBe(1);
    expect(calculateDecisionPendingDeleteCount(paired, 'keep_both')).toBe(0);
    expect(calculateDecisionPendingDeleteCount(paired, 'discard')).toBe(2);

    // 只有 JPG
    expect(calculateDecisionPendingDeleteBytes(jpgOnly, 'keep_jpg')).toBe(0);
    expect(calculateDecisionPendingDeleteBytes(jpgOnly, 'keep_both')).toBe(0);
    expect(calculateDecisionPendingDeleteBytes(jpgOnly, 'discard')).toBe(6000000);
    expect(calculateDecisionPendingDeleteCount(jpgOnly, 'keep_jpg')).toBe(0);
    expect(calculateDecisionPendingDeleteCount(jpgOnly, 'discard')).toBe(1);

    // 只有 RAW（留 JPG 意思是留下 RAW，不進待刪除）
    expect(calculateDecisionPendingDeleteBytes(rawOnly, 'keep_jpg')).toBe(0);
    expect(calculateDecisionPendingDeleteBytes(rawOnly, 'keep_both')).toBe(0);
    expect(calculateDecisionPendingDeleteBytes(rawOnly, 'discard')).toBe(25000000);
    expect(calculateDecisionPendingDeleteCount(rawOnly, 'keep_jpg')).toBe(0);
    expect(calculateDecisionPendingDeleteCount(rawOnly, 'discard')).toBe(1);
  });

  it('formatGigabytes 與 formatCompactFileSize 格式化正確', () => {
    expect(formatGigabytes(0)).toBe('0.0 GB');
    expect(formatGigabytes(-100)).toBe('0.0 GB');
    expect(formatGigabytes(BYTES_PER_GB * 1.25)).toBe('1.3 GB');
    expect(formatGigabytes(BYTES_PER_GB * 0.5)).toBe('0.5 GB');

    expect(formatCompactFileSize(500)).toBe('500 B');
    expect(formatCompactFileSize(2048)).toBe('2 KB');
    expect(formatCompactFileSize(24 * 1024 * 1024)).toBe('24.0 MB');
    expect(formatCompactFileSize(BYTES_PER_GB * 1.5)).toBe('1.50 GB');
  });
});
