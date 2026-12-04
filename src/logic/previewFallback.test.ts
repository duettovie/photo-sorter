import { describe, expect, it } from 'vitest';
import { resolvePreviewSource } from './previewFallback';

describe('resolvePreviewSource', () => {
  it('1. 優先使用尚未失敗的 Drive 縮圖', () => {
    expect(
      resolvePreviewSource({
        driveThumbUrl: 'https://lh3.googleusercontent.com/abc=s600',
        isDriveThumbFailed: false,
        hasRaw: true,
        hasJpg: true,
        allowJpgBlobFallback: true,
      }),
    ).toEqual({
      kind: 'drive_thumb',
      url: 'https://lh3.googleusercontent.com/abc=s600',
    });
  });

  it('正在重整 Drive 縮圖 metadata 時回傳 refreshing_drive_thumb', () => {
    expect(
      resolvePreviewSource({
        driveThumbUrl: 'https://lh3.googleusercontent.com/abc=s600',
        isDriveThumbFailed: false,
        isDriveThumbRefreshing: true,
        hasRaw: true,
        hasJpg: true,
        allowJpgBlobFallback: false,
      }),
    ).toEqual({ kind: 'refreshing_drive_thumb' });
  });

  it('2. JPG+RAW 在 Drive 縮圖失敗時會退回 ARW 內嵌預覽（不限 raw_only）', () => {
    expect(
      resolvePreviewSource({
        driveThumbUrl: 'https://lh3.googleusercontent.com/abc=s600',
        isDriveThumbFailed: true,
        hasRaw: true,
        hasJpg: true,
        allowJpgBlobFallback: false,
      }),
    ).toEqual({ kind: 'arw_loading' });

    expect(
      resolvePreviewSource({
        driveThumbUrl: null,
        isDriveThumbFailed: false,
        hasRaw: true,
        arwEntry: { status: 'ready', url: 'blob:arw-preview' },
        hasJpg: true,
        allowJpgBlobFallback: false,
      }),
    ).toEqual({ kind: 'arw_ready', url: 'blob:arw-preview' });
  });

  it('3. 縮圖格（allowJpgBlobFallback=false）在 ARW 失敗時不下載完整 JPG，直接 unavailable', () => {
    expect(
      resolvePreviewSource({
        driveThumbUrl: null,
        isDriveThumbFailed: true,
        hasRaw: true,
        arwEntry: { status: 'unavailable' },
        hasJpg: true,
        allowJpgBlobFallback: false,
      }),
    ).toEqual({ kind: 'unavailable' });
  });

  it('3. 大圖視窗（allowJpgBlobFallback=true）在縮圖與 ARW 都失敗且有 JPG 時，退回下載完整 JPG', () => {
    expect(
      resolvePreviewSource({
        driveThumbUrl: null,
        isDriveThumbFailed: true,
        hasRaw: true,
        arwEntry: { status: 'unavailable' },
        hasJpg: true,
        allowJpgBlobFallback: true,
        jpgBlobState: { status: 'idle' },
      }),
    ).toEqual({ kind: 'jpg_blob_loading' });

    expect(
      resolvePreviewSource({
        driveThumbUrl: null,
        isDriveThumbFailed: true,
        hasRaw: false,
        hasJpg: true,
        allowJpgBlobFallback: true,
        jpgBlobState: { status: 'ready', url: 'blob:full-jpg' },
      }),
    ).toEqual({ kind: 'jpg_blob_ready', url: 'blob:full-jpg' });
  });

  it('4. 所有備案都失敗時回傳 unavailable', () => {
    expect(
      resolvePreviewSource({
        driveThumbUrl: null,
        isDriveThumbFailed: true,
        hasRaw: true,
        arwEntry: { status: 'unavailable' },
        hasJpg: true,
        allowJpgBlobFallback: true,
        jpgBlobState: { status: 'unavailable' },
      }),
    ).toEqual({ kind: 'unavailable' });

    expect(
      resolvePreviewSource({
        driveThumbUrl: null,
        isDriveThumbFailed: false,
        hasRaw: false,
        hasJpg: false,
        allowJpgBlobFallback: true,
      }),
    ).toEqual({ kind: 'unavailable' });
  });
});
