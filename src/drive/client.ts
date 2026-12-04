import {
  DRIVE_FILE_FIELDS,
  DRIVE_FOLDER_MIME_TYPE,
  DRIVE_SHORTCUT_MIME_TYPE,
  DriveApiError,
  type DriveFile,
  type DriveFileWithPath,
  type DriveFolderNode,
  type DriveFolderTree,
} from './types';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3/files';
const DEFAULT_PAGE_SIZE = 1000;
const DEFAULT_RECURSIVE_CONCURRENCY = 4;

export interface DriveClientOptions {
  /** 取得目前的 OAuth access token */
  getAccessToken: () => string | Promise<string>;
  /** 可注入自訂 fetch，預設使用全域 fetch */
  fetchFn?: typeof fetch;
  /** 收到 HTTP 401 時的回呼，供 UI 提示重新登入 */
  onUnauthorized?: () => void;
}

interface DriveListResponse {
  files?: DriveFile[];
  nextPageToken?: string;
}

/** 跳脫 Google Drive API 查詢字串中的反斜線與單引號 */
export function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let index = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));

  async function next(): Promise<void> {
    while (index < items.length) {
      const current = items[index];
      index += 1;
      await worker(current);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => next()));
}

/**
 * Google Drive REST API v3 客戶端。
 * 注意：依專案規則，不實作任何永久刪除（files.delete / emptyTrash），一律以 trashed: true 丟進垃圾桶。
 */
export class DriveClient {
  private readonly getAccessToken: () => string | Promise<string>;
  private readonly fetchFn: typeof fetch;
  private readonly onUnauthorized?: () => void;

  constructor(options: DriveClientOptions) {
    this.getAccessToken = options.getAccessToken;
    this.fetchFn = options.fetchFn ?? ((...args) => globalThis.fetch(...args));
    this.onUnauthorized = options.onUnauthorized;
  }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.getAccessToken();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);

    const response = await this.fetchFn(url, {
      ...init,
      headers,
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      if (response.status === 401) {
        this.onUnauthorized?.();
      }
      throw new DriveApiError(
        response.status,
        `Google Drive API 請求失敗（HTTP ${response.status}）`,
        body,
      );
    }

    return response;
  }

  private async listByQuery(query: string): Promise<DriveFile[]> {
    const results: DriveFile[] = [];
    let pageToken: string | undefined;

    do {
      const params = new URLSearchParams({
        q: query,
        fields: `nextPageToken,files(${DRIVE_FILE_FIELDS})`,
        pageSize: String(DEFAULT_PAGE_SIZE),
        orderBy: 'name',
      });
      if (pageToken) {
        params.set('pageToken', pageToken);
      }

      const response = await this.request(`${DRIVE_API_BASE}?${params.toString()}`, {
        method: 'GET',
      });
      const data = (await response.json()) as DriveListResponse;
      if (data.files) {
        results.push(...data.files);
      }
      pageToken = data.nextPageToken;
    } while (pageToken);

    return results;
  }

  /** 列出資料夾的直接子項目（含自動分頁） */
  async listFolderChildren(folderId: string): Promise<DriveFile[]> {
    const escapedId = escapeDriveQueryValue(folderId);
    return this.listByQuery(`'${escapedId}' in parents and trashed = false`);
  }

  /** 僅列出資料夾的直接子資料夾（含自動分頁） */
  async listSubfolders(folderId: string): Promise<DriveFile[]> {
    const escapedId = escapeDriveQueryValue(folderId);
    return this.listByQuery(
      `'${escapedId}' in parents and mimeType = '${DRIVE_FOLDER_MIME_TYPE}' and trashed = false`,
    );
  }

  /** 遞迴列出一個資料夾底下所有檔案（含相對路徑資訊） */
  async listFilesRecursive(
    folderId: string,
    options: { concurrency?: number } = {},
  ): Promise<DriveFileWithPath[]> {
    const concurrency = options.concurrency ?? DEFAULT_RECURSIVE_CONCURRENCY;
    const files: DriveFileWithPath[] = [];
    let currentLevel: Array<{ id: string; pathSegments: string[] }> = [
      { id: folderId, pathSegments: [] },
    ];

    while (currentLevel.length > 0) {
      const nextLevel: Array<{ id: string; pathSegments: string[] }> = [];

      await runWithConcurrency(currentLevel, concurrency, async (folder) => {
        const children = await this.listFolderChildren(folder.id);
        for (const child of children) {
          if (child.mimeType === DRIVE_FOLDER_MIME_TYPE) {
            nextLevel.push({
              id: child.id,
              pathSegments: [...folder.pathSegments, child.name],
            });
          } else {
            const relativePath =
              folder.pathSegments.length > 0
                ? `${folder.pathSegments.join('/')}/${child.name}`
                : child.name;
            files.push({
              ...child,
              parents: child.parents && child.parents.length > 0 ? child.parents : [folder.id],
              pathSegments: [...folder.pathSegments],
              relativePath,
            });
          }
        }
      });

      currentLevel = nextLevel;
    }

    return files;
  }

  /**
   * 遞迴列出一個資料夾底下的所有子資料夾節點與檔案（供空資料夾偵測使用）。
   * 可透過 excludeTopLevelNames 略過不需要深入掃描的頂層分類資料夾（如 JPG、RAW 等）。
   */
  async listFolderTree(
    folderId: string,
    options: {
      concurrency?: number;
      excludeTopLevelNames?: ReadonlySet<string>;
    } = {},
  ): Promise<DriveFolderTree> {
    const concurrency = options.concurrency ?? DEFAULT_RECURSIVE_CONCURRENCY;
    const excludeTopLevelNames = options.excludeTopLevelNames;
    const folders: DriveFolderNode[] = [];
    const files: DriveFileWithPath[] = [];

    let currentLevel: Array<{ id: string; pathSegments: string[] }> = [
      { id: folderId, pathSegments: [] },
    ];

    while (currentLevel.length > 0) {
      const nextLevel: Array<{ id: string; pathSegments: string[] }> = [];

      await runWithConcurrency(currentLevel, concurrency, async (folder) => {
        const children = await this.listFolderChildren(folder.id);
        for (const child of children) {
          if (child.mimeType === DRIVE_FOLDER_MIME_TYPE) {
            if (
              folder.pathSegments.length === 0 &&
              excludeTopLevelNames?.has(child.name)
            ) {
              continue;
            }
            const childPathSegments = [...folder.pathSegments, child.name];
            folders.push({
              id: child.id,
              name: child.name,
              parentId: folder.id,
              pathSegments: childPathSegments,
            });
            nextLevel.push({
              id: child.id,
              pathSegments: childPathSegments,
            });
          } else {
            const relativePath =
              folder.pathSegments.length > 0
                ? `${folder.pathSegments.join('/')}/${child.name}`
                : child.name;
            files.push({
              ...child,
              parents: child.parents && child.parents.length > 0 ? child.parents : [folder.id],
              pathSegments: [...folder.pathSegments],
              relativePath,
            });
          }
        }
      });

      currentLevel = nextLevel;
    }

    return {
      rootFolderId: folderId,
      folders,
      files,
    };
  }

  /** 在指定父資料夾下尋找同名子資料夾，找不到就建立 */
  async findOrCreateSubfolder(parentId: string, name: string): Promise<DriveFile> {
    const escapedParentId = escapeDriveQueryValue(parentId);
    const escapedName = escapeDriveQueryValue(name);
    const params = new URLSearchParams({
      q: `'${escapedParentId}' in parents and name = '${escapedName}' and mimeType = '${DRIVE_FOLDER_MIME_TYPE}' and trashed = false`,
      fields: `files(${DRIVE_FILE_FIELDS})`,
      pageSize: '1',
    });

    const listResponse = await this.request(`${DRIVE_API_BASE}?${params.toString()}`, {
      method: 'GET',
    });
    const listData = (await listResponse.json()) as DriveListResponse;
    if (listData.files && listData.files.length > 0) {
      return listData.files[0];
    }

    const createParams = new URLSearchParams({
      fields: DRIVE_FILE_FIELDS,
    });
    const createResponse = await this.request(
      `${DRIVE_API_BASE}?${createParams.toString()}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name,
          mimeType: DRIVE_FOLDER_MIME_TYPE,
          parents: [parentId],
        }),
      },
    );

    return (await createResponse.json()) as DriveFile;
  }

  /** 以 addParents / removeParents 搬移檔案，維持原本的檔案 ID */
  async moveFile(
    fileId: string,
    toParentId: string,
    fromParentIds: string | string[],
  ): Promise<DriveFile> {
    const removeParents = Array.isArray(fromParentIds)
      ? fromParentIds.join(',')
      : fromParentIds;

    const params = new URLSearchParams({
      addParents: toParentId,
      fields: DRIVE_FILE_FIELDS,
    });
    if (removeParents) {
      params.set('removeParents', removeParents);
    }

    const response = await this.request(
      `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?${params.toString()}`,
      {
        method: 'PATCH',
      },
    );

    return (await response.json()) as DriveFile;
  }

  /** 在指定資料夾建立指向目標檔案的 Drive 捷徑 */
  async createShortcut(
    targetFileId: string,
    parentFolderId: string,
    name: string,
  ): Promise<DriveFile> {
    const params = new URLSearchParams({
      fields: DRIVE_FILE_FIELDS,
    });

    const response = await this.request(`${DRIVE_API_BASE}?${params.toString()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name,
        mimeType: DRIVE_SHORTCUT_MIME_TYPE,
        parents: [parentFolderId],
        shortcutDetails: {
          targetId: targetFileId,
        },
      }),
    });

    return (await response.json()) as DriveFile;
  }

  /** 將檔案丟進 Google Drive 垃圾桶（trashed: true，絕不永久刪除） */
  async trashFile(fileId: string): Promise<DriveFile> {
    const params = new URLSearchParams({
      fields: DRIVE_FILE_FIELDS,
    });

    const response = await this.request(
      `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?${params.toString()}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ trashed: true }),
      },
    );

    return (await response.json()) as DriveFile;
  }

  /** 取得單一檔案最新 metadata（例如 thumbnailLink 過期時重取） */
  async getFileMetadata(fileId: string): Promise<DriveFile> {
    const params = new URLSearchParams({
      fields: DRIVE_FILE_FIELDS,
    });

    const response = await this.request(
      `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?${params.toString()}`,
      {
        method: 'GET',
      },
    );

    return (await response.json()) as DriveFile;
  }

  /** 使用 alt=media 下載完整檔案為 Blob（例如按 F 檢視原始 JPG） */
  async downloadFileBlob(fileId: string, signal?: AbortSignal): Promise<Blob> {
    const params = new URLSearchParams({
      alt: 'media',
    });

    const response = await this.request(
      `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?${params.toString()}`,
      {
        method: 'GET',
        signal,
      },
    );

    return response.blob();
  }

  /** 使用 HTTP Range 下載檔案指定位元組區段（包含 start 與 end） */
  async downloadFileRange(
    fileId: string,
    start: number,
    end: number,
  ): Promise<Uint8Array> {
    if (start < 0 || end < start) {
      throw new RangeError(`無效的下載區段：bytes=${start}-${end}`);
    }

    const params = new URLSearchParams({
      alt: 'media',
    });

    const response = await this.request(
      `${DRIVE_API_BASE}/${encodeURIComponent(fileId)}?${params.toString()}`,
      {
        method: 'GET',
        headers: {
          Range: `bytes=${start}-${end}`,
        },
      },
    );

    const buffer = await response.arrayBuffer();
    return new Uint8Array(buffer);
  }
}
