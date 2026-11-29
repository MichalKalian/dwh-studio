import { DUCKDB_FILES, DUCKDB_WASM_VERSION, mismatchedEngineFiles } from '../core/engine.ts';
import { checkMappingSql, type SqlCheck } from '../core/sqlcheck.ts';
import { modelDdl } from '../core/sqlgen.ts';
import type { QueryResult, SqlEngine } from '../core/testrun.ts';
import type { Mapping, Model } from '../core/types.ts';
import { t } from '../core/i18n.ts';

/**
 * DuckDB-WASM. The database engine is ~36 MB, far too big for the single-file app, so it is loaded
 * on demand: its worker script and WebAssembly binary come from a CDN (cached by the browser), or
 * from a local folder where the network blocks the CDN. Only the small JavaScript API is bundled.
 * Model data never leaves the browser; only the public library is downloaded.
 */
export { DUCKDB_FILES, DUCKDB_WASM_VERSION };
const CDN = `https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@${DUCKDB_WASM_VERSION}/`;
export const DUCKDB_SOURCE = 'cdn.jsdelivr.net';
export const DUCKDB_FILE_URLS = [`${CDN}dist/${DUCKDB_FILES.worker}`, `${CDN}dist/${DUCKDB_FILES.wasm}`];

interface EngineFiles {
  /** Name of the local folder the files come from; undefined for the CDN. */
  folder?: string;
  worker: string;
  wasm: ArrayBuffer;
}

/** Engine files read from a local folder; when set, nothing is downloaded. */
let local: (EngineFiles & { folder: string }) | undefined;

/** Refuses engine files that are not exactly the pinned ones (a tampered CDN, a wrong version in a folder). */
async function verified(worker: ArrayBuffer, wasm: ArrayBuffer, origin: string): Promise<{ worker: string; wasm: ArrayBuffer }> {
  if (!globalThis.crypto?.subtle) throw new Error(t('Prohlížeč neumí ověřit otisk souborů DuckDB, proto je nespustím.'));
  const bad = await mismatchedEngineFiles({ worker, wasm });
  if (bad.length) throw new Error(t('Soubory DuckDB {origin} neodpovídají očekávané verzi {DUCKDB_WASM_VERSION} ({p2}). Z bezpečnostních důvodů je nespustím.', { origin, DUCKDB_WASM_VERSION, p2: bad.join(', ') }));
  return { worker: new TextDecoder().decode(worker), wasm };
}

/** Name of the local folder DuckDB is (or will be) started from; undefined = from the CDN. */
export const localDuckDbFolder = () => local?.folder;

/**
 * Reads the engine from a folder. Has to be called before DuckDB starts; returns a message for
 * the user when the folder does not hold the files.
 */
export async function useLocalDuckDb(folder: FileSystemDirectoryHandle): Promise<string | undefined> {
  try {
    const read = async (name: string) => (await folder.getFileHandle(name)).getFile();
    const [worker, wasm] = await Promise.all([read(DUCKDB_FILES.worker), read(DUCKDB_FILES.wasm)]);
    let files: { worker: ArrayBuffer; wasm: ArrayBuffer };
    try {
      files = { worker: await worker.arrayBuffer(), wasm: await wasm.arrayBuffer() };
    } catch {
      return t('Soubory ve složce „{name}“ se nepodařilo přečíst.', { name: folder.name });
    }
    try {
      local = { folder: folder.name, ...(await verified(files.worker, files.wasm, t('ve složce „{name}“', { name: folder.name }))) };
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    return undefined;
  } catch {
    return t('Ve složce „{name}“ chybí soubory {worker} a {wasm} (verze {DUCKDB_WASM_VERSION}).', { name: folder.name, worker: DUCKDB_FILES.worker, wasm: DUCKDB_FILES.wasm, DUCKDB_WASM_VERSION });
  }
}

/**
 * DuckDB would otherwise fetch extensions from extensions.duckdb.org on its own when a query needs
 * one (ICU for CURRENT_DATE and time zones, for instance). The app promises that nothing but the
 * engine is downloaded, so a query that needs an extension fails with DuckDB's message instead.
 */
const OFFLINE = 'SET autoinstall_known_extensions = false; SET autoload_known_extensions = false;';

/**
 * The database is closed to the outside. DuckDB-WASM can read from and write to any http(s)
 * address on its own (`read_csv('https://…')`, `COPY … TO 'https://…'`), so a Source SQL of a
 * model that came from someone else could send the test data away when the test is run.
 * External access is switched off for the whole database and the configuration is locked, so
 * that no later statement can switch it on again. Set once, right after the start: the settings
 * are global and every other connection inherits them.
 */
const CLOSED = 'SET enable_external_access = false; SET lock_configuration = true;';

/** URL the worker "downloads" the binary from when it is handed over from a local file. */
const LOCAL_WASM = 'https://duckdb.invalid/duckdb.wasm';

/** Downloads the engine from the CDN and checks it before anything of it runs. */
async function download(): Promise<EngineFiles> {
  let buffers: ArrayBuffer[];
  try {
    buffers = await Promise.all(
      [DUCKDB_FILES.worker, DUCKDB_FILES.wasm].map(async (name) => {
        const response = await fetch(`${CDN}dist/${name}`);
        if (!response.ok) throw new Error(String(response.status));
        return response.arrayBuffer();
      }),
    );
  } catch {
    throw new Error(t('DuckDB se nepodařilo stáhnout z {DUCKDB_SOURCE}. Zkontrolujte připojení k internetu; pokud síť tento server blokuje, použijte DuckDB z lokální složky.', { DUCKDB_SOURCE }));
  }
  return verified(buffers[0], buffers[1], `z ${DUCKDB_SOURCE}`);
}

/**
 * A worker made from verified engine files. A page opened from disk may not let its worker fetch
 * a blob: URL, so the binary is posted to the worker and its fetch of LOCAL_WASM is answered with it.
 */
function engineWorker(files: EngineFiles): Worker {
  const prelude = `
    let __resolve; const __wasm = new Promise((r) => (__resolve = r));
    self.addEventListener('message', (e) => { if (e.data && e.data.__dwhWasm) { e.stopImmediatePropagation(); __resolve(e.data.__dwhWasm); } });
    const __fetch = self.fetch.bind(self);
    self.fetch = (input, init) => ((typeof input === 'string' ? input : input.url) === '${LOCAL_WASM}'
      ? __wasm.then((bytes) => new Response(bytes, { headers: { 'Content-Type': 'application/wasm' } })) : __fetch(input, init));
  `;
  const url = URL.createObjectURL(new Blob([prelude, files.worker], { type: 'text/javascript' }));
  const worker = new Worker(url);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  // The app keeps its copy: the worker gets its own, so DuckDB can be restarted after a failure.
  const bytes = files.wasm.slice(0);
  worker.postMessage({ __dwhWasm: bytes }, [bytes]);
  return worker;
}

// The few parts of the duckdb-wasm and Apache Arrow APIs that are used here.
interface ArrowType {
  scale?: number;
  toString(): string;
}
interface ArrowTable {
  numRows: number;
  schema: { fields: { name: string; type: ArrowType }[] };
  getChildAt(index: number): { get(row: number): unknown } | null;
}
interface DuckDbConnection {
  query(sql: string): Promise<ArrowTable>;
}
interface DuckDbDatabase {
  instantiate(wasmUrl: string): Promise<unknown>;
  connect(): Promise<DuckDbConnection>;
}
interface DuckDbModule {
  AsyncDuckDB: new (logger: unknown, worker: Worker) => DuckDbDatabase;
  VoidLogger: new () => unknown;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

function formatDecimal(unscaled: string, scale: number): string {
  if (!scale) return unscaled;
  const negative = unscaled.startsWith('-');
  const digits = (negative ? unscaled.slice(1) : unscaled).padStart(scale + 1, '0');
  return `${negative ? '-' : ''}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

/** Text form of an Arrow value, close to what DuckDB itself prints. */
export function formatValue(value: unknown, type: ArrowType): string | null {
  if (value === null || value === undefined) return null;
  const typeName = String(type);
  if (typeName.startsWith('Decimal')) return formatDecimal(String(value), type.scale ?? 0);
  if (typeof value === 'number' && (typeName.startsWith('Date') || typeName.startsWith('Timestamp'))) {
    const d = new Date(value);
    const date = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    if (typeName.startsWith('Date')) return date;
    const ms = d.getUTCMilliseconds();
    return `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}${ms ? `.${pad(ms, 3)}` : ''}`;
  }
  if (typeof value === 'object' && !(value instanceof Date)) {
    try {
      return JSON.stringify(value, (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v)) ?? String(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function toResult(table: ArrowTable): QueryResult {
  const fields = table.schema.fields;
  const vectors = fields.map((_, i) => table.getChildAt(i));
  const rows: (string | null)[][] = [];
  for (let r = 0; r < table.numRows; r++) rows.push(fields.map((f, i) => formatValue(vectors[i]?.get(r), f.type)));
  return { columns: fields.map((f) => f.name), rows };
}

async function start(): Promise<{ db: DuckDbDatabase; engine: SqlEngine }> {
  // The JavaScript API (with Apache Arrow) is a part of the app; only the engine itself is loaded at run time.
  const duckdb = (await import('@duckdb/duckdb-wasm')) as unknown as DuckDbModule;
  // Both sources go the same way: the files are read here, verified, and only then handed to a worker.
  const files = local ?? (await download());
  const worker = engineWorker(files);
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
  // A worker that fails to start never answers; do not wait forever.
  const failed = new Promise<never>((_, reject) => {
    const fail = () => reject(new Error(t('DuckDB se nepodařilo spustit.')));
    worker.addEventListener('error', fail);
    setTimeout(fail, 90_000);
  });
  await Promise.race([db.instantiate(LOCAL_WASM), failed]);
  const connection = await db.connect();
  await connection.query(OFFLINE);
  await connection.query(CLOSED);
  const engine: SqlEngine = {
    run: async (sql) => {
      await connection.query(sql);
    },
    query: async (sql) => toResult(await connection.query(sql)),
  };
  return { db, engine };
}

let started: ReturnType<typeof start> | undefined;

function database(): ReturnType<typeof start> {
  started ??= start().catch((e: unknown) => {
    started = undefined; // allow a retry
    throw e;
  });
  return started;
}

/** The shared in-browser database; the first call downloads and starts it. */
export function duckDb(): Promise<SqlEngine> {
  return database().then((d) => d.engine);
}

export function isDuckDbStarted(): boolean {
  return started !== undefined;
}

/**
 * Checking SQL while it is written. The check has its own connection and its own attached
 * database with the (empty) tables of the model, so it never touches the test data or the
 * tables left there by a test run.
 */
const SHADOW = 'dwh_check';
let checker: Promise<DuckDbConnection> | undefined;
let shadowDdl: string | undefined;
let queue: Promise<unknown> = Promise.resolve();

async function checkOnce(model: Model, mapping: Mapping): Promise<SqlCheck> {
  checker ??= database().then(async (d) => {
    // The offline and closed settings of the database are global; this connection has them already.
    return d.db.connect();
  });
  const connection = await checker;
  const ddl = modelDdl(model, 'duckdb', { schemas: true }).sql;
  if (ddl !== shadowDdl) {
    // The model changed: rebuild the tables of the shadow database.
    shadowDdl = undefined;
    await connection.query(`USE memory; DETACH DATABASE IF EXISTS ${SHADOW}; ATTACH ':memory:' AS ${SHADOW}; USE ${SHADOW};`);
    await connection.query(ddl);
    shadowDdl = ddl;
  }
  return checkMappingSql({ query: async (sql) => toResult(await connection.query(sql)) }, mapping);
}

/** Plans the Source SQL and the column expressions of a mapping against the tables of the model. */
export function checkSql(model: Model, mapping: Mapping): Promise<SqlCheck> {
  // One check at a time: they share the connection and the shadow database.
  const result = queue.then(() => checkOnce(model, mapping));
  queue = result.catch(() => undefined);
  return result;
}
