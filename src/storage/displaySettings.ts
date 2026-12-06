export type DisplayMode = 'info' | 'detail' | 'clean';

export interface DisplaySettings {
  /** 進入分類畫面時的預設顯示模式 */
  defaultDisplayMode: DisplayMode;
  /** OSD 細黑描邊與陰影（開啟時在亮部照片上更清晰） */
  osdStroke: boolean;
  /** OSD 上下邊緣淡暗角保護 */
  osdVignette: boolean;
}

export const DISPLAY_MODE_ORDER: readonly DisplayMode[] = [
  'info',
  'detail',
  'clean',
];

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  defaultDisplayMode: 'info',
  osdStroke: true,
  osdVignette: true,
};

const STORAGE_KEY = 'photo-sorter:display-settings';

export function isDisplayMode(value: unknown): value is DisplayMode {
  return value === 'info' || value === 'detail' || value === 'clean';
}

export function getNextDisplayMode(current: DisplayMode): DisplayMode {
  const index = DISPLAY_MODE_ORDER.indexOf(current);
  return DISPLAY_MODE_ORDER[(index + 1) % DISPLAY_MODE_ORDER.length];
}

export function getDisplayModeLabel(mode: DisplayMode): string {
  switch (mode) {
    case 'info':
      return '資訊顯示 (1/3)';
    case 'detail':
      return '詳細資訊 (2/3)';
    case 'clean':
      return '無資訊 (3/3)';
  }
}

export function loadDisplaySettings(
  storage: Storage | undefined = globalThis.localStorage,
): DisplaySettings {
  if (!storage) {
    return DEFAULT_DISPLAY_SETTINGS;
  }

  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      return DEFAULT_DISPLAY_SETTINGS;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return DEFAULT_DISPLAY_SETTINGS;
    }
    const obj = parsed as Partial<DisplaySettings>;
    return {
      defaultDisplayMode: isDisplayMode(obj.defaultDisplayMode)
        ? obj.defaultDisplayMode
        : DEFAULT_DISPLAY_SETTINGS.defaultDisplayMode,
      osdStroke:
        typeof obj.osdStroke === 'boolean'
          ? obj.osdStroke
          : DEFAULT_DISPLAY_SETTINGS.osdStroke,
      osdVignette:
        typeof obj.osdVignette === 'boolean'
          ? obj.osdVignette
          : DEFAULT_DISPLAY_SETTINGS.osdVignette,
    };
  } catch {
    return DEFAULT_DISPLAY_SETTINGS;
  }
}

export function saveDisplaySettings(
  settings: DisplaySettings,
  storage: Storage | undefined = globalThis.localStorage,
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // 忽略隱私模式或配額不足錯誤，不影響分類操作
  }
}
