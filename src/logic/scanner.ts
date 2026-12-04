import type { DriveClient, DriveFile } from '../drive';
import {
  GLOBAL_FAVORITES_FOLDER_NAME,
  hasPendingWork,
  pairImportFiles,
  type PairingResult,
} from './pairing';

export interface ImportFolderSummary {
  folder: DriveFile;
  pairing: PairingResult;
  /** 未分類的照片組數（成對＋落單） */
  unclassifiedPhotoCount: number;
  /** 未分類照片組中，只有 JPG 或只有 RAW 的落單組數 */
  orphanPhotoCount: number;
  /** 未分類影片數（含附屬檔） */
  videoCount: number;
  /** 其他未分類檔案數 */
  otherFileCount: number;
  /** 待刪除/ 內的檔案數 */
  pendingDeleteCount: number;
  /** 是否仍有待處理項目（沒有任何待處理項目時，首頁預設可隱藏） */
  needsAttention: boolean;
}

export interface ScanProgress {
  completed: number;
  total: number;
  currentFolderName?: string;
}

/**
 * 掃描根資料夾底下的所有匯入資料夾（排除「★全部精選」），
 * 並計算每個資料夾的未分類與待刪除統計。
 */
export async function scanImportFolders(
  driveClient: Pick<DriveClient, 'listSubfolders' | 'listFilesRecursive'>,
  rootFolderId: string,
  onProgress?: (progress: ScanProgress) => void,
): Promise<ImportFolderSummary[]> {
  const subfolders = await driveClient.listSubfolders(rootFolderId);
  const importFolders = subfolders.filter(
    (folder) => folder.name !== GLOBAL_FAVORITES_FOLDER_NAME,
  );

  const total = importFolders.length;
  onProgress?.({ completed: 0, total });

  const summaries: ImportFolderSummary[] = [];

  for (let i = 0; i < importFolders.length; i += 1) {
    const folder = importFolders[i];
    onProgress?.({
      completed: i,
      total,
      currentFolderName: folder.name,
    });

    const files = await driveClient.listFilesRecursive(folder.id);
    const pairing = pairImportFiles(files);

    summaries.push({
      folder,
      pairing,
      unclassifiedPhotoCount: pairing.photos.length,
      orphanPhotoCount: pairing.orphanPhotos.length,
      videoCount: pairing.videos.length,
      otherFileCount: pairing.others.length,
      pendingDeleteCount: pairing.pendingDeleteFiles.length,
      needsAttention: hasPendingWork(pairing),
    });

    onProgress?.({
      completed: i + 1,
      total,
      currentFolderName: folder.name,
    });
  }

  return summaries;
}
