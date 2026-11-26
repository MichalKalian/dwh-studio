import { DuckDBInstance } from '@duckdb/node-api';
import { describe, expect, it } from 'vitest';
import { createCoreExample } from './example.ts';
import { airflowDag, loadPlan, loadPlanJson, withoutSteps } from './loadplan.ts';
import { qualityChecks, qualityScript, qualitySummarySql, tableQualityChecks } from './quality.ts';
import { defaultModel } from './testing.ts';
import { runModelTest, type SqlEngine } from './testrun.ts';
import type { Model } from './types.ts';
import { validateModel } from './validate.ts';
import { serializeModel } from './yamlio.ts';

function exampleModel(): Model {
  const files = serializeModel(defaultModel());
  return createCoreExample({ tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] });
}

async function duckdb(): Promise<SqlEngine> {
  const db = await (await DuckDBInstance.create(':memory:')).connect();
  return {
    run: async (sql) => void (await db.run(sql)),
    query: async (sql) => {
      const r = await db.runAndReadAll(sql);
      return { columns: r.columnNames(), rows: r.getRowsJson().map((row) => row.map((v) => (v === null ? null : String(v)))) };
    },
  };
}

describe('load plan', () => {
  const model = exampleModel();

  it('orders the mappings, says what each waits for and what may run side by side', () => {
    const plan = loadPlan(model);
    expect(plan.steps.map((s) => `${s.order}/${s.stage} ${s.mapping} -> ${s.targetName} after [${s.dependsOn}] ext [${s.externalSources}] ${s.file}`)).toEqual([
      '1/1 CORE_CUST_MERGE -> CORE.CUST after [] ext [STG_CUST,REF_CNTRY] 01_CORE_CUST_MERGE.sql',
      '2/2 HIST_CUST_H_SCD2 -> HIST.CUST_H after [CORE_CUST_MERGE] ext [] 02_HIST_CUST_H_SCD2.sql',
      '3/2 MART_D_CUST_SCD2 -> MART.D_CUST after [CORE_CUST_MERGE] ext [REF_CNTRY,REF_CUST_SGMT] 03_MART_D_CUST_SCD2.sql',
    ]);
    expect(plan).toMatchObject({ stages: 2, cycles: [] });

    // Two loads of unrelated tables share a stage.
    const second = { ...model.mappings[0], id: 'CORE_PROD_MERGE', target: 'PROD', sources: [{ table: 'STG_PROD' }] };
    const wider = loadPlan({ ...model, mappings: [...model.mappings, second] });
    expect(wider.steps.filter((s) => s.stage === 1).map((s) => s.mapping)).toEqual(['CORE_CUST_MERGE', 'CORE_PROD_MERGE']);
    expect(wider.stages).toBe(2);
  });

  it('reports mappings that depend on each other in a circle', () => {
    const circular = { ...model, mappings: model.mappings.map((m) => (m.id === 'CORE_CUST_MERGE' ? { ...m, sources: [...m.sources, { table: 'D_CUST' }] } : m)) };
    const plan = loadPlan(circular);
    expect(plan.steps).toHaveLength(3);
    expect(plan.cycles).toEqual([{ mapping: 'MART_D_CUST_SCD2', before: 'CORE_CUST_MERGE' }]);
    expect(validateModel(circular).filter((i) => i.rule === 'mapping_cycle')).toMatchObject([{ level: 'warning', mapping: 'CORE_CUST_MERGE' }]);
    expect(validateModel(model).filter((i) => i.rule === 'mapping_cycle')).toEqual([]);
  });

  it('writes the plan as JSON and as an Airflow DAG', () => {
    const plan = loadPlan(model);
    const json = JSON.parse(loadPlanJson(plan, model, 'postgres'));
    expect(json.steps[1]).toEqual({ order: 2, stage: 2, mapping: 'HIST_CUST_H_SCD2', target: 'HIST.CUST_H', pattern: 'scd2', file: 'load/02_HIST_CUST_H_SCD2.sql', depends_on: ['CORE_CUST_MERGE'], external_sources: [] });
    expect(json.parameters.map((p: { placeholder: string }) => p.placeholder)).toEqual(['{{BATCH_ID}}', '{{LOAD_TS}}']);

    const dag = airflowDag(plan, model, 'postgres');
    expect(dag).toContain('with DAG(dag_id="ukazkovy_model_banka_load"');
    expect(dag).toContain('    ("HIST_CUST_H_SCD2", "02_HIST_CUST_H_SCD2.sql", ["CORE_CUST_MERGE"]),  # stage 2: HIST.CUST_H');
    expect(dag).toContain(`"{{LOAD_TS}}": "TIMESTAMP '{{ dag_run.start_date.strftime('%Y-%m-%d %H:%M:%S') }}'"`);
    expect(airflowDag(plan, model, 'mssql')).toContain(`"{{LOAD_TS}}": "CAST('{{ dag_run.start_date.strftime('%Y-%m-%d %H:%M:%S') }}' AS DATETIME2`);

    // A mapping that cannot be generated leaves the job definitions together with the dependencies on it.
    expect(withoutSteps(plan, (s) => s.mapping === 'HIST_CUST_H_SCD2').steps.map((s) => `${s.mapping} [${s.dependsOn}]`)).toEqual(['CORE_CUST_MERGE []', 'MART_D_CUST_SCD2 [CORE_CUST_MERGE]']);
    expect(withoutSteps(plan, (s) => s.mapping === 'CORE_CUST_MERGE').steps.map((s) => `${s.mapping} [${s.dependsOn}]`)).toEqual(['HIST_CUST_H_SCD2 []', 'MART_D_CUST_SCD2 []']);
  });
});

describe('data quality checks', () => {
  const model = exampleModel();
  const table = (code: string) => model.tables.find((t) => t.code === code)!;

  it('derives checks of keys and relations from the model', () => {
    expect(tableQualityChecks(table('CUST'), model, 'duckdb').map((c) => `${c.id}: ${c.title}`)).toEqual([
      'CUST_pk: Primární klíč (CUST_KEY) je unikátní',
      'CUST_bk: Business klíč (CUST_NUM) je unikátní',
      'CUST_fk_REF_CNTRY: Vazba (CNTRY_KEY) má řádek v REF_CNTRY',
      'CUST_fk_REF_CUST_SGMT: Vazba (CUST_SGMT_KEY) má řádek v REF_CUST_SGMT',
    ]);
    // A versioned table: one current version per business key; flags follow the dialect.
    const dim = tableQualityChecks(table('D_CUST'), model, 'duckdb').find((c) => c.kind === 'bk')!;
    expect(dim.title).toBe('Business klíč (CUST_NUM) má jen jednu aktuální verzi');
    expect(dim.sql).toBe('SELECT CUST_NUM, COUNT(*) AS ROW_CNT\nFROM MART.D_CUST\nWHERE CURR_FLG = TRUE\nGROUP BY CUST_NUM\nHAVING COUNT(*) > 1');
    expect(tableQualityChecks(table('D_CUST'), model, 'mssql').find((c) => c.kind === 'bk')!.sql).toContain('WHERE CURR_FLG = 1');
    // A reference table keeps its validity: the code is unique per valid-from date.
    expect(tableQualityChecks(table('REF_CNTRY'), model, 'duckdb').find((c) => c.kind === 'bk')!.sql).toContain('GROUP BY CNTRY_CD, VALID_FROM_DT');
    expect(tableQualityChecks(table('STG_CUST'), model, 'duckdb')).toEqual([]);

    const all = qualityChecks(model, 'duckdb');
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
    expect(qualityScript(all).match(/^-- \w+: /gm)).toHaveLength(all.length);
    expect(qualityScript([])).toBe('');
  });

  it('finds duplicate keys and orphans in DuckDB and reports them in the test run', async () => {
    const engine = await duckdb();
    const steps = await runModelTest(engine, model, { batch: 1, loadTs: "TIMESTAMP '2026-01-01 10:00:00'" });
    expect(steps.filter((s) => s.kind === 'quality').every((s) => s.ok)).toBe(true);

    const summary = async () => (await engine.query(qualitySummarySql(qualityChecks(model, 'duckdb')))).rows.filter((r) => r[2] !== '0').map((r) => r.join(' '));
    expect(await summary()).toEqual([]);
    await engine.run("UPDATE CORE.CUST SET CNTRY_KEY = 999 WHERE CUST_NUM = 'C001'; UPDATE CORE.CUST SET CUST_NUM = 'C003' WHERE CUST_NUM = 'C002';");
    await engine.run('INSERT INTO MART.D_CUST SELECT * REPLACE (CUST_KEY + 100 AS CUST_KEY) FROM MART.D_CUST WHERE CUST_NUM = \'C001\';');
    expect(await summary()).toEqual(['CUST_bk CUST 1', 'CUST_fk_REF_CNTRY CUST 1', 'D_CUST_bk D_CUST 1']);
    expect((await engine.query(tableQualityChecks(table('CUST'), model, 'duckdb')[2].sql)).rows).toEqual([['999', '1']]);
  });

  it('fails the step of a table whose test data break a key', async () => {
    const data = model.testData.find((d) => d.table === 'REF_CUST_SGMT')!;
    // The same segment code twice.
    const broken = { ...model, testData: model.testData.map((d) => (d === data ? { ...d, csv: `${d.csv}RET,Retail znovu\n` } : d)) };
    const step = (await runModelTest(await duckdb(), broken, { batch: 1, loadTs: "TIMESTAMP '2026-01-01 10:00:00'" })).find((s) => s.kind === 'quality' && s.name === 'REF_CUST_SGMT')!;
    expect(step.ok).toBe(false);
    expect(step.message).toMatch(/^Business klíč \(CUST_SGMT_CD\) je unikátní v rámci platnosti od: neplatí pro 1 klíč, např\. \(.+\)\.$/);
    expect(step.sql).toContain('GROUP BY CUST_SGMT_CD, VALID_FROM_DT');
  });
});
