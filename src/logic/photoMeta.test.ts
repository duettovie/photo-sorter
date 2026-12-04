import { describe, expect, it } from 'vitest';
import {
  extractShootingInfo,
  formatAperture,
  formatCaptureTime,
  formatFocalLength,
  formatIso,
  formatShutterSpeed,
  toLargeThumbnailUrl,
} from './photoMeta';

describe('formatShutterSpeed', () => {
  it('將常見高速與中速快門格式化為 1/N 形式', () => {
    expect(formatShutterSpeed(0.004)).toBe('1/250');
    expect(formatShutterSpeed(0.001)).toBe('1/1000');
    expect(formatShutterSpeed(0.00025)).toBe('1/4000');
    expect(formatShutterSpeed(0.008)).toBe('1/125');
    expect(formatShutterSpeed(1 / 60)).toBe('1/60');
    expect(formatShutterSpeed(0.0166667)).toBe('1/60');
    expect(formatShutterSpeed(1 / 30)).toBe('1/30');
    expect(formatShutterSpeed(0.25)).toBe('1/4');
    expect(formatShutterSpeed(1 / 3)).toBe('1/3');
    expect(formatShutterSpeed(0.5)).toBe('1/2');
  });

  it('將非整數分之一的慢速快門與大於等於 1 秒的快門顯示為秒數', () => {
    expect(formatShutterSpeed(0.4)).toBe('0.4s');
    expect(formatShutterSpeed(0.6)).toBe('0.6s');
    expect(formatShutterSpeed(0.8)).toBe('0.8s');
    expect(formatShutterSpeed(1)).toBe('1s');
    expect(formatShutterSpeed(1.6)).toBe('1.6s');
    expect(formatShutterSpeed(2.5)).toBe('2.5s');
    expect(formatShutterSpeed(30)).toBe('30s');
  });

  it('缺值或無效數值回傳破折號', () => {
    expect(formatShutterSpeed(undefined)).toBe('—');
    expect(formatShutterSpeed(0)).toBe('—');
    expect(formatShutterSpeed(-0.1)).toBe('—');
    expect(formatShutterSpeed(Number.NaN)).toBe('—');
  });
});

describe('toLargeThumbnailUrl', () => {
  it('會把結尾的尺寸參數改寫為 =s2048', () => {
    expect(
      toLargeThumbnailUrl('https://lh3.googleusercontent.com/drive-storage/abc=s220'),
    ).toBe('https://lh3.googleusercontent.com/drive-storage/abc=s2048');

    expect(
      toLargeThumbnailUrl('https://lh3.googleusercontent.com/drive-storage/abc=w400-h300'),
    ).toBe('https://lh3.googleusercontent.com/drive-storage/abc=s2048');
  });

  it('沒有尺寸參數時自動加上 =s2048，空值則回傳 null', () => {
    expect(
      toLargeThumbnailUrl('https://lh3.googleusercontent.com/drive-storage/abc'),
    ).toBe('https://lh3.googleusercontent.com/drive-storage/abc=s2048');
    expect(toLargeThumbnailUrl(undefined)).toBeNull();
    expect(toLargeThumbnailUrl('   ')).toBeNull();
  });
});

describe('其他拍攝資訊格式化與整合', () => {
  it('能正確格式化光圈、ISO、焦距與拍攝時間', () => {
    expect(formatAperture(2.8)).toBe('f/2.8');
    expect(formatAperture(4)).toBe('f/4');
    expect(formatIso(800)).toBe('ISO 800');
    expect(formatFocalLength(24)).toBe('24mm');
    expect(formatFocalLength(72.5)).toBe('72.5mm');
    expect(formatCaptureTime('2026:12:03 14:30:15')).toBe('2026-12-03 14:30:15');
  });

  it('extractShootingInfo 優先讀取 JPG 並在缺欄時回退 RAW', () => {
    const info = extractShootingInfo(
      {
        imageMediaMetadata: {
          exposureTime: 0.004,
          aperture: 2.8,
          isoSpeed: 200,
          focalLength: 24,
          time: '2026:12:03 10:15:00',
          width: 5472,
          height: 3648,
        },
      },
      {
        imageMediaMetadata: {
          cameraMake: 'SONY',
          cameraModel: 'DSC-RX100M7',
        },
      },
    );

    expect(info).toEqual({
      shutterSpeed: '1/250',
      aperture: 'f/2.8',
      iso: 'ISO 200',
      focalLength: '24mm',
      captureTime: '2026-12-03 10:15:00',
      dimensions: '5472 × 3648',
      camera: 'SONY DSC-RX100M7',
    });
  });
});
