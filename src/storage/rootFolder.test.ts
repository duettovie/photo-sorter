import { describe, expect, it } from 'vitest';
import { clearRootFolder, loadRootFolder, saveRootFolder } from './rootFolder';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('rootFolder storage', () => {
  it('能正確儲存、讀取與清除根資料夾設定', () => {
    const storage = createMemoryStorage();
    expect(loadRootFolder(storage)).toBeNull();

    saveRootFolder({ id: 'folder-123', name: '相機 測試' }, storage);
    expect(loadRootFolder(storage)).toEqual({
      id: 'folder-123',
      name: '相機 測試',
    });

    clearRootFolder(storage);
    expect(loadRootFolder(storage)).toBeNull();
  });

  it('localStorage 內容毀損時安全回傳 null', () => {
    const storage = createMemoryStorage();
    storage.setItem('photo-sorter:root-folder', '{bad json');
    expect(loadRootFolder(storage)).toBeNull();
  });
});
