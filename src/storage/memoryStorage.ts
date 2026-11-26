import type { ModelStorage } from '../core/yamlio.ts';

/** In-memory storage for the demo mode and for browsers without folder access. */
export class MemoryStorage implements ModelStorage {
  readonly files = new Map<string, string>();
  constructor(readonly label = 'Demo (v paměti)') {}

  async read(path: string) {
    return this.files.get(path);
  }
  async write(path: string, content: string) {
    this.files.set(path, content);
  }
  async remove(path: string) {
    this.files.delete(path);
  }
  async list(dir: string) {
    const prefix = `${dir}/`;
    return [...this.files.keys()]
      .filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
      .map((k) => k.slice(prefix.length))
      .sort();
  }
}
