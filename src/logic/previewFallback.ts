import type { ArwPreviewEntry } from './arwPreview';

export type JpgBlobPreviewState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; url: string }
  | { status: 'unavailable' };

export type PreviewResolution =
  | { kind: 'refreshing_drive_thumb' }
  | { kind: 'drive_thumb'; url: string }
  | { kind: 'arw_loading' }
  | { kind: 'arw_ready'; url: string }
  | { kind: 'jpg_blob_loading' }
  | { kind: 'jpg_blob_ready'; url: string }
  | { kind: 'unavailable' };

export interface ResolvePreviewInput {
  driveThumbUrl: string | null;
  isDriveThumbFailed: boolean;
  isDriveThumbRefreshing?: boolean;
  hasRaw: boolean;
  arwEntry?: ArwPreviewEntry;
  hasJpg: boolean;
  /** 是否允許在最後備案下載完整 JPG（僅點開大圖時開啟，縮圖格請設為 false） */
  allowJpgBlobFallback: boolean;
  jpgBlobState?: JpgBlobPreviewState;
}

/**
 * 依備案順序決定照片預覽來源：
 * 1. 先用 Drive 縮圖
 * 2. 縮圖失敗（或無縮圖）且有 RAW -> 使用 ARW 內嵌預覽
 * 3. 再不行且有 JPG（且允許下載原圖時）-> 下載完整 JPG
 * 4. 都失敗 -> 無法預覽
 */
export function resolvePreviewSource(
  input: ResolvePreviewInput,
): PreviewResolution {
  if (input.isDriveThumbRefreshing) {
    return { kind: 'refreshing_drive_thumb' };
  }

  if (input.driveThumbUrl && !input.isDriveThumbFailed) {
    return { kind: 'drive_thumb', url: input.driveThumbUrl };
  }

  if (input.hasRaw) {
    if (input.arwEntry?.status === 'ready') {
      return { kind: 'arw_ready', url: input.arwEntry.url };
    }
    if (input.arwEntry?.status !== 'unavailable') {
      return { kind: 'arw_loading' };
    }
  }

  if (input.allowJpgBlobFallback && input.hasJpg) {
    if (input.jpgBlobState?.status === 'ready') {
      return { kind: 'jpg_blob_ready', url: input.jpgBlobState.url };
    }
    if (input.jpgBlobState?.status !== 'unavailable') {
      return { kind: 'jpg_blob_loading' };
    }
  }

  return { kind: 'unavailable' };
}
