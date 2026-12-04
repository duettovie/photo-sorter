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

function getFolderKey(file: DriveFileWithPath): string {
  return file.pathSegments.join('/');
}

interface StemBucket {
  jpgs: DriveFileWithPath[];
  raws: DriveFileWithPath[];
}

/**
 * 將同一個檔名主體底下的 JPG 與 RAW 配對：
 * 1. 先在相同子資料夾內一一配對（避免分散在 100MSDCF / 101MSDCF 的同名檔互相錯配）
 * 2. 再將尚未配對的 JPG 與 RAW 跨資料夾配對
 * 3. 剩餘的個別列為落單照片
 */
function buildPairsForStem(bucket: StemBucket): PhotoPair[] {
  const jpgs = [...bucket.jpgs].sort((a, b) => compareText(a.relativePath, b.relativePath));
  const raws = [...bucket.raws].sort((a, b) => compareText(a.relativePath, b.relativePath));

  const jpgsByFolder = new Map<string, DriveFileWithPath[]>();
  const rawsByFolder = new Map<string, DriveFileWithPath[]>();
  const folderOrder: string[] = [];

  const registerFolder = (key: string) => {
    if (!jpgsByFolder.has(key) && !rawsByFolder.has(key)) {
      folderOrder.push(key);
    }
  };

  for (const jpg of jpgs) {
    const key = getFolderKey(jpg);
    registerFolder(key);
    const list = jpgsByFolder.get(key) ?? [];
    list.push(jpg);
    jpgsByFolder.set(key, list);
  }

  for (const raw of raws) {
    const key = getFolderKey(raw);
    registerFolder(key);
    const list = rawsByFolder.get(key) ?? [];
    list.push(raw);
    rawsByFolder.set(key, list);
  }

  folderOrder.sort(compareText);

  const pairs: PhotoPair[] = [];
  const leftoverJpgs: DriveFileWithPath[] = [];
  const leftoverRaws: DriveFileWithPath[] = [];

  // 第一輪：優先配對同一個子資料夾內的 JPG 與 RAW
  for (const folderKey of folderOrder) {
    const folderJpgs = jpgsByFolder.get(folderKey) ?? [];
    const folderRaws = rawsByFolder.get(folderKey) ?? [];
    const matchedCount = Math.min(folderJpgs.length, folderRaws.length);

    for (let i = 0; i < matchedCount; i += 1) {
      const jpg = folderJpgs[i];
      const raw = folderRaws[i];
      pairs.push({
        stem: parseFilename(jpg.name).stem,
        jpg,
        raw,
      });
    }

    for (let i = matchedCount; i < folderJpgs.length; i += 1) {
      leftoverJpgs.push(folderJpgs[i]);
    }
    for (let i = matchedCount; i < folderRaws.length; i += 1) {
      leftoverRaws.push(folderRaws[i]);
    }
  }

  // 第二輪：剩餘未配對者再跨資料夾配對
  const crossMatchedCount = Math.min(leftoverJpgs.length, leftoverRaws.length);
  for (let i = 0; i < crossMatchedCount; i += 1) {
    const jpg = leftoverJpgs[i];
    const raw = leftoverRaws[i];
    pairs.push({
      stem: parseFilename(jpg.name).stem,
      jpg,
      raw,
    });
  }

  // 第三輪：剩下的成為落單照片
  for (let i = crossMatchedCount; i < leftoverJpgs.length; i += 1) {
    const jpg = leftoverJpgs[i];
    pairs.push({
      stem: parseFilename(jpg.name).stem,
      jpg,
    });
  }
  for (let i = crossMatchedCount; i < leftoverRaws.length; i += 1) {
    const raw = leftoverRaws[i];
    pairs.push({
      stem: parseFilename(raw.name).stem,
      raw,
    });
  }

  return pairs;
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

  const photoBuckets = new Map<string, StemBucket>();
  const videoStems = new Set<string>();
  const videos: DriveFileWithPath[] = [];
  const remainingCandidates: Array<{ file: DriveFileWithPath; parsed: ParsedFilename }> = [];

  for (const file of unclassifiedFiles) {
    const parsed = parseFilename(file.name);

    if (JPG_EXTENSIONS.has(parsed.ext)) {
      const bucket = photoBuckets.get(parsed.normalizedStem) ?? { jpgs: [], raws: [] };
      bucket.jpgs.push(file);
      photoBuckets.set(parsed.normalizedStem, bucket);
      continue;
    }

    if (RAW_EXTENSIONS.has(parsed.ext)) {
      const bucket = photoBuckets.get(parsed.normalizedStem) ?? { jpgs: [], raws: [] };
      bucket.raws.push(file);
      photoBuckets.set(parsed.normalizedStem, bucket);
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
  for (const bucket of photoBuckets.values()) {
    photos.push(...buildPairsForStem(bucket));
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
