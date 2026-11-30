import { tableQualityChecks } from './quality.ts';
import { isDatabaseGenerated, loadSql, modelDdl, orderMappings, qualifiedName } from './sqlgen.ts';
import { allSchemas, schemaOf } from './layers.ts';
import { columnRoles } from './tables.ts';
import { expectationSql, testDataSql } from './testdata.ts';
import type { Model, SqlDialect, Table } from './types.ts';
import { t } from './i18n.ts';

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
  kind: 'ddl' | 'data' | 'mapping' | 'check' | 'quality';
  /** Table code, mapping id or a title. */
  name: string;
  /** Step `ddl`: number of created tables, so that the title can follow the language of the application. */
  tables?: number;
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
  /**
   * Dialect of the database behind the engine; DuckDB by default. Other dialects are used to try the
   * generated SQL in the real database (the hand-written Source SQL has to suit it, of course).
   */
  dialect?: SqlDialect;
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
  const dialect = options.dialect ?? 'duckdb';

  if (first) {
    // Schemas of every layer scheme: the scheme may have been switched since the last run.
    const schemas = allSchemas(model);
    const unqualified = model.tables.filter((t) => !schemaOf(t, model));
    const drop = [...schemas.map((s) => `DROP SCHEMA IF EXISTS ${s} CASCADE;`), ...unqualified.map((t) => `DROP TABLE IF EXISTS ${t.code};`)].join('\n');
    const ddl = modelDdl(model, dialect, { schemas: true });
    const sql = `${drop}\n\n${ddl.sql}`;
    try {
      await engine.run(sql);
      add({ kind: 'ddl', name: t('Vytvoření {n} tabulek', { n: model.tables.length }), tables: model.tables.length, ok: true, sql });
    } catch (e) {
      add({ kind: 'ddl', name: t('Vytvoření tabulek'), ok: false, message: errorText(e), sql });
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
    const generated = testDataSql(table, model, data.csv, dialect);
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
    const generated = loadSql(mapping, model, { dialect, params: { batchId: String(options.batch), loadTs: options.loadTs } });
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

  // Data quality: keys are unique and foreign keys have their parent rows, one step per table.
  for (const table of model.tables) {
    const checks = tableQualityChecks(table, model, dialect);
    if (checks.length === 0) continue;
    // Nothing to break in an empty table; its step would only be noise.
    const rows = await countRows(engine, table, model);
    if (rows === 0) continue;
    const broken: string[] = [];
    let failedSql: string | undefined;
    for (const check of checks) {
      try {
        const found = await engine.query(check.sql);
        if (found.rows.length === 0) continue;
        // The last column is the number of rows, the ones before it are the key.
        const keys = found.rows.slice(0, 3).map((r) => `(${r.slice(0, -1).map((v) => v ?? 'NULL').join(', ')})`);
        broken.push(t('{title}: neplatí pro {n} {p2}, např. {p3}.', { title: check.title, n: found.rows.length, p2: found.rows.length === 1 ? t('klíč') : t('klíčů'), p3: keys.join(', ') }));
      } catch (e) {
        broken.push(`${check.title}: ${errorText(e)}`);
      }
      failedSql ??= check.sql;
    }
    add({ kind: 'quality', name: table.code, ok: broken.length === 0, message: broken.join(' ') || undefined, rows, sql: failedSql ?? checks.map((c) => `${c.sql};`).join('\n\n') });
  }

  // Expected results: compare what the mappings produced with what the model says they should.
  for (const expectation of model.expected) {
    const table = model.tables.find((t) => t.code === expectation.table);
    if (!table) {
      add({ kind: 'check', name: expectation.table, ok: false, message: 'Tabulka v modelu neexistuje.' });
      continue;
    }
    const sql = expectationSql(table, model, expectation.csv, dialect);
    if (!sql) continue;
    if (sql.problems.length) {
      add({ kind: 'check', name: table.code, ok: false, message: sql.problems.map((p) => p.message).join(' ') });
      continue;
    }
    try {
      const missing = await engine.query(sql.missing);
      const unexpected = await engine.query(sql.unexpected);
      const show = (rows: (string | null)[][]) => rows.slice(0, 3).map((r) => `(${r.map((v) => v ?? 'NULL').join(', ')})`).join(', ') + (rows.length > 3 ? t(' a další {p0}', { p0: rows.length - 3 }) : '');
      const parts = [
        missing.rows.length ? t('Chybí {n} očekávaných řádků: {p1}.', { n: missing.rows.length, p1: show(missing.rows) }) : '',
        unexpected.rows.length ? t('Navíc {n} řádků: {p1}.', { n: unexpected.rows.length, p1: show(unexpected.rows) }) : '',
      ].filter(Boolean);
      add({ kind: 'check', name: table.code, ok: parts.length === 0, message: parts.length ? `Sloupce ${sql.columns.join(', ')}. ${parts.join(' ')}` : undefined, rows: await countRows(engine, table, model), sql: sql.unexpected });
    } catch (e) {
      add({ kind: 'check', name: table.code, ok: false, message: errorText(e), sql: sql.missing });
    }
  }
  return steps;
}
