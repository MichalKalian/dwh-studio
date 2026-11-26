import { describe, expect, it } from 'vitest';
import { columnsCsv, modelDocHtml, tablesCsv } from './docs.ts';
import { createCoreExample as createExampleModel } from './example.ts';
import { generatedSqlFiles, syncGeneratedSql } from './outputs.ts';
import { defaultModel } from './testing.ts';
import type { Model } from './types.ts';
import { serializeModel, type ModelStorage } from './yamlio.ts';

function exampleModel(): Model {
  const files = serializeModel(defaultModel());
  return createExampleModel({ tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] });
}

function memory(): ModelStorage & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    label: 'memory',
    files,
    read: async (p) => files.get(p),
    write: async (p, c) => void files.set(p, c),
    remove: async (p) => void files.delete(p),
    list: async (dir, pattern = /\.ya?ml$/i) => [...files.keys()].filter((k) => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes('/') && pattern.test(k)).map((k) => k.slice(dir.length + 1)),
  };
}

describe('documentation', () => {
  const model = exampleModel();

  it('describes every table with columns, relations and loads', () => {
    const html = modelDocHtml(model);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<title>Ukázkový model – banka – dokumentace modelu</title>');
    expect(html.match(/<section class="table"/g)).toHaveLength(13);
    expect(html).toContain('<h3><span class="code">CORE.CUST</span> – Customer</h3>');
    expect(html).toContain('<p>Bank customers.</p><p>Zákazníci banky.</p>');
    expect(html).toContain('<td class="code">CUST_NUM</td><td>Customer Number</td><td class="code">string(20)</td><td class="flag">BK</td><td>NOT NULL</td>');
    expect(html).toContain('<td class="code">CNTRY_KEY</td><td>Country Key</td><td class="code">bigint</td><td class="flag">FK</td>');
    expect(html).toContain('<li><a href="#t-REF_CNTRY" class="code">REF_CNTRY</a> <span class="muted">(N:1; CNTRY_KEY → CNTRY_KEY)</span></li>');
    expect(html).toContain('<span class="code">CORE_CUST_MERGE</span> · Merge / SCD1 · zdroje: <a href="#t-STG_CUST" class="code">STG_CUST</a>, <a href="#t-REF_CNTRY" class="code">REF_CNTRY</a>');
    expect(html).toContain('<h4>Plní tabulky</h4><p><a href="#t-CUST_H" class="code">CUST_H</a>, <a href="#t-D_CUST" class="code">D_CUST</a></p>');
    expect(html).toContain('LEFT JOIN REF.REF_CNTRY C');
    // Layers in their order, each table once.
    expect(html.indexOf('<h2>STG – Staging</h2>')).toBeLessThan(html.indexOf('<h2>CORE – Core</h2>'));
    expect(html).not.toContain('<h2>Glosář</h2>');
  });

  it('escapes text and follows the options', () => {
    const odd = { ...model, manifest: { ...model.manifest, name: 'A <b> & "C"' }, tables: model.tables.map((t) => (t.code === 'CUST' ? { ...t, descriptionEn: '1 < 2 & <script>' } : t)) };
    const html = modelDocHtml(odd, { sql: false, glossary: true });
    expect(html).toContain('<h1>A &lt;b&gt; &amp; &quot;C&quot;</h1>');
    expect(html).toContain('<p>1 &lt; 2 &amp; &lt;script&gt;</p>');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<pre>');
    expect(html).toContain('<h2>Glosář</h2>');
    // The scheme decides the chapters.
    expect(modelDocHtml({ ...model, manifest: { ...model.manifest, layerScheme: 'levels' } })).toContain('<h3><span class="code">L1.CUST</span> – Customer</h3>');
  });

  it('exports the dictionary as CSV for a spreadsheet', () => {
    const columns = columnsCsv(model).split('\r\n');
    expect(columns[0]).toBe('﻿Vrstva;Schéma;Tabulka;Název tabulky;Typ tabulky;Pořadí;Sloupec;Název sloupce;Datový typ;PK;BK;FK na;NOT NULL;Popis EN;Popis CZ');
    expect(columns).toContain('CORE;CORE;CUST;Customer;Doménová tabulka;2;CUST_NUM;Customer Number;string(20);;BK;;NOT NULL;;');
    expect(columns).toContain('CORE;CORE;CUST;Customer;Doménová tabulka;8;CNTRY_KEY;Country Key;bigint;;;REF_CNTRY.CNTRY_KEY;;;');
    expect(columns.length - 2).toBe(model.tables.reduce((n, t) => n + t.columns.length, 0));
    const tables = tablesCsv(model).split('\r\n');
    expect(tables).toContain('CORE;CORE;CUST;Customer;Doménová tabulka;"Zákazník, Účty";14;Bank customers.;Zákazníci banky.;CORE_CUST_MERGE (Merge / SCD1);"STG_CUST, REF_CNTRY"'.replace('"Zákazník, Účty"', 'Zákazník, Účty').replace('"STG_CUST, REF_CNTRY"', 'STG_CUST, REF_CNTRY'));
  });
});

describe('generated SQL in the model folder', () => {
  const model = exampleModel();

  it('lists one file per table and per mapping in load order', () => {
    const files = generatedSqlFiles(model, 'snowflake', { schemas: true, foreignKeys: true });
    const names = Object.keys(files).sort();
    expect(names.filter((n) => n.includes('/load/'))).toEqual([
      'generated/snowflake/load/01_CORE_CUST_MERGE.sql',
      'generated/snowflake/load/02_HIST_CUST_H_SCD2.sql',
      'generated/snowflake/load/03_MART_D_CUST_SCD2.sql',
    ]);
    expect(names.filter((n) => n.includes('/ddl/'))).toHaveLength(15);
    expect(files['generated/snowflake/ddl/CUST.sql']).toContain('CREATE TABLE CORE.CUST (');
    expect(files['generated/snowflake/ddl/_schemas.sql']).toContain('CREATE SCHEMA IF NOT EXISTS CORE;');
    expect(files['generated/snowflake/ddl/CUST.sql']).not.toContain('COMMENT ON');
    expect(generatedSqlFiles(model, 'snowflake', { comments: 'cz' })['generated/snowflake/ddl/CUST.sql']).toContain("COMMENT ON TABLE CORE.CUST IS '");
    expect(files['generated/snowflake/ddl/_schemas.sql']).not.toContain('CREATE TABLE');
    expect(files['generated/snowflake/ddl/_foreign_keys.sql']).toContain('ALTER TABLE CORE.CUST ADD CONSTRAINT');
    expect(files['generated/snowflake/load/01_CORE_CUST_MERGE.sql']).toContain('MERGE INTO CORE.CUST T');
    expect(Object.keys(generatedSqlFiles(model, 'oracle')).every((n) => n.startsWith('generated/oracle/'))).toBe(true);
    expect(generatedSqlFiles(model, 'snowflake')['generated/snowflake/ddl/_schemas.sql']).toBeUndefined();
  });

  it('writes only what changed and removes files of deleted objects', async () => {
    const storage = memory();
    const files = generatedSqlFiles(model, 'snowflake');
    const first = await syncGeneratedSql(storage, 'snowflake', files);
    expect(first).toMatchObject({ removed: [], unchanged: 0 });
    expect(first.written).toHaveLength(31);
    expect(await syncGeneratedSql(storage, 'snowflake', files)).toEqual({ written: [], removed: [], unchanged: 31 });

    // A note kept by hand next to the generated files and another dialect are left alone.
    storage.files.set('generated/snowflake/README.md', 'notes');
    storage.files.set('generated/oracle/ddl/CUST.sql', 'old');
    const smaller = { ...model, tables: model.tables.filter((t) => t.code !== 'PROD'), mappings: model.mappings.slice(0, 1).map((m) => ({ ...m, id: 'CORE_CUST_FULL', pattern: 'full' as const })) };
    const second = await syncGeneratedSql(storage, 'snowflake', generatedSqlFiles(smaller, 'snowflake'));
    expect(second.removed.sort()).toEqual([
      'generated/snowflake/ddl/PROD.sql',
      'generated/snowflake/load/01_CORE_CUST_MERGE.sql',
      'generated/snowflake/load/02_HIST_CUST_H_SCD2.sql',
      'generated/snowflake/load/03_MART_D_CUST_SCD2.sql',
      'generated/snowflake/tests/PROD.sql',
    ]);
    // The job definitions follow the mappings; ACC lost its relation to PROD and with it one check.
    expect(second.written).toEqual([
      'generated/snowflake/load/01_CORE_CUST_FULL.sql',
      'generated/snowflake/orchestration/load_plan.json',
      'generated/snowflake/orchestration/airflow_dag.py',
      'generated/snowflake/tests/ACC.sql',
      'generated/snowflake/tests/_summary.sql',
    ]);
    expect(storage.files.has('generated/snowflake/README.md') && storage.files.get('generated/oracle/ddl/CUST.sql') === 'old').toBe(true);
  });
});
