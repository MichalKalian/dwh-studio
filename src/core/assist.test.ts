import { DuckDBInstance } from '@duckdb/node-api';
import { describe, expect, it } from 'vitest';
import { draftDiffers, draftIsCurrent, draftKey, makeDraft, modelFromDraft, parseDraft } from './draft.ts';
import { createCoreExample as createExampleModel } from './example.ts';
import { mergeGlossary, parseGlossary, planGlossaryImport } from './glossaryio.ts';
import { addSelectItem, mapFromSource, matchByName, sourceColumns } from './mapsource.ts';
import { createMapping } from './mappings.ts';
import { migrationSql, suggestRenames } from './migration.ts';
import { saveTableType } from './rebuild.ts';
import { checkMappingSql, parseSqlError } from './sqlcheck.ts';
import { loadSql, modelDdl } from './sqlgen.ts';
import { createContext, findTableType, newUserColumn, updateTableHeader } from './tables.ts';
import { defaultModel } from './testing.ts';
import type { Model, Table } from './types.ts';
import { serializeModel } from './yamlio.ts';

function exampleModel(): Model {
  const files = serializeModel(defaultModel());
  return createExampleModel({ tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] });
}
const table = (m: Model, code: string) => m.tables.find((t) => t.code === code)!;
const change = (m: Model, code: string, fn: (t: Table) => Table): Model => ({ ...m, tables: m.tables.map((t) => (t.code === code ? fn(t) : t)) });

describe('change scripts', () => {
  const v1 = exampleModel();
  const ctx = createContext(v1);

  it('is empty for an unchanged model', () => {
    expect(migrationSql(v1, v1, 'postgres')).toEqual({ sql: '', problems: [], summary: [] });
    expect(suggestRenames(v1, v1)).toEqual([]);
  });

  it('adds, changes and removes columns', () => {
    const v2 = change(v1, 'PROD', (t) => ({
      ...t,
      columns: [
        ...t.columns.filter((c) => c.code !== 'PROD_NM').map((c) => (c.code === 'PROD_CD' ? { ...c, type: 'string(60)', nullable: true } : c)),
        { ...newUserColumn('Product Category', ctx), nullable: false },
        newUserColumn('Opening Date', ctx),
      ].map((c) => (c.code === 'OPEN_DT' ? { ...c, type: 'date' } : c)),
    }));
    const pg = migrationSql(v1, v2, 'postgres');
    expect(pg.summary).toEqual([
      'PROD: nový sloupec PROD_CAT string(100)',
      'PROD: nový sloupec OPEN_DT date',
      'PROD: změna typu PROD_CD string(30) → string(60)',
      'PROD: PROD_CD je nově nepovinný',
      'PROD: odebraný sloupec PROD_NM',
    ]);
    expect(pg.sql).toBe(
      [
        '-- Změnový skript modelu „Ukázkový model – banka“ · PostgreSQL',
        '',
        '-- Změny existujících tabulek',
        '',
        '-- CORE.PROD',
        'ALTER TABLE CORE.PROD ADD COLUMN PROD_CAT VARCHAR(100);',
        '-- PROD_CAT je v modelu NOT NULL: doplňte hodnoty stávajícím řádkům a pak spusťte:',
        '-- ALTER TABLE CORE.PROD ALTER COLUMN PROD_CAT SET NOT NULL;',
        'ALTER TABLE CORE.PROD ADD COLUMN OPEN_DT DATE;',
        'ALTER TABLE CORE.PROD ALTER COLUMN PROD_CD TYPE VARCHAR(60);',
        'ALTER TABLE CORE.PROD ALTER COLUMN PROD_CD DROP NOT NULL;',
        '',
        '-- Odebrané tabulky a sloupce: příkazy jsou zakomentované, mazání dat potvrďte ručně',
        '',
        '-- -- CORE.PROD: odebrané sloupce',
        '-- ALTER TABLE CORE.PROD DROP COLUMN PROD_NM;',
        '',
      ].join('\n'),
    );
    expect(migrationSql(v1, v2, 'postgres', { drops: true }).sql).toContain('\nALTER TABLE CORE.PROD DROP COLUMN PROD_NM;');
    const ora = migrationSql(v1, v2, 'oracle').sql;
    expect(ora).toContain('ALTER TABLE CORE.PROD ADD (PROD_CAT VARCHAR2(100 CHAR));');
    expect(ora).toContain('ALTER TABLE CORE.PROD MODIFY (PROD_CD VARCHAR2(60 CHAR));\nALTER TABLE CORE.PROD MODIFY (PROD_CD NULL);');
    const ms = migrationSql(v1, v2, 'mssql').sql;
    expect(ms).toContain('ALTER TABLE CORE.PROD ADD PROD_CAT NVARCHAR(100);');
    expect(ms).toContain('ALTER TABLE CORE.PROD ALTER COLUMN PROD_CD NVARCHAR(60) NULL;');
    expect(ms).not.toContain('DROP NOT NULL');
    expect(migrationSql(v1, v2, 'snowflake').sql).toContain('ALTER TABLE CORE.PROD ALTER COLUMN PROD_CD SET DATA TYPE VARCHAR(60);');
    // Databricks has one string type: a longer string is no change there.
    expect(migrationSql(v1, v2, 'databricks').summary).not.toContain('PROD: změna typu PROD_CD string(30) → string(60)');
  });

  it('creates new tables and drops removed ones only on request', () => {
    const extra = { ...table(v1, 'PROD'), uid: 'new', code: 'PROD_GRP', name: 'Product Group' };
    const v2 = { ...v1, tables: [...v1.tables.filter((t) => t.code !== 'TXN'), extra] };
    const m = migrationSql(v1, v2, 'postgres');
    expect(m.summary).toEqual(['Nová tabulka CORE.PROD_GRP', 'Odebraná tabulka CORE.TXN']);
    expect(m.sql).toContain('CREATE TABLE CORE.PROD_GRP (');
    expect(m.sql).toContain('\n-- DROP TABLE CORE.TXN;');
    expect(migrationSql(v1, v2, 'postgres', { drops: true }).sql).toContain('\nDROP TABLE CORE.TXN;');
  });

  it('treats confirmed renames as renames and suggests the likely ones', () => {
    // Renamed inside the app: the tables share their id, and so do the columns.
    const renamed = updateTableHeader(table(v1, 'PROD'), { name: 'Product Catalog' }, ctx);
    const v2 = change({ ...v1, tables: v1.tables.map((t) => (t.code === 'PROD' ? renamed : t)) }, renamed.code, (t) => ({
      ...t,
      columns: t.columns.map((c) => (c.code === 'PROD_NM' ? { ...c, name: 'Product Title', code: 'PROD_TITLE' } : c)),
    }));
    // Columns paired by id need no confirmation, so they are not among the suggestions.
    expect(suggestRenames(v1, v2)).toEqual([{ kind: 'table', from: 'PROD', to: 'PROD_CATALOG' }]);
    expect(migrationSql(v1, v2, 'postgres').sql).toContain('RENAME COLUMN PROD_NM TO PROD_TITLE;');

    // Models without ids (written by hand, say): the renames are suggested and have to be confirmed.
    const bare = (m: Model): Model => ({ ...m, tables: m.tables.map((t) => ({ ...t, columns: t.columns.map(({ id: _id, ...c }) => c) })) });
    const [b1, b2] = [bare(v1), bare(v2)];
    const suggested = suggestRenames(b1, b2);
    expect(suggested).toEqual(
      expect.arrayContaining([
        { kind: 'table', from: 'PROD', to: 'PROD_CATALOG' },
        { kind: 'column', table: 'PROD_CATALOG', from: 'PROD_KEY', to: 'PROD_CATALOG_KEY' },
        { kind: 'column', table: 'PROD_CATALOG', from: 'PROD_NM', to: 'PROD_TITLE' },
      ]),
    );
    const m = migrationSql(b1, b2, 'postgres', { renames: suggested });
    expect(m.sql).toContain('ALTER TABLE CORE.PROD RENAME TO PROD_CATALOG;\nALTER TABLE CORE.PROD_CATALOG RENAME COLUMN PROD_KEY TO PROD_CATALOG_KEY;\nALTER TABLE CORE.PROD_CATALOG RENAME COLUMN PROD_NM TO PROD_TITLE;');
    expect(m.sql).not.toContain('DROP');
    expect(m.sql).not.toContain('ADD COLUMN');
    expect(migrationSql(b1, b2, 'mssql', { renames: suggested }).sql).toContain("EXEC sp_rename 'CORE.PROD', 'PROD_CATALOG';\nEXEC sp_rename 'CORE.PROD_CATALOG.PROD_KEY', 'PROD_CATALOG_KEY', 'COLUMN';");
    // Without the confirmation of the column renames they are a drop and an add.
    const plain = migrationSql(b1, b2, 'postgres', { renames: suggested.filter((r) => r.kind === 'table') });
    expect(plain.summary).toEqual(expect.arrayContaining(['PROD_CATALOG: nový sloupec PROD_TITLE string(200)', 'PROD_CATALOG: odebraný sloupec PROD_NM']));

    // Tables that do not share an id (the table was deleted and created again): a similar one is suggested by its columns.
    const other = { ...v2, tables: v2.tables.map((t, i) => ({ ...t, uid: `o${i}` })) };
    expect(suggestRenames(v1, other).filter((r) => r.kind === 'table')).toEqual([{ kind: 'table', from: 'PROD', to: 'PROD_CATALOG' }]);
  });

  it('moves tables between schemas when the layer scheme changes', () => {
    const v2 = { ...v1, manifest: { ...v1.manifest, layerScheme: 'levels' } };
    expect(migrationSql(v1, v2, 'postgres').sql).toContain('ALTER TABLE CORE.CUST SET SCHEMA L1;');
    expect(migrationSql(v1, v2, 'snowflake').sql).toContain('ALTER TABLE CORE.CUST RENAME TO L1.CUST;');
    expect(migrationSql(v1, v2, 'mssql').sql).toContain('ALTER SCHEMA L1 TRANSFER CORE.CUST;');
    const ora = migrationSql(v1, v2, 'oracle');
    expect(ora.sql).toContain('-- Oracle SQL neumí přesunout tabulku do jiného schématu');
    expect(ora.problems.length).toBe(13);
  });

  it('gives the structure of the new model when run in DuckDB', async () => {
    const domain = findTableType(v1.standards, 'domain')!;
    // A realistic batch: a new mandatory column in a type, a changed column and a new table.
    let v2 = saveTableType(v1, { ...domain, mandatoryColumns: [...domain.mandatoryColumns, { name: 'Record Source', code: 'REC_SRC', type: 'string(50)', nullable: true, position: 'end' }] });
    v2 = change(v2, 'STG_CUST', (t) => ({ ...t, columns: t.columns.map((c) => (c.code === 'EMAIL' ? { ...c, code: 'EMAIL_ADDR', type: 'string(320)' } : c)) }));
    v2 = { ...v2, tables: [...v2.tables, { ...table(v2, 'PROD'), uid: 'grp', code: 'PROD_GRP', name: 'Product Group' }] };
    // The renamed column kept its id, so nothing has to be confirmed.
    const renames = suggestRenames(v1, v2);
    expect(renames).toEqual([]);

    const columns = async (ddl: string[]) => {
      const db = await (await DuckDBInstance.create(':memory:')).connect();
      for (const sql of ddl) await db.run(sql);
      const r = await db.runAndReadAll("SELECT table_schema || '.' || table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable FROM information_schema.columns ORDER BY table_schema, table_name, ordinal_position");
      return r.getRows().map((x) => String(x[0]));
    };
    const migration = migrationSql(v1, v2, 'duckdb', { renames, drops: true });
    expect(migration.problems).toEqual([]);
    const migrated = await columns([modelDdl(v1, 'duckdb', { schemas: true }).sql, migration.sql]);
    const fresh = await columns([modelDdl(v2, 'duckdb', { schemas: true }).sql]);
    // Added columns go to the end of an existing table, so the order may differ; the set must not.
    expect([...migrated].sort()).toEqual([...fresh].sort());
    expect(migrated).toContain('STG.STG_CUST.EMAIL_ADDR VARCHAR YES');
    expect(migrated).toContain('CORE.CUST.REC_SRC VARCHAR YES');
  });
});

describe('mapping from source columns', () => {
  const model = exampleModel();
  const cust = table(model, 'CUST');
  const empty = { ...createMapping(cust, model), sources: [{ table: 'STG_CUST', alias: 'S' }, { table: 'REF_CNTRY' }] };

  it('lists the columns of the sources with their aliases', () => {
    const cols = sourceColumns(empty, model);
    expect(cols[0]).toEqual({ table: 'STG_CUST', alias: 'S', column: 'CUST_NUM', name: 'Customer Number', type: 'string(20)' });
    expect(cols.find((c) => c.table === 'REF_CNTRY')!.alias).toBe('S2');
    expect(sourceColumns({ ...empty, sources: [{ table: 'EXTERNAL' }] }, model)).toEqual([]);
  });

  it('adds an item to the outer select only', () => {
    expect(addSelectItem('SELECT a,\n  b\nFROM t\nWHERE x', 'S.C AS D')).toBe('SELECT a,\n  b,\n  S.C AS D\nFROM t\nWHERE x');
    expect(addSelectItem("WITH q AS (SELECT 1 AS a FROM t)\nSELECT a, ' FROM ' AS s -- FROM here\nFROM q", 'q.b')).toBe("WITH q AS (SELECT 1 AS a FROM t)\nSELECT a, ' FROM ' AS s -- FROM here,\n  q.b\nFROM q".replace(' -- FROM here,\n  q.b', ' -- FROM here,\n  q.b'));
    expect(addSelectItem('SELECT (SELECT MAX(x) FROM u) AS m FROM t', 'S.C')).toBe('SELECT (SELECT MAX(x) FROM u) AS m,\n  S.C\nFROM t');
    expect(addSelectItem('SELECT\nFROM t S', 'S.A')).toBe('SELECT\n  S.A\nFROM t S');
    expect(addSelectItem('SELECT a FROM t UNION ALL SELECT a FROM u', 'S.C')).toBeUndefined();
    expect(addSelectItem('VALUES (1)', 'S.C')).toBeUndefined();
  });

  it('starts the Source SQL and maps columns matched by name', () => {
    const pairs = matchByName(empty, cust, model);
    expect(pairs.map((p) => `${p.target} ← ${p.source.alias}.${p.source.column}`)).toEqual([
      'CUST_NUM ← S.CUST_NUM',
      'FRST_NM ← S.FRST_NM',
      'LAST_NM ← S.LAST_NM',
      'BIRTH_DT ← S.BIRTH_DT',
      'EMAIL ← S.EMAIL',
      'CNTRY_KEY ← S2.CNTRY_KEY',
      'SRC_SYS_CD ← S.SRC_SYS_CD',
    ]);
    const { mapping, manual } = mapFromSource(empty, pairs, model);
    expect(manual).toEqual([]);
    expect(mapping.sourceSql).toBe(
      'SELECT\n  S.CUST_NUM,\n  S.FRST_NM,\n  S.LAST_NM,\n  S.BIRTH_DT,\n  S.EMAIL,\n  S2.CNTRY_KEY,\n  S.SRC_SYS_CD\nFROM STG.STG_CUST S\nLEFT JOIN REF.REF_CNTRY S2\n  ON 1 = 1 -- doplňte podmínku spojení\n',
    );
    expect(mapping.columns).toHaveLength(7);
    expect(mapping.columns[0]).toEqual({ target: 'CUST_NUM', expression: 'SRC.CUST_NUM' });
    expect(loadSql(mapping, { ...model, mappings: [mapping] }).problems).toEqual([]);
    // Everything is mapped now: nothing more to match.
    expect(matchByName(mapping, cust, model)).toEqual([]);
  });

  it('extends an existing query and reuses what it already returns', () => {
    const existing = model.mappings.find((m) => m.target === 'CUST')!;
    const pin = { table: 'STG_CUST', alias: 'S', column: 'CNTRY_CD', name: 'Country Code', type: 'string(2)' };
    const added = mapFromSource({ ...existing, columns: existing.columns.filter((c) => c.target !== 'EMAIL') }, [{ target: 'PIN', source: pin }, { target: 'EMAIL', source: { ...pin, column: 'EMAIL' } }], model);
    // PIN is new in the select list; EMAIL is already returned by the query, so only its expression is set.
    expect(added.mapping.sourceSql).toContain('  S.SRC_SYS_CD,\n  S.CNTRY_CD AS PIN\nFROM STG.STG_CUST S');
    expect(added.mapping.sourceSql.match(/EMAIL/g)).toHaveLength(2);
    expect(added.mapping.columns.slice(-2)).toEqual([{ target: 'PIN', expression: 'SRC.PIN' }, { target: 'EMAIL', expression: 'SRC.EMAIL' }]);
    const union = mapFromSource({ ...existing, sourceSql: 'SELECT 1 AS A FROM x UNION SELECT 2 FROM y' }, [{ target: 'PIN', source: pin }], model);
    expect(union.manual).toEqual(['PIN']);
    expect(union.mapping.sourceSql).toBe('SELECT 1 AS A FROM x UNION SELECT 2 FROM y');
  });
});

describe('draft of unsaved work', () => {
  const model = exampleModel();
  const snapshot = serializeModel(model, model.manifest.savedWith);

  it('keeps the unsaved model and brings it back', async () => {
    const edited = change(model, 'CUST', (t) => ({ ...t, descriptionCz: 'Klienti.' }));
    const draft = makeDraft(edited, snapshot, new Date('2026-11-26T10:00:00Z'));
    expect(draft).toMatchObject({ model: 'Ukázkový model – banka', savedAt: '2026-11-26T10:00:00.000Z' });
    expect(draftDiffers(draft, snapshot)).toBe(true);
    expect(draftIsCurrent(draft, snapshot)).toBe(true);
    const restored = await modelFromDraft(parseDraft(JSON.stringify(draft))!);
    expect(table(restored, 'CUST').descriptionCz).toBe('Klienti.');
    expect(serializeModel(restored, model.manifest.savedWith)).toEqual(draft.files);
  });

  it('is not offered when nothing differs, and notices a changed folder', () => {
    const draft = makeDraft(model, snapshot);
    expect(draftDiffers(draft, snapshot)).toBe(false);
    // Saving with another app version only changes the stamp in the manifest.
    expect(draftDiffers(draft, { ...snapshot, 'dwh-model.yaml': snapshot['dwh-model.yaml'].replace(/saved_with: .*/, 'saved_with: 9.9.9') })).toBe(false);
    expect(draftIsCurrent(draft, { ...snapshot, 'tables/CUST.yaml': 'changed in git' })).toBe(false);
    expect(draftKey('repo', 'Model')).toBe('draft:repo:Model');
    expect(parseDraft('not json')).toBeUndefined();
    expect(parseDraft('{"model":"x"}')).toBeUndefined();
    expect(parseDraft(null)).toBeUndefined();
  });
});

describe('glossary import', () => {
  const existing = [
    { en: 'Customer', abbr: 'CUST', domain: 'general' },
    { en: 'Account', abbr: 'ACC', domain: 'banking' },
  ];

  it('reads terms from pasted cells and CSV, with or without a header', () => {
    expect(parseGlossary('Wallet\twllt\tbanking\tDigital wallet\nLoyalty\tLYL\n\n\tX\n')).toEqual([
      { en: 'Wallet', abbr: 'WLLT', domain: 'banking', description: 'Digital wallet' },
      { en: 'Loyalty', abbr: 'LYL' },
    ]);
    expect(parseGlossary('Zkratka;Pojem;Popis\nWLLT;Wallet;"Peněženka; digitální"\n')).toEqual([{ en: 'Wallet', abbr: 'WLLT', description: 'Peněženka; digitální' }]);
    expect(parseGlossary('Customer Account,CUST_ACC')).toEqual([{ en: 'Customer Account', abbr: 'CUST_ACC' }]);
    expect(parseGlossary(' \n')).toEqual([]);
  });

  it('plans and merges an import', () => {
    const imported = parseGlossary('Customer\tCUST\nAccount\tACCT\nWallet\tWLLT\nClient\tCUST\nWallet\tW2\n');
    expect(planGlossaryImport(existing, imported).map((r) => `${r.term.en}: ${r.status}${r.detail ? ` (${r.detail})` : ''}`)).toEqual([
      'Customer: same',
      'Account: changed (ACC)',
      'Wallet: new',
      'Client: conflict (Customer)',
      'Wallet: duplicate',
    ]);
    const kept = mergeGlossary(existing, imported, false);
    expect(kept).toMatchObject({ added: 1, updated: 0, skipped: 3 });
    expect(kept.terms.map((t) => `${t.en}=${t.abbr}`)).toEqual(['Customer=CUST', 'Account=ACC', 'Wallet=WLLT']);
    expect(kept.terms[2].domain).toBe('general');
    const overwritten = mergeGlossary(existing, imported, true);
    expect(overwritten).toMatchObject({ added: 1, updated: 1, skipped: 2 });
    expect(overwritten.terms[1]).toMatchObject({ en: 'Account', abbr: 'ACCT', domain: 'banking' });
    expect(existing[1].abbr).toBe('ACC');
  });
});

describe('checking mapping SQL in DuckDB', () => {
  const model = exampleModel();
  const mapping = model.mappings.find((m) => m.target === 'CUST')!;
  const explainer = async () => {
    const db = await (await DuckDBInstance.create(':memory:')).connect();
    await db.run(modelDdl(model, 'duckdb', { schemas: true }).sql);
    return { query: async (sql: string) => ({ columns: [], rows: (await db.runAndReadAll(sql)).getRows().map(() => []) }) };
  };

  it('accepts valid SQL and points at the line of a mistake', async () => {
    const db = await explainer();
    expect(await checkMappingSql(db, mapping)).toEqual({ ok: true });
    expect(await checkMappingSql(db, { ...mapping, sourceSql: ' ' })).toEqual({ ok: true });
    const typo = await checkMappingSql(db, { ...mapping, sourceSql: mapping.sourceSql.replace('S.CUST_NUM,', 'S.CUST_NUMBER,') });
    expect(typo).toMatchObject({ ok: false, part: 'sql', line: 2 });
    expect(typo.message).toContain('does not have a column named "CUST_NUMBER"');
    expect(typo.message).not.toContain('LINE');
    const missing = await checkMappingSql(db, { ...mapping, sourceSql: 'SELECT 1 AS X\nFROM CORE.NOPE' });
    expect(missing).toMatchObject({ ok: false, part: 'sql' });
    expect(missing.message).toContain('Table with name NOPE does not exist');
    expect((await checkMappingSql(db, { ...mapping, sourceSql: 'SELECT FROM WHERE' })).ok).toBe(false);
  });

  it('checks the column expressions over the Source SQL', async () => {
    const db = await explainer();
    const bad = await checkMappingSql(db, { ...mapping, columns: [...mapping.columns, { target: 'PIN', expression: 'SRC.NO_SUCH_COLUMN' }] });
    expect(bad).toMatchObject({ ok: false, part: 'expressions' });
    expect(bad.message).toContain('NO_SUCH_COLUMN');
    expect(bad.line).toBeUndefined();
  });

  it('cleans the database message', () => {
    expect(parseSqlError(new Error('Binder Error: no column "X"\n\nCandidate bindings: "Y"\n\nLINE 3: SELECT X\n               ^'), 1)).toEqual({ message: 'Binder Error: no column "X" Candidate bindings: "Y"', line: 2 });
    expect(parseSqlError('Parser Error: syntax error', 1)).toEqual({ message: 'Parser Error: syntax error' });
  });
});
