export interface RootFolderConfig {
  id: string;
  name: string;
}

const STORAGE_KEY = 'photo-sorter:root-folder';

export function loadRootFolder(storage: Storage | undefined = globalThis.localStorage): RootFolderConfig | null {
  if (!storage) {
    return null;
  }

  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as RootFolderConfig).id === 'string' &&
      typeof (parsed as RootFolderConfig).name === 'string' &&
      (parsed as RootFolderConfig).id.length > 0
    ) {
      return {
        id: (parsed as RootFolderConfig).id,
        name: (parsed as RootFolderConfig).name,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveRootFolder(
  folder: RootFolderConfig,
  storage: Storage | undefined = globalThis.localStorage,
): void {
  if (!storage) {
    return;
  }
  storage.setItem(STORAGE_KEY, JSON.stringify({ id: folder.id, name: folder.name }));
}

export function clearRootFolder(storage: Storage | undefined = globalThis.localStorage): void {
  if (!storage) {
    return;
  }
  storage.removeItem(STORAGE_KEY);
}
