import { DRIVE_FOLDER_MIME_TYPE, type DriveFileWithPath } from '../drive/types';

export const GLOBAL_FAVORITES_FOLDER_NAME = '★全部精選';
export const PENDING_DELETE_FOLDER_NAME = '待刪除';

/** 這些第一層子資料夾底下的檔案都視為已分類，不算未分類 */
export const CLASSIFIED_FOLDER_NAMES = new Set<string>([
  'JPG',
  'RAW',
  '★精選',
  '影片',
  PENDING_DELETE_FOLDER_NAME,
]);

const JPG_EXTENSIONS = new Set(['.jpg', '.jpeg']);
const RAW_EXTENSIONS = new Set(['.arw']);
const VIDEO_EXTENSIONS = new Set(['.mp4']);
const VIDEO_SIDECAR_EXTENSIONS = new Set(['.xml', '.thm']);

export interface PhotoPair {
  /** 檔名主體（保留原始大小寫，優先取 JPG 的寫法） */
  stem: string;
  jpg?: DriveFileWithPath;
  raw?: DriveFileWithPath;
}

export interface PairingResult {
  /** 依檔名排序的未分類照片組（含成對與落單） */
  photos: PhotoPair[];
  /** 成對照片組（同時有 JPG 與 RAW） */
  pairedPhotos: PhotoPair[];
  /** 落單照片組（只有 JPG 或只有 RAW） */
  orphanPhotos: PhotoPair[];
  /** 未分類影片及其同主體的 .XML／.THM 附屬檔 */
  videos: DriveFileWithPath[];
  /** 其他無法辨識的未分類檔案 */
  others: DriveFileWithPath[];
  /** 位於「待刪除/」資料夾內的檔案（已分類，供首頁統計與複查） */
  pendingDeleteFiles: DriveFileWithPath[];
}

export interface ParsedFilename {
  stem: string;
  normalizedStem: string;
  ext: string;
}

/** 將檔名拆成主體與小寫副檔名；無有效副檔名時 ext 為空字串 */
export function parseFilename(filename: string): ParsedFilename {
  const lastDot = filename.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === filename.length - 1) {
    return {
      stem: filename,
      normalizedStem: filename.toLowerCase(),
      ext: '',
    };
  }

  const stem = filename.slice(0, lastDot);
  const ext = filename.slice(lastDot).toLowerCase();
  return {
    stem,
    normalizedStem: stem.toLowerCase(),
    ext,
  };
}

/** 判斷檔案是否已在已分類子資料夾內 */
export function isInClassifiedFolder(file: Pick<DriveFileWithPath, 'pathSegments'>): boolean {
  return file.pathSegments.length > 0 && CLASSIFIED_FOLDER_NAMES.has(file.pathSegments[0]);
}

/** 判斷檔案是否為影片主檔（.MP4 或 video/*） */
function isPrimaryVideoFile(file: DriveFileWithPath, ext: string): boolean {
  if (VIDEO_EXTENSIONS.has(ext)) {
    return true;
  }
  return Boolean(file.mimeType && file.mimeType.toLowerCase().startsWith('video/'));
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
}

function getPairSortPath(pair: PhotoPair): string {
  return pair.jpg?.relativePath ?? pair.raw?.relativePath ?? pair.stem;
}

/**
 * 將一個匯入資料夾底下遞迴列出的所有檔案，分出未分類照片組、影片（含附屬檔）、其他檔案，
 * 並順帶整理「待刪除/」內的檔案清單。
 */
export function pairImportFiles(files: DriveFileWithPath[]): PairingResult {
  const pendingDeleteFiles: DriveFileWithPath[] = [];
  const unclassifiedFiles: DriveFileWithPath[] = [];

  for (const file of files) {
    if (file.mimeType === DRIVE_FOLDER_MIME_TYPE) {
      continue;
    }

    if (isInClassifiedFolder(file)) {
      if (file.pathSegments[0] === PENDING_DELETE_FOLDER_NAME) {
        pendingDeleteFiles.push(file);
      }
      continue;
    }

    unclassifiedFiles.push(file);
  }

  // 先依路徑與檔名做穩定排序，確保遇到極端同名檔時配對結果具決定性
  unclassifiedFiles.sort(
    (a, b) => compareText(a.name, b.name) || compareText(a.relativePath, b.relativePath),
  );

  const photoGroups = new Map<string, PhotoPair[]>();
  const videoStems = new Set<string>();
  const videos: DriveFileWithPath[] = [];
  const remainingCandidates: Array<{ file: DriveFileWithPath; parsed: ParsedFilename }> = [];

  for (const file of unclassifiedFiles) {
    const parsed = parseFilename(file.name);

    if (JPG_EXTENSIONS.has(parsed.ext)) {
      const list = photoGroups.get(parsed.normalizedStem) ?? [];
      const target = list.find((pair) => !pair.jpg);
      if (target) {
        target.jpg = file;
        target.stem = parsed.stem;
      } else {
        list.push({ stem: parsed.stem, jpg: file });
      }
      photoGroups.set(parsed.normalizedStem, list);
      continue;
    }

    if (RAW_EXTENSIONS.has(parsed.ext)) {
      const list = photoGroups.get(parsed.normalizedStem) ?? [];
      const target = list.find((pair) => !pair.raw);
      if (target) {
        target.raw = file;
      } else {
        list.push({ stem: parsed.stem, raw: file });
      }
      photoGroups.set(parsed.normalizedStem, list);
      continue;
    }

    if (isPrimaryVideoFile(file, parsed.ext)) {
      videoStems.add(parsed.normalizedStem);
      videos.push(file);
      continue;
    }

    remainingCandidates.push({ file, parsed });
  }

  const others: DriveFileWithPath[] = [];
  for (const { file, parsed } of remainingCandidates) {
    if (VIDEO_SIDECAR_EXTENSIONS.has(parsed.ext) && videoStems.has(parsed.normalizedStem)) {
      videos.push(file);
    } else {
      others.push(file);
    }
  }

  const photos: PhotoPair[] = [];
  for (const list of photoGroups.values()) {
    photos.push(...list);
  }

  photos.sort(
    (a, b) => compareText(a.stem, b.stem) || compareText(getPairSortPath(a), getPairSortPath(b)),
  );
  videos.sort(
    (a, b) => compareText(a.name, b.name) || compareText(a.relativePath, b.relativePath),
  );
  others.sort(
    (a, b) => compareText(a.name, b.name) || compareText(a.relativePath, b.relativePath),
  );
  pendingDeleteFiles.sort(
    (a, b) => compareText(a.name, b.name) || compareText(a.relativePath, b.relativePath),
  );

  const pairedPhotos = photos.filter((pair) => Boolean(pair.jpg && pair.raw));
  const orphanPhotos = photos.filter((pair) => !(pair.jpg && pair.raw));

  return {
    photos,
    pairedPhotos,
    orphanPhotos,
    videos,
    others,
    pendingDeleteFiles,
  };
}

/** 判斷匯入資料夾是否還有待處理項目（未分類檔案或待刪除檔案） */
export function hasPendingWork(result: PairingResult): boolean {
  return (
    result.photos.length > 0 ||
    result.videos.length > 0 ||
    result.others.length > 0 ||
    result.pendingDeleteFiles.length > 0
  );
}
