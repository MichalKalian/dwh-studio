import { DuckDBInstance } from '@duckdb/node-api';
import { describe, expect, it } from 'vitest';
import { modelDocHtml } from './docs.ts';
import { createCoreExample, createExampleModel, createLargeExample } from './example.ts';
import { lineageEdges, lineageLevels, lineageTables, tableColumnLineage } from './lineage.ts';
import { generatedSqlFiles } from './outputs.ts';
import { loadSql, modelDdl, orderMappings } from './sqlgen.ts';
import { applyTableUpdate } from './edit.ts';
import { createContext, updateTableHeader } from './tables.ts';
import { setTestData } from './testdata.ts';
import { defaultModel } from './testing.ts';
import { runModelTest, type SqlEngine } from './testrun.ts';
import { SQL_DIALECTS, type Model } from './types.ts';
import { countIssues, validateModel } from './validate.ts';
import { loadModel, serializeModel, type ModelStorage } from './yamlio.ts';

const defaults = () => {
  const files = serializeModel(defaultModel());
  return { tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] };
};

async function duckdb(): Promise<SqlEngine & { rows(sql: string): Promise<(string | null)[][]> }> {
  const db = await (await DuckDBInstance.create(':memory:')).connect();
  const query = async (sql: string) => {
    const r = await db.runAndReadAll(sql);
    return { columns: r.columnNames(), rows: r.getRowsJson().map((row) => row.map((v) => (v === null ? null : String(v)))) };
  };
  return { run: async (sql) => void (await db.run(sql)), query, rows: async (sql) => (await query(sql)).rows };
}

describe('full example model', () => {
  const model = createExampleModel(defaults());
  const layerCount = (m: Model, prefix: string) => m.tables.filter((t) => t.code.startsWith(prefix)).length;

  it('covers every layer and keeps the core example inside it', () => {
    const core = createCoreExample(defaults());
    expect([core.tables.length, core.mappings.length]).toEqual([13, 3]);
    expect([model.tables.length, model.mappings.length, model.areas.length]).toEqual([26, 15, 6]);
    expect([layerCount(model, 'STG_'), layerCount(model, 'REF_'), layerCount(model, 'D_'), layerCount(model, 'F_')]).toEqual([7, 5, 4, 2]);
    for (const t of core.tables) expect(model.tables.some((x) => x.code === t.code), t.code).toBe(true);
    // Every load pattern except the full load is used; the account flow detects deletes.
    expect([...new Set(model.mappings.map((m) => m.pattern))].sort()).toEqual(['incremental', 'merge', 'scd2']);
    expect(model.mappings.filter((m) => m.detectDeletes).map((m) => m.id)).toEqual(['CORE_ACC_MERGE', 'HIST_ACC_H_SCD2', 'MART_D_ACC_SCD2']);
    expect(model.expected.map((d) => d.table)).toEqual(['D_BRNCH', 'D_PROD']);
    expect(model.tables.filter((t) => t.status).map((t) => `${t.code}:${t.status}`)).toEqual(['ACC:ready', 'CARD:draft', 'CUST:approved', 'F_TXN:draft']);
  });

  it('has no errors or warnings, and every table is loaded by a mapping or by test data', () => {
    expect(countIssues(validateModel(model))).toMatchObject({ error: 0, warning: 0 });
    const loaded = new Set([...model.mappings.map((m) => m.target), ...model.testData.map((d) => d.table)]);
    expect(model.tables.filter((t) => !loaded.has(t.code)).map((t) => t.code)).toEqual([]);
    for (const t of model.tables) expect(t.descriptionEn && t.descriptionCz, t.code).toBeTruthy();
  });

  it('generates DDL and load SQL in every dialect without problems', () => {
    for (const d of SQL_DIALECTS) {
      expect(modelDdl(model, d.id, { schemas: true, foreignKeys: true }).problems.filter((p) => p.level === 'error'), d.id).toEqual([]);
      for (const m of model.mappings) expect(loadSql({ ...m, dialect: d.id }, model).problems, `${d.id} ${m.id}`).toEqual([]);
    }
    expect(Object.keys(generatedSqlFiles(model, 'snowflake')).length).toBe(63);
    expect(modelDocHtml(model).match(/<section class="table"/g)).toHaveLength(26);
  });

  it('hands a renamed foreign key over to the history of the referencing table', () => {
    const country = model.tables.find((t) => t.code === 'REF_CNTRY')!;
    const next = applyTableUpdate(model, updateTableHeader(country, { name: 'Insurance Country' }, createContext(model)));
    for (const code of ['CUST', 'CUST_H']) {
      const columns = next.tables.find((t) => t.code === code)!.columns.map((c) => c.code);
      expect(columns, code).toContain('INSUR_CNTRY_KEY');
      expect(columns, code).not.toContain('CNTRY_KEY');
    }
  });

  it('orders the loads along the lineage', () => {
    const order = orderMappings(model).map((m) => m.id);
    const before = (a: string, b: string) => expect(order.indexOf(a), `${a} before ${b}`).toBeLessThan(order.indexOf(b));
    before('REF_CCY_MERGE', 'CORE_ACC_MERGE');
    before('CORE_CUST_MERGE', 'CORE_ACC_MERGE');
    before('CORE_ACC_MERGE', 'CORE_TXN_MERGE');
    before('CORE_ACC_MERGE', 'HIST_ACC_H_SCD2');
    before('MART_D_ACC_SCD2', 'MART_F_TXN_INC');
    before('MART_D_CUST_SCD2', 'MART_F_ACC_BAL_INC');
    const levels = lineageLevels(lineageTables(model).tables.map((t) => t.code), lineageEdges(model));
    expect([levels.get('STG_ACC'), levels.get('ACC'), levels.get('D_ACC'), levels.get('F_TXN')]).toEqual([0, 2, 3, 4]);
    // Column lineage goes through the casts of the staging columns.
    expect(tableColumnLineage(model.tables.find((t) => t.code === 'ACC')!, model).find((f) => f.column === 'BAL_AMT')).toEqual({
      column: 'BAL_AMT',
      from: [{ table: 'STG_ACC', column: 'BAL_AMT', mapping: 'CORE_ACC_MERGE' }],
      to: [
        { table: 'ACC_H', column: 'BAL_AMT', mapping: 'HIST_ACC_H_SCD2' },
        { table: 'F_ACC_BAL', column: 'BAL_AMT', mapping: 'MART_F_ACC_BAL_INC' },
      ],
    });
  });

  it('runs end to end in DuckDB and reacts to changed source data', async () => {
    const db = await duckdb();
    const run = async (m: Model, batch: number) => {
      const steps = await runModelTest(db, m, { batch, loadTs: `TIMESTAMP '2026-01-0${batch} 10:00:00'` });
      expect(steps.filter((s) => !s.ok).map((s) => `${s.name}: ${s.message}`)).toEqual([]);
      return steps;
    };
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
    expect(first.filter((s) => s.kind === 'check').map((s) => s.name)).toEqual(['D_BRNCH', 'D_PROD']);
    expect(await db.rows('SELECT A.ACC_NUM, P.PROD_NM, B.BRNCH_NM, CAST(A.BAL_AMT AS VARCHAR) FROM CORE.ACC A JOIN CORE.PROD P USING (PROD_KEY) LEFT JOIN CORE.BRNCH B USING (BRNCH_KEY) ORDER BY 1 LIMIT 2')).toEqual([
      ['1000000001', 'Běžný účet Standard', 'Praha 1', '45210.50'],
      ['1000000002', 'Spořicí účet Plus', 'Praha 1', '250000.00'],
    ]);
    expect(await db.rows('SELECT TXN_TP_CD, COUNT(*), CAST(SUM(TXN_AMT) AS VARCHAR) FROM MART.F_TXN GROUP BY 1 ORDER BY 1 NULLS LAST')).toEqual([
      ['CARD', '3', '-1759.90'],
      ['FEE', '2', '-54.00'],
      ['PAY', '4', '34000.00'],
      [null, '1', '-310.00'],
    ]);

    // Second delivery: a changed balance, a cancelled account, a new transaction, a renamed product.
    const edit = (m: Model, code: string, fn: (csv: string) => string) => ({ ...m, testData: setTestData(m.testData, code, fn(m.testData.find((d) => d.table === code)!.csv)) });
    let next = edit(model, 'STG_ACC', (csv) => csv.replace('45210.50', '46000.00').replace(/^1000000006.*\n/m, ''));
    next = edit(next, 'STG_TXN', (csv) => `${csv}T0011,1000000002,2024-02-05,789.50,CZK,PAY,\n`);
    next = edit(next, 'STG_PROD', (csv) => csv.replace('Prémiový účet', 'Prémiový účet Gold'));
    next = { ...next, expected: [] };
    await run(next, 2);
    expect(await db.rows("SELECT CAST(BAL_AMT AS VARCHAR), CURR_FLG FROM HIST.ACC_H WHERE ACC_NUM = '1000000001' ORDER BY VALID_FROM_TS")).toEqual([
      ['45210.50', 'false'],
      ['46000.00', 'true'],
    ]);
    expect(await db.rows("SELECT DEL_FLG FROM CORE.ACC WHERE ACC_NUM = '1000000006'")).toEqual([['true']]);
    expect(await db.rows("SELECT COUNT(*) FROM MART.D_ACC WHERE ACC_NUM = '1000000006' AND CURR_FLG")).toEqual([['0']]);
    expect(await db.rows('SELECT COUNT(*) FROM MART.F_TXN')).toEqual([['11']]);
    expect(await db.rows("SELECT PROD_NM, CURR_FLG FROM MART.D_PROD WHERE PROD_CD = 'P-PREM' ORDER BY VALID_FROM_TS")).toEqual([
      ['Prémiový účet', 'false'],
      ['Prémiový účet Gold', 'true'],
    ]);
    // The balance snapshot is taken once a day ({{LOAD_TS}}), however many times the load runs:
    // six accounts on the first day, the five remaining ones on the second.
    const snapshots = 'SELECT COUNT(*), COUNT(DISTINCT ACC_NUM), COUNT(DISTINCT SNAP_DT) FROM MART.F_ACC_BAL';
    expect(await db.rows(snapshots)).toEqual([['11', '6', '2']]);
    const again = await runModelTest(db, next, { batch: 3, loadTs: "TIMESTAMP '2026-01-02 18:00:00'" });
    expect(again.filter((s) => !s.ok)).toEqual([]);
    expect(await db.rows(snapshots)).toEqual([['11', '6', '2']]);
  });

  it('survives saving to files and loading back', async () => {
    const files = serializeModel(model);
    expect(Object.keys(files).filter((p) => p.startsWith('tables/')).length).toBe(26);
    const storage: ModelStorage = {
      label: 't',
      read: async (p) => files[p],
      write: async () => {},
      remove: async () => {},
      list: async (dir, pattern = /\.ya?ml$/i) => Object.keys(files).filter((k) => k.startsWith(`${dir}/`) && pattern.test(k)).map((k) => k.slice(dir.length + 1)),
    };
    const loaded = (await loadModel(storage)).model;
    expect(serializeModel(loaded)).toEqual(files);
  });
});

describe('large example model', () => {
  const model = createLargeExample(defaults());

  it('is the full example four times, each copy renamed as a whole', () => {
    expect([model.tables.length, model.mappings.length, model.areas.length]).toEqual([104, 60, 24]);
    expect(new Set(model.tables.map((t) => t.code)).size).toBe(104);
    expect(new Set(model.tables.map((t) => t.uid)).size).toBe(104);
    expect(new Set(model.mappings.map((m) => m.uid)).size).toBe(60);
    for (const code of ['CUST', 'INSUR_CUST', 'INSUR_CUST_H', 'STG_MTG_ACC', 'D_LOAN_ACC', 'F_LOAN_TXN', 'REF_MTG_CCY']) expect(model.tables.some((t) => t.code === code), code).toBe(true);
    expect(countIssues(validateModel(model))).toMatchObject({ error: 0, warning: 0 });
    // Keys, relations and Source SQL of a copy point into the copy, never back to the bank.
    const acc = model.tables.find((t) => t.code === 'MTG_ACC')!;
    expect(acc.relations.map((r) => r.to).sort()).toEqual(['MTG_BRNCH', 'MTG_CUST', 'MTG_PROD', 'REF_MTG_ACC_TP', 'REF_MTG_CCY']);
    expect(acc.columns.find((c) => c.pk)!.code).toBe('MTG_ACC_KEY');
    for (const m of model.mappings.filter((x) => x.target.includes('MTG_'))) {
      expect(m.sources.every((s) => s.table.includes('MTG_')), m.id).toBe(true);
      expect(m.sourceSql, m.id).not.toMatch(/\.(STG_|REF_|D_|F_)?(CUST|ACC|PROD|BRNCH|TXN|CARD|CCY|CNTRY)\b/);
    }
  });

  it('runs end to end in DuckDB with the same results in every copy', async () => {
    const db = await duckdb();
    const steps = await runModelTest(db, model, { batch: 1, loadTs: "TIMESTAMP '2026-01-01 10:00:00'" });
    expect(steps.filter((s) => !s.ok).map((s) => `${s.name}: ${s.message}`)).toEqual([]);
    const rows = Object.fromEntries(steps.filter((s) => s.kind === 'mapping').map((s) => [s.name, s.rows]));
    expect(Object.keys(rows).length).toBe(60);
    expect([rows.CORE_ACC_MERGE, rows.CORE_INSUR_ACC_MERGE, rows.CORE_MTG_ACC_MERGE, rows.CORE_LOAN_ACC_MERGE]).toEqual([6, 6, 6, 6]);
    expect([rows.MART_F_TXN_INC, rows.MART_F_INSUR_TXN_INC, rows.MART_F_MTG_TXN_INC, rows.MART_F_LOAN_TXN_INC]).toEqual([10, 10, 10, 10]);
    expect(steps.filter((s) => s.kind === 'check').length).toBe(8);
  });
});
