import { isDatabaseGenerated, loadSql, modelDdl, orderMappings, qualifiedName } from './sqlgen.ts';
import { allSchemas, schemaOf } from './layers.ts';
import { columnRoles } from './tables.ts';
import { testDataSql } from './testdata.ts';
import type { Model, Table } from './types.ts';

/** Test run of the model in DuckDB: create the tables, load the test data, run the mappings. */

export interface QueryResult {
  columns: string[];
  /** Values formatted as text; NULL is null. */
  rows: (string | null)[][];
}

/** What the test run needs from a database; implemented by DuckDB-WASM in the app and DuckDB for Node in tests. */
export interface SqlEngine {
  run(sql: string): Promise<void>;
  query(sql: string): Promise<QueryResult>;
}

export interface TestStep {
  kind: 'ddl' | 'data' | 'mapping';
  /** Table code, mapping id or a title. */
  name: string;
  ok: boolean;
  /** Error of the database or the reason the SQL could not be generated. */
  message?: string;
  /** Rows in the table after the step. */
  rows?: number;
  /** SQL that was run (or failed). */
  sql?: string;
}

export interface TestRunOptions {
  /** 1 = start from an empty database: drop everything, create the tables, load all test data. */
  batch: number;
  /** SQL timestamp expression used as the load time of this batch. */
  loadTs: string;
  onStep?: (step: TestStep) => void;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).trim();

async function countRows(engine: SqlEngine, table: Table, model: Model): Promise<number | undefined> {
  try {
    const r = await engine.query(`SELECT COUNT(*) AS N FROM ${qualifiedName(table, model)}`);
    return Number(r.rows[0]?.[0] ?? 0);
  } catch {
    return undefined;
  }
}

/** Tables whose key the database generates keep their rows (and keys) between batches. */
function reloadedEachBatch(table: Table, model: Model): boolean {
  const roles = columnRoles(table, model);
  return !table.columns.some((c) => isDatabaseGenerated(c, roles.get(c.code)));
}

/**
 * Runs one batch. Batch 1 rebuilds the database from scratch; later batches reload the test data
 * of tables without a generated key (staging) and run the mappings again, which is how changes
 * in the test data show up as updates and new SCD2 versions.
 */
export async function runModelTest(engine: SqlEngine, model: Model, options: TestRunOptions): Promise<TestStep[]> {
  const steps: TestStep[] = [];
  const add = (step: TestStep) => {
    steps.push(step);
    options.onStep?.(step);
    return step.ok;
  };
  const first = options.batch <= 1;

  if (first) {
    // Schemas of every layer scheme: the scheme may have been switched since the last run.
    const schemas = allSchemas(model);
    const unqualified = model.tables.filter((t) => !schemaOf(t, model));
    const drop = [...schemas.map((s) => `DROP SCHEMA IF EXISTS ${s} CASCADE;`), ...unqualified.map((t) => `DROP TABLE IF EXISTS ${t.code};`)].join('\n');
    const ddl = modelDdl(model, 'duckdb', { schemas: true });
    const sql = `${drop}\n\n${ddl.sql}`;
    try {
      await engine.run(sql);
      add({ kind: 'ddl', name: `Vytvoření ${model.tables.length} tabulek`, ok: true, sql });
    } catch (e) {
      add({ kind: 'ddl', name: 'Vytvoření tabulek', ok: false, message: errorText(e), sql });
      return steps;
    }
  }

  for (const data of model.testData) {
    const table = model.tables.find((t) => t.code === data.table);
    if (!table) {
      add({ kind: 'data', name: data.table, ok: false, message: 'Tabulka v modelu neexistuje.' });
      continue;
    }
    if (!first && !reloadedEachBatch(table, model)) continue;
    const generated = testDataSql(table, model, data.csv);
    const errors = generated.problems.filter((p) => p.level === 'error');
    if (!generated.sql) {
      if (errors.length) add({ kind: 'data', name: table.code, ok: false, message: errors.map((p) => p.message).join(' ') });
      continue;
    }
    const sql = first ? generated.sql : `TRUNCATE TABLE ${qualifiedName(table, model)};\n${generated.sql}`;
    try {
      await engine.run(sql);
      add({ kind: 'data', name: table.code, ok: true, rows: await countRows(engine, table, model), sql });
    } catch (e) {
      add({ kind: 'data', name: table.code, ok: false, message: errorText(e), sql });
    }
  }

  for (const mapping of orderMappings(model)) {
    const generated = loadSql(mapping, model, { dialect: 'duckdb', params: { batchId: String(options.batch), loadTs: options.loadTs } });
    if (!generated.sql) {
      add({ kind: 'mapping', name: mapping.id, ok: false, message: generated.problems.filter((p) => p.level === 'error').map((p) => p.message).join(' ') });
      continue;
    }
    const target = model.tables.find((t) => t.code === mapping.target)!;
    try {
      await engine.run(generated.sql);
      add({ kind: 'mapping', name: mapping.id, ok: true, rows: await countRows(engine, target, model), sql: generated.sql });
    } catch (e) {
      add({ kind: 'mapping', name: mapping.id, ok: false, message: errorText(e), sql: generated.sql });
    }
  }
  return steps;
}
