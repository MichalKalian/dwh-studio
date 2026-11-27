import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer, { type Browser, type KeyInput, type Page } from 'puppeteer-core';

/**
 * End-to-end tests run the built single-file app (dwh-studio.html) from disk in headless Chrome,
 * exactly as a user opens it. A folder with a model is simulated by a directory picker backed by
 * localStorage, so that opening, saving and reloading can be tested without a real file dialog.
 * Nothing is fetched from the network: the DuckDB engine comes from node_modules.
 */

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const APP = join(ROOT, 'dwh-studio.html');
const ENGINE = join(ROOT, 'node_modules/@duckdb/duckdb-wasm/dist');

const CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];

/** Path of a Chromium-based browser, or undefined when none is installed (the tests are then skipped). */
export const CHROME = CANDIDATES.find((p) => p && existsSync(p));

/** Files of the example model from the repository: path → content. */
export function exampleFiles(): Record<string, string> {
  const root = join(ROOT, 'example-model');
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else files[relative(root, p).split('\\').join('/')] = readFileSync(p, 'utf8');
    }
  };
  walk(root);
  return files;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Installed in the page before the app starts: a fake `showDirectoryPicker` over localStorage. */
function fakeFolders(folders: Record<string, Record<string, string>>): void {
  // The script runs in every frame; only the app itself (not the sandboxed documentation preview) gets the folders.
  if (window.top !== window) return;
  type Tree = Record<string, Record<string, string>>;
  const fs: Tree = (JSON.parse(localStorage.getItem('__fakefs') || 'null') as Tree | null) ?? folders;
  const persist = () => localStorage.setItem('__fakefs', JSON.stringify(fs));
  persist();
  // Tests reach into the tree to play another program that writes into the folder.
  (window as unknown as { __fs: Tree; __persist: () => void }).__fs = fs;
  (window as unknown as { __persist: () => void }).__persist = persist;
  const notFound = () => new DOMException('not found', 'NotFoundError');
  const dir = (root: string, prefix: string): unknown => ({
    kind: 'directory',
    name: prefix ? prefix.split('/').pop() : root,
    queryPermission: async () => 'granted',
    requestPermission: async () => 'granted',
    async getDirectoryHandle(name: string, options?: { create?: boolean }) {
      const p = prefix ? `${prefix}/${name}` : name;
      if (!Object.keys(fs[root]).some((k) => k.startsWith(`${p}/`)) && !options?.create) throw notFound();
      return dir(root, p);
    },
    async getFileHandle(name: string, options?: { create?: boolean }) {
      const p = prefix ? `${prefix}/${name}` : name;
      if (!(p in fs[root])) {
        if (!options?.create) throw notFound();
        fs[root][p] = '';
      }
      return {
        kind: 'file',
        name,
        getFile: async () => ({ text: async () => fs[root][p] }),
        async createWritable() {
          let buffer = '';
          return {
            write: async (chunk: string) => {
              buffer += chunk;
            },
            close: async () => {
              fs[root][p] = buffer;
              persist();
            },
          };
        },
      };
    },
    async removeEntry(name: string) {
      delete fs[root][prefix ? `${prefix}/${name}` : name];
      persist();
    },
    async *entries() {
      const seen = new Set<string>();
      for (const k of Object.keys(fs[root])) {
        if (prefix && !k.startsWith(`${prefix}/`)) continue;
        const rest = prefix ? k.slice(prefix.length + 1) : k;
        const name = rest.split('/')[0];
        if (seen.has(name)) continue;
        seen.add(name);
        yield [name, { kind: rest.includes('/') ? 'directory' : 'file', name }];
      }
    },
  });
  // A folder with the DuckDB engine: files uploaded by the test (they are too big for localStorage).
  const engine = {
    kind: 'directory',
    name: 'duckdb-local',
    queryPermission: async () => 'granted',
    async getFileHandle(name: string) {
      const w = window as unknown as { __engineFiles?: File[]; __tamper?: boolean };
      const file = (w.__engineFiles ?? []).find((f) => f.name === name);
      if (!file) throw notFound();
      // `__tamper` simulates a file that is not the pinned one.
      return { kind: 'file', name, getFile: async () => (w.__tamper ? new File([await file.arrayBuffer(), 'x'], name) : file) };
    },
  };
  const w = window as unknown as { __nextFolder?: string; showDirectoryPicker: unknown };
  w.showDirectoryPicker = async () => (w.__nextFolder === 'duckdb' ? engine : dir(w.__nextFolder || Object.keys(fs)[0], ''));
}

export interface App {
  page: Page;
  /** Console errors and uncaught exceptions of the page. */
  errors: string[];
  /** Messages of alert/confirm/prompt dialogs (all are accepted; prompts answered with `promptAnswer`). */
  dialogs: string[];
  promptAnswer: string;
  /** Requests that tried to leave the machine (all are blocked). */
  network: string[];
  click(text: string, nth?: number): Promise<void>;
  texts(selector: string): Promise<string[]>;
  setValue(selector: string, value: string, nth?: number): Promise<void>;
  select(selector: string, value: string): Promise<void>;
  /** Content of a file in a fake folder. */
  file(folder: string, path: string): Promise<string | undefined>;
  files(folder: string, containing?: string): Promise<string[]>;
  writeFile(folder: string, path: string, content: string | undefined): Promise<void>;
  openTable(code: string): Promise<void>;
  openMapping(idPart: string): Promise<void>;
  /** Makes the next directory picker return the folder with the DuckDB engine and chooses it on the Test tab. */
  useLocalEngine(tamper?: boolean): Promise<void>;
  /** Waits until the test run on the Test tab finished and returns its steps as text. */
  runTest(button?: string): Promise<string[]>;
  ctrl(key: string, shift?: boolean): Promise<void>;
}

export async function launch(): Promise<Browser> {
  return puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
}

/** Opens the app in a new page. `folders` are fake folders offered by the directory picker (the first one by default). */
export async function openApp(browser: Browser, folders: Record<string, Record<string, string>> = {}): Promise<App> {
  // A private context per test: localStorage (fake folders, drafts, preferences) must not leak between tests.
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.once('close', () => void context.close().catch(() => undefined));
  await page.setViewport({ width: 1700, height: 1050 });
  const errors: string[] = [];
  const dialogs: string[] = [];
  const network: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    // Blocked network requests log an error; they are asserted through `network` instead.
    if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED|ERR_BLOCKED/.test(m.text())) errors.push(m.text());
  });
  const app = { promptAnswer: '' } as App;
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.accept(d.type() === 'prompt' ? app.promptAnswer : undefined);
  });
  // The app asks in its own dialogs (ask.tsx). Like the browser's dialogs above, they are noted and
  // accepted right away; a prompt is answered with `promptAnswer`.
  await page.exposeFunction('__asked', (message: string) => {
    dialogs.push(message);
    return app.promptAnswer;
  });
  await page.evaluateOnNewDocument(() => {
    const seen = new WeakSet<Element>();
    const answer = async () => {
      const dialog = document.querySelector('.ask-dialog');
      if (!dialog || seen.has(dialog)) return;
      seen.add(dialog);
      const text = await (window as unknown as { __asked(message: string): Promise<string> }).__asked(dialog.querySelector('.ask-message')!.textContent!);
      const input = dialog.querySelector('input');
      if (input) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      setTimeout(() => (dialog.querySelector('button[type=submit]') as HTMLElement | null)?.click(), 0);
    };
    document.addEventListener('DOMContentLoaded', () => new MutationObserver(() => void answer()).observe(document.body, { childList: true, subtree: true }));
  });
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) {
      network.push(r.url());
      void r.abort();
    } else void r.continue();
  });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await page.evaluateOnNewDocument(fakeFolders, folders);
  await page.goto(`file://${APP}`);

  const click = async (text: string, nth = 0) => {
    const ok = await page.evaluate(
      (t, n) => {
        const b = [...document.querySelectorAll('button')].filter((x) => x.textContent!.trim().startsWith(t) && !x.disabled)[n];
        b?.click();
        return !!b;
      },
      text,
      nth,
    );
    if (!ok) throw new Error(`No enabled button starts with "${text}"`);
    await sleep(250);
  };
  const texts = (selector: string) => page.$$eval(selector, (els) => els.map((e) => e.textContent!.trim()));
  const setValue = async (selector: string, value: string, nth = 0) => {
    await page.evaluate(
      (s, v, i) => {
        const el = document.querySelectorAll(s)[i] as HTMLInputElement | HTMLTextAreaElement;
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      },
      selector,
      value,
      nth,
    );
    await sleep(200);
  };
  const readFs = () => page.evaluate(() => JSON.parse(localStorage.getItem('__fakefs') || '{}') as Record<string, Record<string, string>>);

  return Object.assign(app, {
    page,
    errors,
    dialogs,
    network,
    click,
    texts,
    setValue,
    select: async (selector: string, value: string) => {
      await page.select(selector, value);
      await sleep(250);
    },
    file: async (folder: string, path: string) => (await readFs())[folder]?.[path],
    files: async (folder: string, containing = '') => Object.keys((await readFs())[folder] ?? {}).filter((k) => k.includes(containing)).sort(),
    writeFile: async (folder: string, path: string, content: string | undefined) => {
      // As if another program (an editor, git) wrote into the folder while the app is open.
      await page.evaluate(
        (f, p, c) => {
          const w = window as unknown as { __fs: Record<string, Record<string, string>>; __persist: () => void };
          if (c === undefined) delete w.__fs[f][p];
          else w.__fs[f][p] = c;
          w.__persist();
        },
        folder,
        path,
        content,
      );
    },
    openTable: async (code: string) => {
      await click('Tabulky');
      await page.evaluate((c) => ([...document.querySelectorAll('.table-item')].find((x) => x.querySelector('.code')!.textContent === c) as HTMLElement).click(), code);
      await sleep(250);
    },
    openMapping: async (idPart: string) => {
      await click('Mappingy');
      await page.evaluate((c) => ([...document.querySelectorAll('.table-item')].find((x) => x.textContent!.includes(c)) as HTMLElement).click(), idPart);
      await sleep(300);
    },
    useLocalEngine: async (tamper = false) => {
      await click('Výstupy');
      await click('Test v DuckDB');
      const input = await page.evaluateHandle(() => {
        const el = document.createElement('input');
        el.type = 'file';
        el.multiple = true;
        el.style.display = 'none';
        document.body.appendChild(el);
        return el;
      });
      await (input as unknown as { uploadFile(...paths: string[]): Promise<void> }).uploadFile(join(ENGINE, 'duckdb-browser-eh.worker.js'), join(ENGINE, 'duckdb-eh.wasm'));
      await page.evaluate(
        (el, t) => {
          const w = window as unknown as { __engineFiles: File[]; __nextFolder?: string; __tamper: boolean };
          w.__engineFiles = [...(el as HTMLInputElement).files!];
          w.__nextFolder = 'duckdb';
          w.__tamper = t;
          document.querySelector('details.engine')!.setAttribute('open', '');
        },
        input,
        tamper,
      );
      await click('Použít lokální složku');
      await sleep(1500);
      await page.evaluate(() => delete (window as unknown as { __nextFolder?: string }).__nextFolder);
    },
    runTest: async (button = '▶ Spustit test') => {
      await click(button);
      for (let i = 0; i < 300; i++) {
        await sleep(400);
        const busy = await page.evaluate(() => [...document.querySelectorAll('button.primary')].some((b) => b.textContent!.includes('Spustit test') && (b as HTMLButtonElement).disabled));
        if (!busy) break;
      }
      // The steps of the whole batch are under "Průběh testu" in the list on the left.
      await page.evaluate(() => ([...document.querySelectorAll('.test-list .table-item')].find((x) => x.textContent!.startsWith('Průběh testu')) as HTMLElement).click());
      await sleep(250);
      return page.$$eval('table.grid.compact.steps tbody tr', (rows) =>
        rows.filter((r) => !r.closest('.data-grid')).map((r) => [...r.children].slice(0, 5).map((c) => c.textContent!.trim()).join(' | ').trim()),
      );
    },
    ctrl: async (key: string, shift = false) => {
      await page.keyboard.down('Control');
      if (shift) await page.keyboard.down('Shift');
      await page.keyboard.press(key as KeyInput);
      if (shift) await page.keyboard.up('Shift');
      await page.keyboard.up('Control');
      await sleep(300);
    },
  });
}
