import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DISPLAY_SETTINGS,
  getDisplayModeLabel,
  getNextDisplayMode,
  loadDisplaySettings,
  saveDisplaySettings,
} from './displaySettings';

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

describe('displaySettings', () => {
  it('能循環切換三種顯示模式：info -> detail -> clean -> info', () => {
    expect(getNextDisplayMode('info')).toBe('detail');
    expect(getNextDisplayMode('detail')).toBe('clean');
    expect(getNextDisplayMode('clean')).toBe('info');
    expect(getDisplayModeLabel('info')).toBe('資訊顯示 (1/3)');
    expect(getDisplayModeLabel('detail')).toBe('詳細資訊 (2/3)');
    expect(getDisplayModeLabel('clean')).toBe('無資訊 (3/3)');
  });

  it('尚未儲存或內容損毀時回傳預設顯示設定', () => {
    const storage = createMemoryStorage();
    expect(loadDisplaySettings(storage)).toEqual(DEFAULT_DISPLAY_SETTINGS);

    storage.setItem('photo-sorter:display-settings', 'not-valid-json');
    expect(loadDisplaySettings(storage)).toEqual(DEFAULT_DISPLAY_SETTINGS);
  });

  it('能正確寫入並讀回 localStorage 裡的顯示設定', () => {
    const storage = createMemoryStorage();
    const custom = {
      defaultDisplayMode: 'detail' as const,
      osdStroke: false,
      osdVignette: false,
    };
    saveDisplaySettings(custom, storage);
    expect(loadDisplaySettings(storage)).toEqual(custom);
  });
});
