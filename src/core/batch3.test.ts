import { DuckDBInstance } from '@duckdb/node-api';
import { describe, expect, it } from 'vitest';
import { modelChanges } from './compare.ts';
import { createCoreExample as createExampleModel } from './example.ts';
import { mappingColumnLineage, selectItems, tableColumnLineage } from './lineage.ts';
import { planReplace } from './replace.ts';
import { formatSql } from './sqlformat.ts';
import { loadSql } from './sqlgen.ts';
import { createContext, duplicateTable, newUserColumn } from './tables.ts';
import { expectationSql, setTestData } from './testdata.ts';
import { defaultModel } from './testing.ts';
import { runModelTest, type SqlEngine } from './testrun.ts';
import { SQL_DIALECTS, type Model, type Table } from './types.ts';
import { validateModel } from './validate.ts';
import { loadModel, serializeModel, type ModelStorage } from './yamlio.ts';

function exampleModel(): Model {
  const files = serializeModel(defaultModel());
  return createExampleModel({ tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] });
}
const table = (m: Model, code: string) => m.tables.find((t) => t.code === code)!;
const mappingOf = (m: Model, target: string) => m.mappings.find((x) => x.target === target)!;
const change = (m: Model, code: string, fn: (t: Table) => Table): Model => ({ ...m, tables: m.tables.map((t) => (t.code === code ? fn(t) : t)) });

async function duckdb(): Promise<SqlEngine & { rows(sql: string): Promise<(string | null)[][]> }> {
  const db = await (await DuckDBInstance.create(':memory:')).connect();
  const query = async (sql: string) => {
    const r = await db.runAndReadAll(sql);
    return { columns: r.columnNames(), rows: r.getRowsJson().map((row) => row.map((v) => (v === null ? null : String(v)))) };
  };
  return { run: async (sql) => void (await db.run(sql)), query, rows: async (sql) => (await query(sql)).rows };
}

describe('deletes in the source', () => {
  const base = exampleModel();
  const model: Model = { ...base, mappings: base.mappings.map((m) => ({ ...m, detectDeletes: true })) };

  it('generates the extra statements only where they make sense', () => {
    const merge = loadSql(mappingOf(model, 'CUST'), model);
    expect(merge.problems).toEqual([]);
    expect(merge.sql).toContain('OR T.DEL_FLG = TRUE\n) THEN UPDATE SET');
    expect(merge.sql).toContain('-- Záznamy, které ve zdroji už nejsou, se označí jako smazané\nUPDATE CORE.CUST\nSET\n  DEL_FLG = TRUE,\n  UPD_TS = {{LOAD_TS}},\n  BATCH_ID = {{BATCH_ID}}\nWHERE CORE.CUST.DEL_FLG = FALSE\n  AND NOT EXISTS (');
    expect(loadSql(mappingOf(model, 'CUST_H'), model).sql).toContain('-- Uzavření aktuálních verzí záznamů, které ve zdroji už nejsou');
    expect(loadSql(mappingOf(base, 'CUST'), base).sql).not.toContain('smazané');
    // A dimension has no deleted flag: its SCD2 closes versions, a merge into it could not mark anything.
    expect(loadSql({ ...mappingOf(model, 'D_CUST'), pattern: 'merge' }, model).problems.map((p) => p.message)).toEqual([
      'Detekce smazání potřebuje v tabulce D_CUST standardní sloupec s rolí „příznak smazání“ bez vlastního výrazu.',
    ]);
    expect(loadSql({ ...mappingOf(model, 'CUST'), pattern: 'incremental' }, model).problems.map((p) => p.message)).toEqual(['Detekce smazání se u vzoru Incremental (append) nepoužije.']);
    for (const d of SQL_DIALECTS) expect(loadSql({ ...mappingOf(model, 'CUST'), dialect: d.id }, model).sql, d.id).toContain('NOT EXISTS');
  });

  it('marks, closes and revives rows in DuckDB', async () => {
    const db = await duckdb();
    const run = async (m: Model, batch: number) => {
      const steps = await runModelTest(db, m, { batch, loadTs: `TIMESTAMP '2026-01-0${batch} 10:00:00'` });
      expect(steps.filter((s) => !s.ok)).toEqual([]);
    };
    await run(model, 1);
    // C002 disappears from the source.
    const without = { ...model, testData: setTestData(model.testData, 'STG_CUST', model.testData.find((d) => d.table === 'STG_CUST')!.csv.replace(/^C002.*\n/m, '')) };
    await run(without, 2);
    expect(await db.rows('SELECT CUST_NUM, DEL_FLG, BATCH_ID FROM CORE.CUST ORDER BY 1')).toEqual([
      ['C001', 'false', '1'],
      ['C002', 'true', '2'],
      ['C003', 'false', '1'],
    ]);
    // The history reads only rows that are not deleted, so the version of C002 is closed, not replaced.
    expect(await db.rows("SELECT CUST_NUM, CURR_FLG, CAST(VALID_TO_TS AS VARCHAR) FROM HIST.CUST_H WHERE CUST_NUM = 'C002'")).toEqual([['C002', 'false', '2026-01-02 10:00:00']]);
    expect(await db.rows("SELECT COUNT(*) FROM MART.D_CUST WHERE CURR_FLG AND CUST_NUM = 'C002'")).toEqual([['0']]);
    // …and comes back.
    await run(model, 3);
    expect(await db.rows("SELECT DEL_FLG, BATCH_ID FROM CORE.CUST WHERE CUST_NUM = 'C002'")).toEqual([['false', '3']]);
    expect(await db.rows("SELECT CURR_FLG FROM HIST.CUST_H WHERE CUST_NUM = 'C002' ORDER BY VALID_FROM_TS")).toEqual([['false'], ['true']]);
  });
});

describe('column lineage', () => {
  const model = exampleModel();

  it('reads the items of the outer select', () => {
    const items = selectItems("SELECT S.A, TRIM(S.B) AS B, S.C || ', ' || T.D AS CD, (SELECT MAX(x) FROM u) m, COUNT(*) FROM s S JOIN t T ON 1 = 1 -- FROM here");
    expect(Object.fromEntries(items)).toEqual({ A: 'S.A', B: 'TRIM(S.B)', CD: "S.C || '' || T.D", M: '(SELECT MAX(x) FROM u)' });
    expect(selectItems('SELECT a FROM t UNION SELECT a FROM u').size).toBe(0);
  });

  it('traces target columns to source columns through the Source SQL', () => {
    const lineage = mappingColumnLineage(mappingOf(model, 'CUST'), model);
    expect(lineage.get('FRST_NM')).toEqual([{ table: 'STG_CUST', column: 'FRST_NM' }]);
    expect(lineage.get('CNTRY_KEY')).toEqual([{ table: 'REF_CNTRY', column: 'CNTRY_KEY' }]);
    // FULL_NM is computed from two outputs of the query.
    expect(mappingColumnLineage(mappingOf(model, 'D_CUST'), model).get('FULL_NM')).toEqual([
      { table: 'CUST', column: 'FRST_NM' },
      { table: 'CUST', column: 'LAST_NM' },
    ]);
    expect(mappingColumnLineage({ ...mappingOf(model, 'CUST'), sourceSql: 'SELECT 1' }, model).size).toBe(0);
  });

  it('shows where a column comes from and where it goes', () => {
    const flows = tableColumnLineage(table(model, 'CUST'), model);
    const first = flows.find((f) => f.column === 'FRST_NM')!;
    expect(first.from).toEqual([{ table: 'STG_CUST', column: 'FRST_NM', mapping: 'CORE_CUST_MERGE' }]);
    expect(first.to).toEqual([
      { table: 'CUST_H', column: 'FRST_NM', mapping: 'HIST_CUST_H_SCD2' },
      { table: 'D_CUST', column: 'FULL_NM', mapping: 'MART_D_CUST_SCD2' },
    ]);
    expect(flows.find((f) => f.column === 'PIN')).toEqual({ column: 'PIN', from: [], to: [{ table: 'CUST_H', column: 'PIN', mapping: 'HIST_CUST_H_SCD2' }] });
    expect(tableColumnLineage(table(model, 'TXN'), model).every((f) => f.from.length === 0 && f.to.length === 0)).toBe(true);
  });
});

describe('expected results of the test', () => {
  const base = exampleModel();
  const expected = [{ table: 'D_CUST', csv: 'CUST_NUM;FULL_NM;CNTRY_NM;CURR_FLG\nC001;Jan Novák;Česko;true\nC002;Eva Malá;Slovensko;true\nC003;Hans Müller;Německo;true\n' }];

  it('compares typed values, not texts', () => {
    const sql = expectationSql(table(base, 'ACC'), base, 'ACC_NUM,BAL_AMT,OPEN_DT\nA1,10.5,2024-01-01\nA2,,\n')!;
    expect(sql.columns).toEqual(['ACC_NUM', 'BAL_AMT', 'OPEN_DT']);
    expect(sql.missing).toContain("(CAST('A1' AS VARCHAR(34)), CAST('10.5' AS DECIMAL(18,2)), CAST('2024-01-01' AS DATE)),\n  (CAST('A2' AS VARCHAR(34)), CAST(NULL AS DECIMAL(18,2)), CAST(NULL AS DATE))");
    expect(sql.missing).toContain('EXCEPT ALL\nSELECT ACC_NUM, BAL_AMT, OPEN_DT FROM CORE.ACC');
    expect(expectationSql(table(base, 'ACC'), base, 'NOPE\n1\n')!.problems[0].message).toBe('Sloupce NOPE v tabulce ACC nejsou.');
    expect(expectationSql(table(base, 'ACC'), base, ' ')).toBeUndefined();
  });

  it('passes when the mappings produce the expected rows and explains when they do not', async () => {
    const db = await duckdb();
    const ok = await runModelTest(db, { ...base, expected }, { batch: 1, loadTs: 'CURRENT_TIMESTAMP' });
    expect(ok.at(-1)).toMatchObject({ kind: 'check', name: 'D_CUST', ok: true, rows: 3 });

    const wrong = [{ table: 'D_CUST', csv: expected[0].csv.replace('Eva Malá', 'Eva Mala').replace(/^C003.*\n/m, '') }, { table: 'PROD', csv: 'PROD_CD\n' }, { table: 'GONE', csv: 'A\n1\n' }];
    const steps = await runModelTest(db, { ...base, expected: wrong }, { batch: 1, loadTs: 'CURRENT_TIMESTAMP' });
    const checks = steps.filter((s) => s.kind === 'check').map((s) => `${s.name}: ${s.ok ? 'ok' : s.message}`);
    expect(checks).toEqual([
      'D_CUST: Sloupce CUST_NUM, FULL_NM, CNTRY_NM, CURR_FLG. Chybí 1 očekávaných řádků: (C002, Eva Mala, Slovensko, true). Navíc 2 řádků: (C002, Eva Malá, Slovensko, true), (C003, Hans Müller, Německo, true).',
      // A header without rows expects an empty table.
      'PROD: ok',
      'GONE: Tabulka v modelu neexistuje.',
    ].map((x, i) => (i === 0 ? x : x)));
  });

  it('is saved next to the test data', async () => {
    const files = serializeModel({ ...base, expected });
    expect(files['testdata/D_CUST.expected.csv']).toBe(expected[0].csv);
    const storage: ModelStorage = {
      label: 't',
      read: async (p) => files[p],
      write: async () => {},
      remove: async () => {},
      list: async (dir, pattern = /\.ya?ml$/i) => Object.keys(files).filter((k) => k.startsWith(`${dir}/`) && pattern.test(k)).map((k) => k.slice(dir.length + 1)),
    };
    const { model } = await loadModel(storage);
    expect(model.expected).toEqual(expected);
    expect(model.testData.map((d) => d.table)).toEqual(['REF_CNTRY', 'REF_CUST_SGMT', 'STG_CUST']);
  });
});

describe('SQL formatting', () => {
  it('puts clauses and select items on their own lines', () => {
    expect(formatSql("select s.cust_num, trim(s.frst_nm) as frst_nm, case when s.x = 1 and s.y = 2 then 'a, b' else 'c' end as c from stg.stg_cust s left join ref.ref_cntry c on c.cntry_cd = s.cntry_cd and c.x > 1 where s.cust_num is not null and s.x between 1 and 5 or s.z in (1,2) order by 1")).toBe(
      [
        'SELECT',
        '  s.cust_num,',
        '  trim(s.frst_nm) AS frst_nm,',
        "  CASE WHEN s.x = 1 AND s.y = 2 THEN 'a, b' ELSE 'c' END AS c",
        'FROM stg.stg_cust s',
        'LEFT JOIN ref.ref_cntry c',
        '  ON c.cntry_cd = s.cntry_cd',
        '  AND c.x > 1',
        'WHERE s.cust_num IS NOT NULL',
        '  AND s.x BETWEEN 1 AND 5',
        '  OR s.z IN (1, 2)',
        'ORDER BY 1',
        '',
      ].join('\n'),
    );
  });

  it('indents subqueries and keeps comments and literals', () => {
    const sql = "with q as (select a, count(*) as n from t group by a) select q.a, (select max(x) from u where u.a = q.a) as m -- note\nfrom q where exists (select 1 from v) union all select 'select x from y', 2 from w";
    const formatted = formatSql(sql);
    expect(formatted).toContain('WITH q AS (\n  SELECT\n    a,\n    count(*) AS n\n  FROM t\n  GROUP BY a\n)\nSELECT\n  q.a,\n  (\n    SELECT\n      max(x)\n    FROM u\n    WHERE u.a = q.a\n  ) AS m -- note\nFROM q');
    expect(formatted).toContain("UNION ALL\nSELECT\n  'select x from y',\n  2\nFROM w\n");
  });

  it('is stable and never changes the meaning', () => {
    const model = exampleModel();
    for (const m of model.mappings) {
      const once = formatSql(m.sourceSql);
      expect(formatSql(once), m.id).toBe(once);
      // Only white space and the case of keywords differ.
      expect(once.replace(/\s+/g, '').toLowerCase(), m.id).toBe(m.sourceSql.replace(/\s+/g, '').toLowerCase());
    }
    expect(formatSql('select a::date, x.* from "My Table" x;')).toBe('SELECT\n  a::date,\n  x.*\nFROM "My Table" x;\n');
    expect(formatSql('  ')).toBe('  ');
  });

  it('gives SQL that still runs', async () => {
    const model = exampleModel();
    const formatted = { ...model, mappings: model.mappings.map((m) => ({ ...m, sourceSql: formatSql(m.sourceSql) })) };
    const steps = await runModelTest(await duckdb(), formatted, { batch: 1, loadTs: 'CURRENT_TIMESTAMP' });
    expect(steps.filter((s) => !s.ok)).toEqual([]);
  });
});

describe('comparison of model versions', () => {
  const v1 = exampleModel();
  const ctx = createContext(v1);

  it('is empty for the same model and lists changes by object', () => {
    expect(modelChanges(v1, v1)).toEqual([]);
    let v2 = change(v1, 'CUST', (t) => ({ ...t, descriptionCz: 'Klienti.', status: 'approved', areas: ['customer'], columns: [...t.columns.map((c) => (c.code === 'EMAIL' ? { ...c, descriptionEn: 'E-mail.' } : c)), newUserColumn('Opening Date', ctx)] }));
    v2 = {
      ...v2,
      mappings: [...v2.mappings.slice(1).map((m) => (m.target === 'D_CUST' ? { ...m, sourceSql: `${m.sourceSql}-- x`, detectDeletes: true, columns: m.columns.slice(1) } : m)), { ...v2.mappings[0], uid: 'n', id: 'STG_X_FULL', target: 'STG_CUST', pattern: 'full' }],
      areas: [...v2.areas.slice(1), { id: 'risk', name: 'Rizika' }],
      glossary: { terms: [...v2.glossary.terms.filter((t) => t.en !== 'Customer'), { en: 'Customer', abbr: 'CST' }, { en: 'Wallet', abbr: 'WLLT' }] },
      manifest: { ...v2.manifest, sqlDialect: 'oracle' },
    };
    const text = modelChanges(v1, v2).map((c) => `${c.group} · ${c.object}: ${c.text}`);
    expect(text).toEqual(
      expect.arrayContaining([
        'Tabulky · CUST: nový sloupec OPEN_DT string(100)',
        'Tabulky · CUST: změněný popis tabulky',
        'Tabulky · CUST: oblasti customer, account → customer',
        'Tabulky · CUST: stav – → approved',
        'Tabulky · CUST: změněný popis sloupců: EMAIL',
        'Mappingy · MART_D_CUST_SCD2: zapnutá detekce smazání',
        'Mappingy · MART_D_CUST_SCD2: změněné Source SQL',
        'Mappingy · MART_D_CUST_SCD2: změněné výrazy sloupců: CUST_NUM',
        'Mappingy · STG_X_FULL: nový mapping do STG_CUST',
        'Mappingy · CORE_CUST_MERGE: odebraný mapping',
        'Oblasti · risk: nová oblast „Rizika“',
        'Glosář · Customer: zkratka CUST → CST',
        'Glosář · Wallet: nový pojem Wallet = WLLT',
        'Nastavení · model: SQL dialekt snowflake → oracle',
      ]),
    );
    expect(text.some((t) => t.startsWith('Oblasti') && t.includes('odebraná oblast'))).toBe(true);
  });
});

describe('copy of a table and find and replace', () => {
  const model = exampleModel();
  const ctx = createContext(model);

  it('duplicates a table under a new name', () => {
    const copy = duplicateTable(table(model, 'CUST'), 'Customer Account', ctx);
    expect(copy).toMatchObject({ name: 'Customer Account', code: 'CUST_ACC', type: 'domain' });
    expect(copy.uid).not.toBe(table(model, 'CUST').uid);
    expect(copy.historizedTable).toBeUndefined();
    expect(copy.columns.map((c) => c.code).slice(0, 3)).toEqual(['CUST_ACC_KEY', 'CUST_NUM', 'FRST_NM']);
    expect(copy.relations.map((r) => r.name)).toEqual(['CUST_ACC_REF_CNTRY_FK', 'CUST_ACC_REF_CUST_SGMT_FK']);
    expect(validateModel({ ...model, tables: [...model.tables, copy] }).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('plans replacements per scope and regenerates codes of renamed objects', () => {
    const names = planReplace(model, { find: 'Email', replace: 'Email Address', scopes: ['names'] });
    expect(names.hits.map((h) => `${h.where}: ${h.before} → ${h.after}`)).toEqual([
      'CUST.EMAIL – název sloupce: Email → Email Address',
      'STG_CUST.EMAIL – název sloupce: Email → Email Address',
    ]);
    expect(names.tables.map((t) => `${t.code}:${t.columns.find((c) => c.name === 'Email Address')!.code}`)).toEqual(['CUST:EMAIL_ADDR', 'STG_CUST:EMAIL_ADDR']);

    const sql = planReplace(model, { find: 'cust_num', replace: 'CUSTOMER_NO', scopes: ['sql'], wholeWord: true });
    expect(sql.tables).toEqual([]);
    expect(sql.mappings).toHaveLength(3);
    expect(sql.mappings[0].sourceSql).toContain('S.CUSTOMER_NO,');
    expect(sql.hits.some((h) => h.where === 'CORE_CUST_MERGE – výraz CUST_NUM' && h.after === 'SRC.CUSTOMER_NO')).toBe(true);
    // String literals in SQL are not touched; case can be made to matter; descriptions are their own scope.
    expect(planReplace({ ...model, mappings: [{ ...model.mappings[0], sourceSql: "SELECT 'cust_num' AS X FROM T" }] }, { find: 'cust_num', replace: 'Y', scopes: ['sql'] }).mappings.every((m) => m.sourceSql.includes("'cust_num'"))).toBe(true);
    expect(planReplace(model, { find: 'cust_num', replace: 'X', scopes: ['sql'], matchCase: true }).hits).toEqual([]);
    const desc = planReplace(model, { find: 'banky', replace: 'pojišťovny', scopes: ['descriptions'] });
    expect(desc.hits.map((h) => h.where)).toEqual(['CUST – popis CZ', 'CUST_H – popis CZ', 'D_CUST – popis CZ', 'STG_CUST – popis CZ']);
    expect(planReplace(model, { find: '', replace: 'x', scopes: ['names', 'descriptions', 'sql'] }).hits).toEqual([]);
  });
});
