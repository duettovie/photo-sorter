import { describe, expect, it } from 'vitest';
import type { DriveFileWithPath } from '../drive/types';
import { hasPendingWork, pairImportFiles } from './pairing';

function makeFile(
  id: string,
  name: string,
  pathSegments: string[] = [],
  mimeType = 'application/octet-stream',
): DriveFileWithPath {
  const relativePath =
    pathSegments.length > 0 ? `${pathSegments.join('/')}/${name}` : name;
  return {
    id,
    name,
    mimeType,
    pathSegments,
    relativePath,
  };
}

describe('pairImportFiles', () => {
  it('能正確配對正常的 JPG 與 ARW 並依檔名排序', () => {
    const files: DriveFileWithPath[] = [
      makeFile('3', 'DSC00002.ARW', ['DCIM', '100MSDCF'], 'image/x-sony-arw'),
      makeFile('1', 'DSC00001.JPG', ['DCIM', '100MSDCF'], 'image/jpeg'),
      makeFile('4', 'DSC00002.JPG', ['DCIM', '100MSDCF'], 'image/jpeg'),
      makeFile('2', 'DSC00001.ARW', ['DCIM', '100MSDCF'], 'image/x-sony-arw'),
    ];

    const result = pairImportFiles(files);

    expect(result.photos).toHaveLength(2);
    expect(result.pairedPhotos).toHaveLength(2);
    expect(result.orphanPhotos).toHaveLength(0);
    expect(result.photos[0]).toMatchObject({
      stem: 'DSC00001',
      jpg: { id: '1' },
      raw: { id: '2' },
    });
    expect(result.photos[1]).toMatchObject({
      stem: 'DSC00002',
      jpg: { id: '4' },
      raw: { id: '3' },
    });
  });

  it('檔名主體與副檔名不分大小寫，並支援 .JPEG', () => {
    const files: DriveFileWithPath[] = [
      makeFile('1', 'dsc00100.jpg', ['DCIM', '100MSDCF'], 'image/jpeg'),
      makeFile('2', 'DSC00100.Arw', ['DCIM', '100MSDCF'], 'image/x-sony-arw'),
      makeFile('3', 'DSC00101.JpEg', ['DCIM', '100MSDCF'], 'image/jpeg'),
      makeFile('4', 'dsc00101.arw', ['DCIM', '100MSDCF'], 'image/x-sony-arw'),
    ];

    const result = pairImportFiles(files);

    expect(result.photos).toHaveLength(2);
    expect(result.pairedPhotos).toHaveLength(2);
    expect(result.orphanPhotos).toHaveLength(0);
    expect(result.photos[0].jpg?.id).toBe('1');
    expect(result.photos[0].raw?.id).toBe('2');
    expect(result.photos[1].jpg?.id).toBe('3');
    expect(result.photos[1].raw?.id).toBe('4');
  });

  it('能辨識只有 JPG 與只有 RAW 的落單照片', () => {
    const files: DriveFileWithPath[] = [
      makeFile('1', 'DSC00001.JPG', ['DCIM', '100MSDCF'], 'image/jpeg'),
      makeFile('2', 'DSC00002.ARW', ['DCIM', '100MSDCF'], 'image/x-sony-arw'),
      makeFile('3', 'DSC00003.JPG', ['DCIM', '100MSDCF'], 'image/jpeg'),
      makeFile('4', 'DSC00003.ARW', ['DCIM', '100MSDCF'], 'image/x-sony-arw'),
    ];

    const result = pairImportFiles(files);

    expect(result.photos.map((p) => p.stem)).toEqual([
      'DSC00001',
      'DSC00002',
      'DSC00003',
    ]);
    expect(result.pairedPhotos.map((p) => p.stem)).toEqual(['DSC00003']);
    expect(result.orphanPhotos).toHaveLength(2);
    expect(result.orphanPhotos[0].stem).toBe('DSC00001');
    expect(result.orphanPhotos[0].jpg?.id).toBe('1');
    expect(result.orphanPhotos[0].raw).toBeUndefined();
    expect(result.orphanPhotos[1].stem).toBe('DSC00002');
    expect(result.orphanPhotos[1].jpg).toBeUndefined();
    expect(result.orphanPhotos[1].raw?.id).toBe('2');
  });

  it('檔案分散在 DCIM/100MSDCF 與 DCIM/101MSDCF 時仍會正確配對', () => {
    const files: DriveFileWithPath[] = [
      makeFile('1', 'DSC09999.JPG', ['DCIM', '100MSDCF'], 'image/jpeg'),
      makeFile('2', 'DSC09999.ARW', ['DCIM', '101MSDCF'], 'image/x-sony-arw'),
      makeFile('3', 'DSC00001.JPG', ['DCIM', '101MSDCF'], 'image/jpeg'),
      makeFile('4', 'DSC00001.ARW', ['DCIM', '101MSDCF'], 'image/x-sony-arw'),
    ];

    const result = pairImportFiles(files);

    expect(result.photos).toHaveLength(2);
    expect(result.pairedPhotos).toHaveLength(2);
    expect(result.photos[0].stem).toBe('DSC00001');
    expect(result.photos[1]).toMatchObject({
      stem: 'DSC09999',
      jpg: { id: '1', relativePath: 'DCIM/100MSDCF/DSC09999.JPG' },
      raw: { id: '2', relativePath: 'DCIM/101MSDCF/DSC09999.ARW' },
    });
  });

  it('會排除 JPG、RAW、★精選、影片、待刪除 這五個已分類子資料夾的檔案，並統計待刪除數量', () => {
    const files: DriveFileWithPath[] = [
      makeFile('1', 'DSC00001.JPG', ['JPG'], 'image/jpeg'),
      makeFile('2', 'DSC00001.ARW', ['RAW'], 'image/x-sony-arw'),
      makeFile('3', 'DSC00001.JPG', ['★精選'], 'application/vnd.google-apps.shortcut'),
      makeFile('4', 'C0001.MP4', ['影片'], 'video/mp4'),
      makeFile('5', 'DSC00002.JPG', ['待刪除'], 'image/jpeg'),
      makeFile('6', 'DSC00002.ARW', ['待刪除'], 'image/x-sony-arw'),
      makeFile('7', 'DSC00003.JPG', ['DCIM', '100MSDCF'], 'image/jpeg'),
      makeFile('8', 'DSC00003.ARW', ['DCIM', '100MSDCF'], 'image/x-sony-arw'),
    ];

    const result = pairImportFiles(files);

    expect(result.photos).toHaveLength(1);
    expect(result.photos[0].stem).toBe('DSC00003');
    expect(result.videos).toHaveLength(0);
    expect(result.others).toHaveLength(0);
    expect(result.pendingDeleteFiles.map((f) => f.id)).toEqual(['6', '5']);
    expect(hasPendingWork(result)).toBe(true);
  });

  it('能辨識影片（.MP4 與 video/*）及其同主體 .XML、.THM 附屬檔，獨立 XML 歸入其他檔案', () => {
    const files: DriveFileWithPath[] = [
      makeFile('v1', 'C0001.MP4', ['PRIVATE', 'M4ROOT', 'CLIP'], 'video/mp4'),
      makeFile('x1', 'C0001.XML', ['PRIVATE', 'M4ROOT', 'CLIP'], 'application/xml'),
      makeFile('t1', 'c0001.thm', ['PRIVATE', 'M4ROOT', 'THMBNL'], 'image/jpeg'),
      makeFile('v2', 'CLIP02.MOV', ['PRIVATE', 'M4ROOT', 'CLIP'], 'video/quicktime'),
      makeFile('x2', 'CLIP02.xml', ['PRIVATE', 'M4ROOT', 'CLIP'], 'text/xml'),
      makeFile('o1', 'MEDIAPRO.XML', ['PRIVATE', 'M4ROOT'], 'application/xml'),
      makeFile('o2', 'SONYCARD.IND', [], 'application/octet-stream'),
    ];

    const result = pairImportFiles(files);

    expect(result.photos).toHaveLength(0);
    expect(result.videos.map((f) => f.id)).toEqual(['v1', 't1', 'x1', 'v2', 'x2']);
    expect(result.others.map((f) => f.id)).toEqual(['o1', 'o2']);
  });

  it('完全沒有未分類與待刪除檔案時 hasPendingWork 回傳 false', () => {
    const files: DriveFileWithPath[] = [
      makeFile('1', 'DSC00001.JPG', ['JPG'], 'image/jpeg'),
      makeFile('2', 'C0001.MP4', ['影片'], 'video/mp4'),
    ];

    const result = pairImportFiles(files);
    expect(hasPendingWork(result)).toBe(false);
  });

  it('已分類子資料夾內的更深層檔案也會被排除，且不同資料夾同名檔不會互相覆蓋', () => {
    const files: DriveFileWithPath[] = [
      makeFile('d1', 'DSC00010.JPG', ['JPG', 'extra'], 'image/jpeg'),
      makeFile('d2', 'DSC00011.ARW', ['待刪除', 'nested'], 'image/x-sony-arw'),
      makeFile('a1', 'DSC00001.JPG', ['DCIM', '100MSDCF'], 'image/jpeg'),
      makeFile('a2', 'DSC00001.JPG', ['DCIM', '101MSDCF'], 'image/jpeg'),
    ];

    const result = pairImportFiles(files);

    expect(result.pendingDeleteFiles.map((f) => f.id)).toEqual(['d2']);
    expect(result.photos).toHaveLength(2);
    expect(result.photos.map((p) => p.jpg?.id)).toEqual(['a1', 'a2']);
  });

  it('同一個主體的檔案分散在不同子資料夾時，優先配對同一個資料夾裡的檔案', () => {
    const files: DriveFileWithPath[] = [
      // 100MSDCF 只有 RAW，101MSDCF 有完整 JPG+RAW：101MSDCF 應優先自己配對，不應錯配到 100MSDCF
      makeFile('r100', 'DSC01234.ARW', ['DCIM', '100MSDCF'], 'image/x-sony-arw'),
      makeFile('j101', 'DSC01234.JPG', ['DCIM', '101MSDCF'], 'image/jpeg'),
      makeFile('r101', 'DSC01234.ARW', ['DCIM', '101MSDCF'], 'image/x-sony-arw'),
    ];

    const result = pairImportFiles(files);

    expect(result.pairedPhotos).toHaveLength(1);
    expect(result.pairedPhotos[0]).toMatchObject({
      stem: 'DSC01234',
      jpg: { id: 'j101' },
      raw: { id: 'r101' },
    });
    expect(result.orphanPhotos).toHaveLength(1);
    expect(result.orphanPhotos[0]).toMatchObject({
      stem: 'DSC01234',
      raw: { id: 'r100' },
    });
    expect(result.orphanPhotos[0].jpg).toBeUndefined();
  });

  it('兩個子資料夾各有完整一組同名照片時，各自在同資料夾內配對不互相交叉', () => {
    const files: DriveFileWithPath[] = [
      makeFile('j100', 'DSC05000.JPG', ['DCIM', '100MSDCF'], 'image/jpeg'),
      makeFile('r100', 'DSC05000.ARW', ['DCIM', '100MSDCF'], 'image/x-sony-arw'),
      makeFile('j101', 'DSC05000.JPG', ['DCIM', '101MSDCF'], 'image/jpeg'),
      makeFile('r101', 'DSC05000.ARW', ['DCIM', '101MSDCF'], 'image/x-sony-arw'),
    ];

    const result = pairImportFiles(files);

    expect(result.pairedPhotos).toHaveLength(2);
    expect(result.orphanPhotos).toHaveLength(0);
    expect(result.pairedPhotos[0]).toMatchObject({
      jpg: { id: 'j100' },
      raw: { id: 'r100' },
    });
    expect(result.pairedPhotos[1]).toMatchObject({
      jpg: { id: 'j101' },
      raw: { id: 'r101' },
    });
  });
});
