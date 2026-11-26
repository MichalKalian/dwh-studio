import { checkMappingSql, type SqlCheck } from '../core/sqlcheck.ts';
import { modelDdl } from '../core/sqlgen.ts';
import type { QueryResult, SqlEngine } from '../core/testrun.ts';
import type { Mapping, Model } from '../core/types.ts';

/**
 * DuckDB-WASM. The database engine is ~36 MB, far too big for the single-file app, so it is loaded
 * on demand: its worker script and WebAssembly binary come from a CDN (cached by the browser), or
 * from a local folder where the network blocks the CDN. Only the small JavaScript API is bundled.
 * Model data never leaves the browser; only the public library is downloaded.
 */
export const DUCKDB_WASM_VERSION = '1.33.1-dev57.0';
const CDN = `https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@${DUCKDB_WASM_VERSION}/`;
export const DUCKDB_SOURCE = 'cdn.jsdelivr.net';
/** The two files of the engine; a local folder has to hold them under these names. */
export const DUCKDB_FILES = { worker: 'duckdb-browser-eh.worker.js', wasm: 'duckdb-eh.wasm' };
export const DUCKDB_FILE_URLS = [`${CDN}dist/${DUCKDB_FILES.worker}`, `${CDN}dist/${DUCKDB_FILES.wasm}`];

/** Engine files read from a local folder; when set, nothing is downloaded. */
let local: { folder: string; worker: string; wasm: ArrayBuffer } | undefined;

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
    local = { folder: folder.name, worker: await worker.text(), wasm: await wasm.arrayBuffer() };
    return undefined;
  } catch {
    return `Ve složce „${folder.name}“ chybí soubory ${DUCKDB_FILES.worker} a ${DUCKDB_FILES.wasm} (verze ${DUCKDB_WASM_VERSION}).`;
  }
}

/** URL the worker "downloads" the binary from when it is handed over from a local file. */
const LOCAL_WASM = 'https://duckdb.invalid/duckdb.wasm';

/**
 * A worker for local files. A page opened from disk may not let its worker fetch a blob: URL, so
 * the binary is posted to the worker and its fetch of LOCAL_WASM is answered with it.
 */
function localWorker(files: NonNullable<typeof local>): Worker {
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
  let worker: Worker;
  if (local) worker = localWorker(local);
  else {
    // A worker cannot be started from another origin directly, so a local stub imports it.
    const stub = URL.createObjectURL(new Blob([`importScripts("${CDN}dist/${DUCKDB_FILES.worker}");`], { type: 'text/javascript' }));
    worker = new Worker(stub);
    setTimeout(() => URL.revokeObjectURL(stub), 60_000);
  }
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
  // A worker that cannot load its script (blocked CDN, no connection) never answers; do not wait forever.
  const failed = new Promise<never>((_, reject) => {
    const fail = () =>
      reject(
        new Error(
          local
            ? `DuckDB se ze složky „${local.folder}“ nepodařilo spustit. Zkontrolujte, že soubory mají verzi ${DUCKDB_WASM_VERSION}.`
            : `DuckDB se nepodařilo stáhnout z ${DUCKDB_SOURCE}. Zkontrolujte připojení k internetu; pokud síť tento server blokuje, použijte DuckDB z lokální složky.`,
        ),
      );
    worker.addEventListener('error', fail);
    setTimeout(fail, 90_000);
  });
  await Promise.race([db.instantiate(local ? LOCAL_WASM : `${CDN}dist/${DUCKDB_FILES.wasm}`), failed]);
  const connection = await db.connect();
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
  checker ??= database().then((d) => d.db.connect());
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
