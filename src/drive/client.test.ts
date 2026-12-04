import { describe, expect, it, vi } from 'vitest';
import {
  DRIVE_FILE_FIELDS,
  DRIVE_FOLDER_MIME_TYPE,
  DRIVE_SHORTCUT_MIME_TYPE,
  DriveApiError,
  DriveClient,
  escapeDriveQueryValue,
} from './index';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('DriveClient', () => {
  it('escapeDriveQueryValue 會跳脫單引號與反斜線', () => {
    expect(escapeDriveQueryValue("O'Reilly\\2026")).toBe("O\\'Reilly\\\\2026");
  });

  it('listFolderChildren 會處理分頁並帶上完整的 fields 與 Bearer token', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          files: [{ id: 'f1', name: 'DSC00001.JPG', mimeType: 'image/jpeg' }],
          nextPageToken: 'page-2',
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          files: [{ id: 'f2', name: 'DSC00001.ARW', mimeType: 'image/x-sony-arw' }],
        }),
      );

    const client = new DriveClient({
      getAccessToken: () => 'test-token-123',
      fetchFn: fetchMock,
    });

    const files = await client.listFolderChildren('folder-1');

    expect(files).toHaveLength(2);
    expect(files.map((f) => f.id)).toEqual(['f1', 'f2']);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [firstUrlStr, firstInit] = fetchMock.mock.calls[0];
    const firstUrl = new URL(String(firstUrlStr));
    expect(firstUrl.origin + firstUrl.pathname).toBe(
      'https://www.googleapis.com/drive/v3/files',
    );
    expect(firstUrl.searchParams.get('q')).toBe("'folder-1' in parents and trashed = false");
    expect(firstUrl.searchParams.get('fields')).toBe(
      `nextPageToken,files(${DRIVE_FILE_FIELDS})`,
    );
    expect(firstUrl.searchParams.get('pageToken')).toBeNull();
    expect(new Headers(firstInit?.headers).get('Authorization')).toBe(
      'Bearer test-token-123',
    );

    const [secondUrlStr] = fetchMock.mock.calls[1];
    const secondUrl = new URL(String(secondUrlStr));
    expect(secondUrl.searchParams.get('pageToken')).toBe('page-2');
  });

  it('listFilesRecursive 會遞迴掃描子資料夾並附上相對路徑', async () => {
    const responses: Record<string, unknown> = {
      root: {
        files: [
          { id: 'dcim', name: 'DCIM', mimeType: DRIVE_FOLDER_MIME_TYPE },
          { id: 'note', name: 'README.txt', mimeType: 'text/plain' },
        ],
      },
      dcim: {
        files: [
          { id: 'd100', name: '100MSDCF', mimeType: DRIVE_FOLDER_MIME_TYPE },
          { id: 'd101', name: '101MSDCF', mimeType: DRIVE_FOLDER_MIME_TYPE },
        ],
      },
      d100: {
        files: [{ id: 'p1', name: 'DSC00001.JPG', mimeType: 'image/jpeg' }],
      },
      d101: {
        files: [{ id: 'p2', name: 'DSC00001.ARW', mimeType: 'image/x-sony-arw' }],
      },
    };

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      const q = url.searchParams.get('q') ?? '';
      const match = q.match(/'([^']+)' in parents/);
      const folderId = match?.[1] ?? '';
      return jsonResponse(responses[folderId] ?? { files: [] });
    });

    const client = new DriveClient({
      getAccessToken: () => 'token',
      fetchFn: fetchMock,
    });

    const files = await client.listFilesRecursive('root');
    const byId = new Map(files.map((f) => [f.id, f]));

    expect(files).toHaveLength(3);
    expect(byId.get('note')?.pathSegments).toEqual([]);
    expect(byId.get('note')?.relativePath).toBe('README.txt');
    expect(byId.get('p1')?.pathSegments).toEqual(['DCIM', '100MSDCF']);
    expect(byId.get('p1')?.relativePath).toBe('DCIM/100MSDCF/DSC00001.JPG');
    expect(byId.get('p2')?.pathSegments).toEqual(['DCIM', '101MSDCF']);
    expect(byId.get('p2')?.relativePath).toBe('DCIM/101MSDCF/DSC00001.ARW');
  });

  it('findOrCreateSubfolder 找到既有資料夾時不會重新建立', async () => {
    const existing = {
      id: 'sub-jpg',
      name: 'JPG',
      mimeType: DRIVE_FOLDER_MIME_TYPE,
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ files: [existing] }));

    const client = new DriveClient({
      getAccessToken: () => 'token',
      fetchFn: fetchMock,
    });

    const result = await client.findOrCreateSubfolder('import-1', 'JPG');
    expect(result).toEqual(existing);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.method).toBe('GET');
  });

  it('findOrCreateSubfolder 找不到時會建立新的資料夾', async () => {
    const created = {
      id: 'sub-new',
      name: '★精選',
      mimeType: DRIVE_FOLDER_MIME_TYPE,
      parents: ['import-1'],
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ files: [] }))
      .mockResolvedValueOnce(jsonResponse(created));

    const client = new DriveClient({
      getAccessToken: () => 'token',
      fetchFn: fetchMock,
    });

    const result = await client.findOrCreateSubfolder('import-1', '★精選');
    expect(result).toEqual(created);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [postUrl, postInit] = fetchMock.mock.calls[1];
    expect(new URL(String(postUrl)).pathname).toBe('/drive/v3/files');
    expect(postInit?.method).toBe('POST');
    expect(new Headers(postInit?.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(postInit?.body))).toEqual({
      name: '★精選',
      mimeType: DRIVE_FOLDER_MIME_TYPE,
      parents: ['import-1'],
    });
  });

  it('moveFile 會使用 PATCH addParents 與 removeParents', async () => {
    const moved = {
      id: 'file-1',
      name: 'DSC00001.JPG',
      mimeType: 'image/jpeg',
      parents: ['jpg-folder'],
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(moved));

    const client = new DriveClient({
      getAccessToken: () => 'token',
      fetchFn: fetchMock,
    });

    const result = await client.moveFile('file-1', 'jpg-folder', ['src-1', 'src-2']);
    expect(result).toEqual(moved);

    const [urlStr, init] = fetchMock.mock.calls[0];
    const url = new URL(String(urlStr));
    expect(url.pathname).toBe('/drive/v3/files/file-1');
    expect(url.searchParams.get('addParents')).toBe('jpg-folder');
    expect(url.searchParams.get('removeParents')).toBe('src-1,src-2');
    expect(url.searchParams.get('fields')).toBe(DRIVE_FILE_FIELDS);
    expect(init?.method).toBe('PATCH');
  });

  it('createShortcut 會建立 shortcut 類型的檔案', async () => {
    const shortcut = {
      id: 'sc-1',
      name: 'DSC00001.JPG',
      mimeType: DRIVE_SHORTCUT_MIME_TYPE,
      parents: ['star-folder'],
      shortcutDetails: { targetId: 'file-1' },
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(shortcut));

    const client = new DriveClient({
      getAccessToken: () => 'token',
      fetchFn: fetchMock,
    });

    const result = await client.createShortcut('file-1', 'star-folder', 'DSC00001.JPG');
    expect(result).toEqual(shortcut);

    const [urlStr, init] = fetchMock.mock.calls[0];
    expect(new URL(String(urlStr)).pathname).toBe('/drive/v3/files');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      name: 'DSC00001.JPG',
      mimeType: DRIVE_SHORTCUT_MIME_TYPE,
      parents: ['star-folder'],
      shortcutDetails: { targetId: 'file-1' },
    });
  });

  it('trashFile 會使用 PATCH trashed: true，絕不呼叫 DELETE', async () => {
    const trashed = {
      id: 'file-1',
      name: 'DSC00001.ARW',
      mimeType: 'image/x-sony-arw',
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(trashed));

    const client = new DriveClient({
      getAccessToken: () => 'token',
      fetchFn: fetchMock,
    });

    const result = await client.trashFile('file-1');
    expect(result).toEqual(trashed);

    const [urlStr, init] = fetchMock.mock.calls[0];
    expect(new URL(String(urlStr)).pathname).toBe('/drive/v3/files/file-1');
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(String(init?.body))).toEqual({ trashed: true });
  });

  it('downloadFileRange 會帶上 Range header 與 alt=media 並回傳位元組陣列', async () => {
    const sampleBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe1]);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(sampleBytes, { status: 206 }),
    );

    const client = new DriveClient({
      getAccessToken: () => 'token',
      fetchFn: fetchMock,
    });

    const bytes = await client.downloadFileRange('file-1', 0, 131071);
    expect(Array.from(bytes)).toEqual([0xff, 0xd8, 0xff, 0xe1]);

    const [urlStr, init] = fetchMock.mock.calls[0];
    const url = new URL(String(urlStr));
    expect(url.pathname).toBe('/drive/v3/files/file-1');
    expect(url.searchParams.get('alt')).toBe('media');
    expect(new Headers(init?.headers).get('Range')).toBe('bytes=0-131071');
  });

  it('收到 401 時會觸發 onUnauthorized 並拋出 DriveApiError', async () => {
    const onUnauthorized = vi.fn();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('Invalid Credentials', { status: 401 }));

    const client = new DriveClient({
      getAccessToken: () => 'expired-token',
      fetchFn: fetchMock,
      onUnauthorized,
    });

    await expect(client.listFolderChildren('root')).rejects.toSatisfy(
      (err: unknown) => err instanceof DriveApiError && err.isUnauthorized,
    );
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('getFileMetadata 會請求完整 fields 並回傳最新檔案資訊', async () => {
    const freshFile = {
      id: 'file-jpg-1',
      name: 'DSC00001.JPG',
      mimeType: 'image/jpeg',
      thumbnailLink: 'https://lh3.googleusercontent.com/fresh=s220',
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(freshFile));

    const client = new DriveClient({
      getAccessToken: () => 'token',
      fetchFn: fetchMock,
    });

    const result = await client.getFileMetadata('file-jpg-1');
    expect(result).toEqual(freshFile);

    const [urlStr, init] = fetchMock.mock.calls[0];
    const url = new URL(String(urlStr));
    expect(url.pathname).toBe('/drive/v3/files/file-jpg-1');
    expect(url.searchParams.get('fields')).toBe(DRIVE_FILE_FIELDS);
    expect(init?.method).toBe('GET');
  });

  it('downloadFileBlob 會以 alt=media 下載並回傳 Blob', async () => {
    const payload = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(payload, {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      }),
    );

    const client = new DriveClient({
      getAccessToken: () => 'token',
      fetchFn: fetchMock,
    });

    const blob = await client.downloadFileBlob('file-jpg-1');
    expect(blob.size).toBe(4);
    expect(Array.from(new Uint8Array(await blob.arrayBuffer()))).toEqual([
      0xff, 0xd8, 0xff, 0xd9,
    ]);

    const [urlStr, init] = fetchMock.mock.calls[0];
    const url = new URL(String(urlStr));
    expect(url.pathname).toBe('/drive/v3/files/file-jpg-1');
    expect(url.searchParams.get('alt')).toBe('media');
    expect(init?.method).toBe('GET');
  });

  it('listFolderTree 會回傳所有子資料夾節點與檔案，並支援略過指定頂層資料夾', async () => {
    const responses: Record<string, unknown> = {
      'import-1': {
        files: [
          { id: 'dcim', name: 'DCIM', mimeType: DRIVE_FOLDER_MIME_TYPE },
          { id: 'jpg-dir', name: 'JPG', mimeType: DRIVE_FOLDER_MIME_TYPE },
          { id: 'other', name: 'SONYCARD.IND', mimeType: 'application/octet-stream' },
        ],
      },
      dcim: {
        files: [{ id: 'd100', name: '100MSDCF', mimeType: DRIVE_FOLDER_MIME_TYPE }],
      },
      d100: {
        files: [],
      },
      'jpg-dir': {
        files: [{ id: 'j1', name: 'DSC00001.JPG', mimeType: 'image/jpeg' }],
      },
    };

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      const q = url.searchParams.get('q') ?? '';
      const match = q.match(/'([^']+)' in parents/);
      const folderId = match?.[1] ?? '';
      return jsonResponse(responses[folderId] ?? { files: [] });
    });

    const client = new DriveClient({
      getAccessToken: () => 'token',
      fetchFn: fetchMock,
    });

    const tree = await client.listFolderTree('import-1', {
      excludeTopLevelNames: new Set(['JPG', 'RAW', '★精選', '影片', '待刪除']),
    });

    expect(tree.rootFolderId).toBe('import-1');
    expect(tree.folders).toEqual([
      { id: 'dcim', name: 'DCIM', parentId: 'import-1', pathSegments: ['DCIM'] },
      {
        id: 'd100',
        name: '100MSDCF',
        parentId: 'dcim',
        pathSegments: ['DCIM', '100MSDCF'],
      },
    ]);
    expect(tree.files.map((f) => f.id)).toEqual(['other']);
    // 應略過 JPG/ 不再遞迴查詢 jpg-dir
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
