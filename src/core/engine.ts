/**
 * The DuckDB-WASM engine the app loads at run time. The version is the version of the bundled
 * JavaScript API (`@duckdb/duckdb-wasm` in package.json); the digests pin the exact files, so
 * that a tampered or mismatched download is refused before it runs. A test keeps all of this in
 * step with the installed package: bump the dependency and the test tells what to update here.
 */
export const DUCKDB_WASM_VERSION = '1.33.1-dev57.0';

/** Names of the two engine files; a local folder has to hold them under these names. */
export const DUCKDB_FILES = { worker: 'duckdb-browser-eh.worker.js', wasm: 'duckdb-eh.wasm' } as const;

/** SHA-256 of the engine files (hex). */
export const DUCKDB_DIGESTS: Record<keyof typeof DUCKDB_FILES, string> = {
  worker: 'fa889e6068c40426dea67c08cf16ce0cad7404eae94f6a2522adcabb5898eb93',
  wasm: '3abdec74989dcc54d2f2ea5621f611f3c45db1e7dff2f408476014d82beb2029',
};

/** SHA-256 of some bytes as lower-case hex. */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Names of the engine files whose content is not the pinned one. */
export async function mismatchedEngineFiles(files: Record<keyof typeof DUCKDB_FILES, ArrayBuffer>): Promise<string[]> {
  const bad: string[] = [];
  for (const key of Object.keys(DUCKDB_FILES) as (keyof typeof DUCKDB_FILES)[]) {
    if ((await sha256Hex(files[key])) !== DUCKDB_DIGESTS[key]) bad.push(DUCKDB_FILES[key]);
  }
  return bad;
}
