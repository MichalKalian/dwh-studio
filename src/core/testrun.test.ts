import { DuckDBInstance } from '@duckdb/node-api';
import { describe, expect, it } from 'vitest';
import { createCoreExample as createExampleModel } from './example.ts';
import { createContext, createTable, newUserColumn } from './tables.ts';
import { followTestData, parseCsv, sampleCsv, setTestData, testDataSql } from './testdata.ts';
import { defaultModel } from './testing.ts';
import { runModelTest, type SqlEngine } from './testrun.ts';
import type { Model } from './types.ts';
import { validateModel } from './validate.ts';
import { serializeModel } from './yamlio.ts';

function exampleModel(): Model {
  const files = serializeModel(defaultModel());
  return createExampleModel({ tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] });
}

async function duckdb(): Promise<SqlEngine> {
  const db = await (await DuckDBInstance.create(':memory:')).connect();
  return {
    run: async (sql) => {
      await db.run(sql);
    },
    query: async (sql) => {
      const r = await db.runAndReadAll(sql);
      return { columns: r.columnNames(), rows: r.getRowsJson().map((row) => row.map((v) => (v === null ? null : String(v)))) };
    },
  };
}

describe('test data', () => {
  const model = exampleModel();
  const table = (code: string) => model.tables.find((t) => t.code === code)!;

  it('parses CSV with quotes, both delimiters and blank lines', () => {
    expect(parseCsv('\uFEFFA;B\r\n1;"x;""y""\nz"\r\n\r\n;\n2;\n')).toEqual({
      header: ['A', 'B'],
      rows: [
        { line: 2, cells: ['1', 'x;"y"\nz'] },
        { line: 6, cells: ['2', ''] },
      ],
    });
    expect(parseCsv('A,B\n1,2').rows).toEqual([{ line: 2, cells: ['1', '2'] }]);
    expect(parseCsv('  ')).toEqual({ header: [], rows: [] });
  });

  it('builds a typed INSERT and fills technical columns by role', () => {
    const g = testDataSql(table('STG_CUST'), model, "cust_num,BIRTH_DT\nC1,1980-05-01\nO'Hara,\n");
    expect(g.problems).toEqual([]);
    expect(g.sql).toBe(
      "INSERT INTO STG.STG_CUST (CUST_NUM, BIRTH_DT, LOAD_TS, SRC_SYS_CD, BATCH_ID)\nVALUES\n" +
        "  ('C1', '1980-05-01', TIMESTAMP '2000-01-01 00:00:00', 'TEST', 0),\n  ('O''Hara', NULL, TIMESTAMP '2000-01-01 00:00:00', 'TEST', 0);",
    );
    // Typed columns are cast; a generated key is left to the database.
    const acc = testDataSql(table('ACC'), model, 'ACC_NUM,OPEN_DT,BAL_AMT,CUST_KEY,PROD_KEY,ACC_TP_KEY,CCY_KEY\nA1,2024-01-01,10.5,1,1,1,1\n');
    expect(acc.problems).toEqual([]);
    expect(acc.sql).toContain("('A1', CAST('2024-01-01' AS DATE), CAST('10.5' AS DECIMAL(18,2)), CAST('1' AS BIGINT),");
    expect(acc.sql).not.toContain('ACC_KEY');
  });

  it('reports unknown columns, ragged rows and missing mandatory columns', () => {
    const messages = (csv: string, code = 'STG_CUST') => testDataSql(table(code), model, csv).problems.map((p) => `${p.level}: ${p.message}`);
    expect(messages('CUST_NUM,NOPE\n1,2\n')).toEqual(['error: Sloupce NOPE v tabulce STG_CUST nejsou.']);
    expect(messages('CUST_NUM,EMAIL\n1\n')).toEqual(['error: Řádek 2 má 1 hodnot, hlavička má 2 sloupců.']);
    expect(messages('CUST_NUM\n')).toEqual(['warning: CSV má jen hlavičku, žádné řádky.']);
    expect(messages('FRST_NM\nJan\n', 'CUST')).toEqual(['warning: Povinný sloupec CUST_NUM v datech chybí.']);
    expect(validateModel({ ...model, testData: [{ table: 'STG_CUST', csv: 'X\n1\n' }, { table: 'GONE', csv: 'A\n1\n' }] }).map((i) => i.message)).toEqual(
      expect.arrayContaining(['Testovací data: Sloupce X v tabulce STG_CUST nejsou.', 'Testovací data jsou pro neexistující tabulku GONE.']),
    );
    // The example has no errors or warnings, only recommendations (missing descriptions and the like).
    expect(validateModel(model).filter((i) => i.level !== 'info')).toEqual([]);
  });

  it('offers a sample of the columns to fill in', () => {
    expect(sampleCsv(table('STG_CUST'), model).split('\n').slice(0, 2)).toEqual([
      'CUST_NUM,FRST_NM,LAST_NM,BIRTH_DT,EMAIL,CNTRY_CD',
      'Customer Number 1,First Name 1,Last Name 1,1,Email 1,1',
    ]);
    expect(sampleCsv(table('REF_CCY'), model)).toBe('CCY_CD,CCY_NM\nCurrency Code 1,Currency Name 1\nCurrency Code 2,Currency Name 2\nCurrency Code 3,Currency Name 3\n');
    expect(testDataSql(table('ACC'), model, sampleCsv(table('ACC'), model)).problems).toEqual([]);
  });

  it('follows renamed tables and columns and is removed with an empty text', () => {
    const stage = table('STG_CUST');
    const renamed = { ...stage, code: 'STG_CLNT', columns: stage.columns.map((c) => (c.code === 'EMAIL' ? { ...c, code: 'EMAIL_ADDR' } : c)) };
    const data = [{ table: 'STG_CUST', csv: 'CUST_NUM;EMAIL\r\n1;a@b.cz\r\n' }];
    expect(followTestData(data, [stage], [renamed])).toEqual([{ table: 'STG_CLNT', csv: 'CUST_NUM;EMAIL_ADDR\r\n1;a@b.cz\r\n' }]);
    expect(followTestData(data, [stage], [stage])).toBe(data);
    expect(setTestData(data, 'STG_CUST', ' ')).toEqual([]);
    expect(setTestData(data, 'A', 'X\n1').map((d) => d.table)).toEqual(['A', 'STG_CUST']);
  });
});

describe('test run in DuckDB', () => {
  it('builds the example model, loads test data and runs the mappings batch by batch', async () => {
    let model = exampleModel();
    const engine = await duckdb();
    const summary = (steps: Awaited<ReturnType<typeof runModelTest>>) => steps.map((s) => `${s.kind} ${s.name}: ${s.ok ? s.rows ?? 'ok' : s.message}`);

    const first = await runModelTest(engine, model, { batch: 1, loadTs: "TIMESTAMP '2026-01-01 10:00:00'" });
    expect(summary(first)).toEqual([
      'ddl Vytvoření 13 tabulek: ok',
      'data REF_CNTRY: 3',
      'data REF_CUST_SGMT: 2',
      'data STG_CUST: 3',
      'mapping CORE_CUST_MERGE: 3',
      'mapping HIST_CUST_H_SCD2: 3',
      'mapping MART_D_CUST_SCD2: 3',
      // Keys and foreign keys of every table that holds rows.
      'quality CUST: 3',
      'quality CUST_H: 3',
      'quality D_CUST: 3',
      'quality REF_CNTRY: 3',
      'quality REF_CUST_SGMT: 2',
    ]);
    expect((await engine.query('SELECT CNTRY_CD, CAST(VALID_FROM_DT AS VARCHAR), CAST(VALID_TO_DT AS VARCHAR) FROM REF.REF_CNTRY WHERE CNTRY_KEY = 1')).rows).toEqual([
      ['CZ', '2000-01-01', '9999-12-31'],
    ]);
    expect((await engine.query('SELECT CUST_NUM, EMAIL, CAST(BIRTH_DT AS VARCHAR), CNTRY_KEY FROM CORE.CUST ORDER BY 1')).rows).toEqual([
      ['C001', 'jan.novak@example.com', '1980-05-01', '1'],
      ['C002', 'eva.mala@example.com', '1992-11-23', '2'],
      ['C003', null, null, '3'],
    ]);

    // Second batch with a changed surname: staging is reloaded, reference keys stay, history gets a new version.
    model = { ...model, testData: setTestData(model.testData, 'STG_CUST', model.testData.find((d) => d.table === 'STG_CUST')!.csv.replace('Malá', 'Velká')) };
    const second = await runModelTest(engine, model, { batch: 2, loadTs: "TIMESTAMP '2026-01-02 10:00:00'" });
    expect(summary(second).filter((s) => !s.startsWith('quality'))).toEqual(['data STG_CUST: 3', 'mapping CORE_CUST_MERGE: 3', 'mapping HIST_CUST_H_SCD2: 4', 'mapping MART_D_CUST_SCD2: 4']);
    expect(summary(second).filter((s) => s.startsWith('quality'))).toEqual(['quality CUST: 3', 'quality CUST_H: 4', 'quality D_CUST: 4', 'quality REF_CNTRY: 3', 'quality REF_CUST_SGMT: 2']);
    expect((await engine.query('SELECT FULL_NM, CNTRY_NM, CURR_FLG FROM MART.D_CUST WHERE CUST_NUM = \'C002\' ORDER BY VALID_FROM_TS')).rows).toEqual([
      ['Eva Malá', 'Slovensko', 'false'],
      ['Eva Velká', 'Slovensko', 'true'],
    ]);

    // Batch 1 starts again from an empty database.
    expect(summary(await runModelTest(engine, model, { batch: 1, loadTs: 'CURRENT_TIMESTAMP' })).filter((s) => s.startsWith('mapping')).slice(-1)).toEqual(['mapping MART_D_CUST_SCD2: 3']);
  });

  it('reports failing steps and carries on', async () => {
    const base = exampleModel();
    const ctx = createContext(base);
    const extra = { ...createTable('Product Copy', 'stage', ctx), columns: [newUserColumn('Product Code', ctx), ...createTable('Product Copy', 'stage', ctx).columns] };
    const model: Model = {
      ...base,
      tables: [...base.tables, extra],
      testData: [...base.testData, { table: 'STG_CUST_X', csv: 'A\n1\n' }, { table: extra.code, csv: 'PROD_CD\n1\n' }, { table: 'CCC', csv: 'X\n' }].filter((d) => d.table !== 'CCC'),
      mappings: base.mappings.map((m) => (m.target === 'CUST' ? { ...m, sourceSql: 'SELECT * FROM STG.NOPE' } : m.target === 'D_CUST' ? { ...m, columns: [] } : m)),
    };
    const seen: string[] = [];
    const steps = await runModelTest(await duckdb(), model, { batch: 1, loadTs: 'CURRENT_TIMESTAMP', onStep: (s) => seen.push(s.name) });
    const failed = steps.filter((s) => !s.ok).map((s) => `${s.name}: ${s.message!.split('\n')[0]}`);
    expect(failed[0]).toBe('STG_CUST_X: Tabulka v modelu neexistuje.');
    expect(failed[1]).toMatch(/^CORE_CUST_MERGE: Catalog Error: Table with name NOPE does not exist/);
    expect(failed[2]).toBe('MART_D_CUST_SCD2: Žádný cílový sloupec nemá výraz.');
    expect(steps.find((s) => s.name === 'HIST_CUST_H_SCD2')).toMatchObject({ ok: true, rows: 0 });
    expect(steps.find((s) => s.name === extra.code)).toMatchObject({ ok: true, rows: 1 });
    expect(seen).toEqual(steps.map((s) => s.name));
  });
});
