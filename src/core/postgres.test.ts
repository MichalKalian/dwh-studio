import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExampleModel } from './example.ts';
import { migrationSql, suggestRenames } from './migration.ts';
import { saveTableType } from './rebuild.ts';
import { modelDdl } from './sqlgen.ts';
import { findTableType, newUserColumn, createContext } from './tables.ts';
import { setTestData } from './testdata.ts';
import { defaultModel } from './testing.ts';
import { runModelTest, type SqlEngine } from './testrun.ts';
import type { Model } from './types.ts';
import { serializeModel } from './yamlio.ts';

/**
 * The generated SQL of the PostgreSQL dialect, run in a real PostgreSQL (an embedded server
 * started for the test). DuckDB tests prove the logic of the load patterns; this proves that
 * the PostgreSQL flavour of DDL, loads and change scripts is accepted by the database.
 */

/** The full example with its hand-written Source SQL made valid for PostgreSQL (which has no TRY_CAST). */
function postgresExample(): Model {
  const files = serializeModel(defaultModel());
  const model = createExampleModel({ tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] });
  const stage = model.testData.find((d) => d.table === 'STG_CUST')!.csv.replace('31.12.1975', '1975-12-31');
  return {
    ...model,
    manifest: { ...model.manifest, sqlDialect: 'postgres' },
    mappings: model.mappings.map((m) => ({ ...m, sourceSql: m.sourceSql.replace(/TRY_CAST\(/g, 'CAST(') })),
    testData: setTestData(model.testData, 'STG_CUST', stage),
  };
}

let server: EmbeddedPostgres;
let directory: string;
let engine: SqlEngine & { rows(sql: string): Promise<(string | null)[][]> };

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'dwh-studio-pg-'));
  server = new EmbeddedPostgres({ databaseDir: join(directory, 'data'), user: 'postgres', password: 'postgres', port: 54000 + Math.floor(Math.random() * 900), persistent: false, onLog: () => {}, onError: () => {} });
  await server.initialise();
  await server.start();
  await server.createDatabase('dwh');
  const client = server.getPgClient('dwh');
  await client.connect();
  const query = async (sql: string) => {
    const result = await client.query({ text: sql, rowMode: 'array' });
    // Several statements give several results; the last one is the answer.
    const last = Array.isArray(result) ? result[result.length - 1] : result;
    const text = (v: unknown) => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v));
    return { columns: (last.fields ?? []).map((f: { name: string }) => f.name), rows: ((last.rows ?? []) as unknown[][]).map((r) => r.map(text)) };
  };
  engine = { run: async (sql) => void (await query(sql)), query, rows: async (sql) => (await query(sql)).rows };
}, 120_000);

afterAll(async () => {
  await server?.stop();
  if (directory) rmSync(directory, { recursive: true, force: true });
}, 60_000);

describe('PostgreSQL', () => {
  const model = postgresExample();
  const run = async (m: Model, batch: number) => {
    const steps = await runModelTest(engine, m, { batch, dialect: 'postgres', loadTs: `TIMESTAMP '2026-01-0${batch} 10:00:00'` });
    expect(steps.filter((s) => !s.ok).map((s) => `${s.kind} ${s.name}: ${s.message}`)).toEqual([]);
    return steps;
  };

  it('accepts the DDL with identity keys, primary and foreign keys', async () => {
    await engine.run('DROP SCHEMA IF EXISTS STG, REF, CORE, HIST, MART CASCADE');
    await engine.run(modelDdl(model, 'postgres', { schemas: true, foreignKeys: true, comments: 'cz' }).sql);
    expect(await engine.rows("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema IN ('stg', 'ref', 'core', 'hist', 'mart')")).toEqual([['26']]);
    expect(await engine.rows("SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_type = 'FOREIGN KEY'")).toEqual([['17']]);
    expect(await engine.rows("SELECT obj_description('core.cust'::regclass), col_description('core.cust'::regclass, 1)")).toEqual([['Zákazníci banky.', 'Surrogate klíč.']]);
    expect(await engine.rows("SELECT is_identity FROM information_schema.columns WHERE table_schema = 'core' AND table_name = 'cust' AND column_name = 'cust_key'")).toEqual([['YES']]);
  });

  it('runs the whole example: merge, SCD2, incremental facts, delete detection and expected results', async () => {
    const first = await run(model, 1);
    expect(first.filter((s) => s.kind === 'mapping').map((s) => `${s.name}=${s.rows}`)).toEqual([
      'REF_CCY_MERGE=3',
      'CORE_BRNCH_MERGE=3',
      'CORE_CUST_MERGE=5',
      'CORE_PROD_MERGE=4',
      'CORE_ACC_MERGE=6',
      'CORE_CARD_MERGE=4',
      'CORE_TXN_MERGE=10',
      'HIST_ACC_H_SCD2=6',
      'HIST_CUST_H_SCD2=5',
      'MART_D_ACC_SCD2=6',
      'MART_D_BRNCH_SCD2=3',
      'MART_D_CUST_SCD2=5',
      'MART_D_PROD_SCD2=4',
      'MART_F_ACC_BAL_INC=6',
      'MART_F_TXN_INC=10',
    ]);
    expect(first.filter((s) => s.kind === 'check').map((s) => `${s.name}:${s.ok}`)).toEqual(['D_BRNCH:true', 'D_PROD:true']);
    // The record hash of the history is a SHA-256 in hex.
    expect((await engine.rows('SELECT DISTINCT LENGTH(REC_HASH) FROM HIST.CUST_H'))[0]).toEqual(['64']);

    const edit = (m: Model, code: string, fn: (csv: string) => string) => ({ ...m, testData: setTestData(m.testData, code, fn(m.testData.find((d) => d.table === code)!.csv)) });
    let next = edit(model, 'STG_ACC', (csv) => csv.replace('45210.50', '46000.00').replace(/^1000000006.*\n/m, ''));
    next = edit(next, 'STG_TXN', (csv) => `${csv}T0011,1000000002,2024-02-05,789.50,CZK,PAY,\n`);
    next = { ...edit(next, 'STG_PROD', (csv) => csv.replace('Prémiový účet', 'Prémiový účet Gold')), expected: [] };
    await run(next, 2);
    expect(await engine.rows("SELECT CAST(BAL_AMT AS VARCHAR), CURR_FLG FROM HIST.ACC_H WHERE ACC_NUM = '1000000001' ORDER BY VALID_FROM_TS")).toEqual([
      ['45210.50', 'false'],
      ['46000.00', 'true'],
    ]);
    expect(await engine.rows("SELECT DEL_FLG FROM CORE.ACC WHERE ACC_NUM = '1000000006'")).toEqual([['true']]);
    expect(await engine.rows("SELECT COUNT(*) FROM MART.D_ACC WHERE ACC_NUM = '1000000006' AND CURR_FLG")).toEqual([['0']]);
    expect(await engine.rows('SELECT COUNT(*) FROM MART.F_TXN')).toEqual([['11']]);
    expect(await engine.rows("SELECT PROD_NM FROM MART.D_PROD WHERE PROD_CD = 'P-PREM' ORDER BY VALID_FROM_TS")).toEqual([['Prémiový účet'], ['Prémiový účet Gold']]);
    // A third run without changes changes nothing.
    await run(next, 3);
    expect(await engine.rows('SELECT (SELECT COUNT(*) FROM HIST.ACC_H), (SELECT COUNT(*) FROM MART.D_PROD), (SELECT COUNT(*) FROM MART.F_TXN)')).toEqual([['7', '5', '11']]);
  });

  it('change scripts turn the old structure into the new one', async () => {
    const v1 = model;
    const ctx = createContext(v1);
    const domain = findTableType(v1.standards, 'domain')!;
    let v2 = saveTableType(v1, { ...domain, mandatoryColumns: [...domain.mandatoryColumns, { name: 'Record Source', code: 'REC_SRC', type: 'string(50)', nullable: true, position: 'end' }] });
    v2 = {
      ...v2,
      tables: v2.tables.map((t) =>
        t.code === 'STG_CUST'
          ? { ...t, columns: t.columns.map((c) => (c.code === 'EMAIL' ? { ...c, code: 'EMAIL_ADDR', type: 'string(320)' } : c.code === 'CNTRY_CD' ? { ...c, nullable: false } : c)) }
          : t.code === 'PROD'
            ? { ...t, code: 'PRODUCT', codeLocked: true, columns: [...t.columns, { ...newUserColumn('Product Category', ctx), nullable: false }].filter((c) => c.code !== 'PROD_NM') }
            : t,
      ),
    };
    v2 = { ...v2, tables: [...v2.tables, { ...v2.tables.find((t) => t.code === 'BRNCH')!, uid: 'new', code: 'BRNCH_GRP', name: 'Branch Group', relations: [] }] };
    const renames = suggestRenames(v1, v2);
    const structure = async () =>
      (
        await engine.rows(
          "SELECT table_schema || '.' || table_name || '.' || column_name || ' ' || data_type || COALESCE('(' || character_maximum_length || ')', '') || ' ' || is_nullable FROM information_schema.columns WHERE table_schema IN ('stg', 'ref', 'core', 'hist', 'mart') ORDER BY 1",
        )
      ).map((r) => r[0]);
    const reset = 'DROP SCHEMA IF EXISTS STG, REF, CORE, HIST, MART CASCADE';

    await engine.run(reset);
    await engine.run(modelDdl(v1, 'postgres', { schemas: true }).sql);
    const migration = migrationSql(v1, v2, 'postgres', { renames, drops: true });
    await engine.run(migration.sql);
    // The NOT NULL of a column added to existing tables is left to the user (as a comment); set it for the comparison.
    await engine.run('ALTER TABLE CORE.PRODUCT ALTER COLUMN PROD_CAT SET NOT NULL');
    const migrated = await structure();

    await engine.run(reset);
    await engine.run(modelDdl(v2, 'postgres', { schemas: true }).sql);
    expect(migrated).toEqual(await structure());
    expect(migrated).toContain('stg.stg_cust.email_addr character varying(320) YES');
    expect(migrated).toContain('stg.stg_cust.cntry_cd character varying(2) NO');
    expect(migrated).toContain('core.product.prod_cat character varying(100) NO');
  });
});
