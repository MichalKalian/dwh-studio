import type { ModelStorage } from '../core/yamlio.ts';

/**
 * Model storage backed by a local folder through the browser's File System Access API
 * (Edge, Chrome). The folder is typically a git working copy of the model repository,
 * so switching branches in git switches the model.
 */

declare global {
  interface Window {
    showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<FileSystemDirectoryHandle>;
  }
  interface FileSystemHandle {
    queryPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
    requestPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  }
}

export function isFolderAccessSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

export class FolderStorage implements ModelStorage {
  constructor(readonly root: FileSystemDirectoryHandle) {}

  get label(): string {
    return this.root.name;
  }

  private async dir(parts: string[], create: boolean): Promise<FileSystemDirectoryHandle | undefined> {
    let dir = this.root;
    for (const part of parts) {
      try {
        dir = await dir.getDirectoryHandle(part, { create });
      } catch {
        return undefined;
      }
    }
    return dir;
  }

  private split(path: string): { dirs: string[]; file: string } {
    const parts = path.split('/').filter(Boolean);
    return { dirs: parts.slice(0, -1), file: parts[parts.length - 1] };
  }

  async read(path: string): Promise<string | undefined> {
    const { dirs, file } = this.split(path);
    const dir = await this.dir(dirs, false);
    if (!dir) return undefined;
    try {
      const handle = await dir.getFileHandle(file);
      return await (await handle.getFile()).text();
    } catch {
      return undefined;
    }
  }

  async write(path: string, content: string): Promise<void> {
    const { dirs, file } = this.split(path);
    const dir = await this.dir(dirs, true);
    if (!dir) throw new Error(`Nelze vytvořit složku pro ${path}`);
    const handle = await dir.getFileHandle(file, { create: true });
    const writable = await handle.createWritable();
    await writable.write(content);
    await writable.close();
  }

  async remove(path: string): Promise<void> {
    const { dirs, file } = this.split(path);
    const dir = await this.dir(dirs, false);
    try {
      await dir?.removeEntry(file);
    } catch {
      /* already gone */
    }
  }

  async list(dirPath: string, pattern = /\.ya?ml$/i): Promise<string[]> {
    const dir = await this.dir(dirPath.split('/').filter(Boolean), false);
    if (!dir) return [];
    const names: string[] = [];
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === 'file' && pattern.test(name)) names.push(name);
    }
    return names.sort();
  }
}

export async function pickFolder(): Promise<FileSystemDirectoryHandle> {
  if (!window.showDirectoryPicker) throw new Error('Tento prohlížeč neumí pracovat s lokální složkou. Použijte Edge nebo Chrome.');
  return window.showDirectoryPicker({ mode: 'readwrite', id: 'dwh-studio-model' });
}

export async function ensurePermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const opts = { mode: 'readwrite' as const };
  if ((await handle.queryPermission?.(opts)) === 'granted') return true;
  return (await handle.requestPermission?.(opts)) === 'granted';
}

// --- Remember the last opened folder (IndexedDB can store directory handles) ---

const DB = 'dwh-studio';
const STORE = 'handles';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Remembers a folder under a key: `last` = the last opened model, `duckdb` = local DuckDB files. */
export async function rememberFolder(handle: FileSystemDirectoryHandle, key = 'last'): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(handle, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* not critical */
  }
}

export async function lastFolder(key = 'last'): Promise<FileSystemDirectoryHandle | undefined> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const req = db.transaction(STORE).objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result as FileSystemDirectoryHandle | undefined);
      req.onerror = () => resolve(undefined);
    });
  } catch {
    return undefined;
  }
}
