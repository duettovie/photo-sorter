export const DRIVE_FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
export const DRIVE_SHORTCUT_MIME_TYPE = 'application/vnd.google-apps.shortcut';

export const DRIVE_FILE_FIELDS =
  'id,name,mimeType,size,parents,thumbnailLink,imageMediaMetadata,shortcutDetails';

export interface DriveImageMediaMetadata {
  width?: number;
  height?: number;
  rotation?: number;
  time?: string;
  cameraMake?: string;
  cameraModel?: string;
  exposureTime?: number;
  aperture?: number;
  exposureBias?: number;
  flashUsed?: boolean;
  focalLength?: number;
  isoSpeed?: number;
  meteringMode?: string;
  exposureMode?: string;
  whiteBalance?: string;
  lens?: string;
}

export interface DriveShortcutDetails {
  targetId: string;
  targetMimeType?: string;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  parents?: string[];
  thumbnailLink?: string;
  imageMediaMetadata?: DriveImageMediaMetadata;
  shortcutDetails?: DriveShortcutDetails;
}

export interface DriveFileWithPath extends DriveFile {
  /** 從匯入資料夾根目錄算起的父資料夾名稱陣列，例如 ['DCIM', '100MSDCF'] */
  pathSegments: string[];
  /** 相對路徑，例如 'DCIM/100MSDCF/DSC00001.JPG' */
  relativePath: string;
}

export interface DriveFolderNode {
  id: string;
  name: string;
  parentId: string;
  /** 從掃描根目錄算起的完整資料夾路徑段（包含自身名稱），例如 ['DCIM', '100MSDCF'] */
  pathSegments: string[];
}

export interface DriveFolderTree {
  rootFolderId: string;
  folders: DriveFolderNode[];
  files: DriveFileWithPath[];
}

export class DriveApiError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(status: number, message: string, body = '') {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
    this.body = body;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }
}
