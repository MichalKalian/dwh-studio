import type { QueryResult, SqlEngine } from '../core/testrun.ts';

/**
 * DuckDB-WASM, loaded on demand from a CDN. The database engine is ~36 MB, far too big for the
 * single-file app, so nothing of it is bundled: the JavaScript API is imported as an ES module,
 * the worker and the WebAssembly binary are fetched by the browser (and cached by it).
 * Model data never leaves the browser; only the public library is downloaded.
 */
export const DUCKDB_WASM_VERSION = '1.33.1-dev57.0';
const CDN = `https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@${DUCKDB_WASM_VERSION}/`;
export const DUCKDB_SOURCE = 'cdn.jsdelivr.net';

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
interface DuckDbModule {
  AsyncDuckDB: new (logger: unknown, worker: Worker) => { instantiate(wasmUrl: string): Promise<unknown>; connect(): Promise<DuckDbConnection> };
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

async function start(): Promise<SqlEngine> {
  let duckdb: DuckDbModule;
  try {
    duckdb = (await import(/* @vite-ignore */ `${CDN}+esm`)) as DuckDbModule;
  } catch {
    throw new Error(`DuckDB se nepodařilo stáhnout z ${DUCKDB_SOURCE}. Zkontrolujte připojení k internetu, případně zda síť tento server neblokuje.`);
  }
  // A worker cannot be started from another origin directly, so a local stub imports it.
  const stub = URL.createObjectURL(new Blob([`importScripts("${CDN}dist/duckdb-browser-eh.worker.js");`], { type: 'text/javascript' }));
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(stub));
  try {
    await db.instantiate(`${CDN}dist/duckdb-eh.wasm`);
  } finally {
    URL.revokeObjectURL(stub);
  }
  const connection = await db.connect();
  return {
    run: async (sql) => {
      await connection.query(sql);
    },
    query: async (sql) => toResult(await connection.query(sql)),
  };
}

let engine: Promise<SqlEngine> | undefined;

/** The shared in-browser database; the first call downloads and starts it. */
export function duckDb(): Promise<SqlEngine> {
  engine ??= start().catch((e: unknown) => {
    engine = undefined; // allow a retry
    throw e;
  });
  return engine;
}

export function isDuckDbStarted(): boolean {
  return engine !== undefined;
}
