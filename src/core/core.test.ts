import { describe, expect, it } from 'vitest';
import { GlossaryIndex, splitWords } from './codegen.ts';
import {
  columnRenames,
  createMapping,
  detectSources,
  followTableChanges,
  prefillExpressions,
  setExpression,
  sourceSqlSkeleton,
} from './mappings.ts';
import { createExampleModel } from './example.ts';
import type { Mapping } from './types.ts';
import { createContext, createTable, generateHistorized, newUserColumn, regenerateColumnCodes, updateTableHeader } from './tables.ts';
import { defaultModel } from './testing.ts';
import { validateModel } from './validate.ts';
import { compareVersions, checkForUpdate } from './version.ts';
import { ModelFormatError, loadModel, saveModel, serializeModel, type ModelStorage } from './yamlio.ts';

const naming = { separator: '_', maxLength: 30 };

describe('glossary code generation', () => {
  const index = new GlossaryIndex({
    terms: [
      { en: 'Customer', abbr: 'CUST' },
      { en: 'Account', abbr: 'ACC' },
      { en: 'Account Number', abbr: 'ACC_NUM' },
      { en: 'Opening', abbr: 'OPEN' },
      { en: 'Date', abbr: 'DT' },
      { en: 'Category', abbr: 'CAT' },
    ],
  });

  it('splits camelCase, spaces and underscores', () => {
    expect(splitWords('customerAccount  opening_date')).toEqual(['customer', 'account', 'opening', 'date']);
  });

  it('translates words and prefers the longest multi-word term', () => {
    expect(index.generate('Customer Account Number', naming).code).toBe('CUST_ACC_NUM');
    expect(index.generate('Account Opening Date', naming).code).toBe('ACC_OPEN_DT');
  });

  it('handles plurals', () => {
    expect(index.generate('Customer Accounts', naming).code).toBe('CUST_ACC');
    expect(index.generate('Categories', naming).code).toBe('CAT');
  });

  it('reports unknown words and overly long codes', () => {
    const r = index.generate('Customer Wallet', { separator: '_', maxLength: 6 });
    expect(r.code).toBe('CUST_WALLET');
    expect(r.unknownWords).toEqual(['wallet']);
    expect(r.tooLong).toBe(true);
  });
});

describe('default glossary', () => {
  it('has unique English terms and abbreviations', () => {
    const { terms } = defaultModel().glossary;
    expect(terms.length).toBeGreaterThan(300);
    const en = terms.map((t) => t.en.toLowerCase());
    const abbr = terms.map((t) => t.abbr);
    expect(new Set(en).size).toBe(en.length);
    expect(new Set(abbr).size).toBe(abbr.length);
    expect(terms.every((t) => typeof t.en === 'string' && typeof t.abbr === 'string')).toBe(true);
  });
});

describe('tables', () => {
  const model = defaultModel();
  const ctx = createContext(model);

  it('creates a domain table with surrogate key and audit columns', () => {
    const t = createTable('Customer Account', 'domain', ctx);
    expect(t.code).toBe('CUST_ACC');
    const codes = t.columns.map((c) => c.code);
    expect(codes[0]).toBe('CUST_ACC_KEY');
    expect(t.columns[0].pk).toBe(true);
    expect(codes).toEqual(expect.arrayContaining(['SRC_SYS_CD', 'INS_TS', 'UPD_TS', 'BATCH_ID', 'DEL_FLG']));
  });

  it('applies type prefixes', () => {
    expect(createTable('Customer', 'stage', ctx).code).toBe('STG_CUST');
    expect(createTable('Currency', 'reference', ctx).columns.map((c) => c.code).slice(0, 3)).toEqual([
      'CCY_KEY',
      'CCY_CD',
      'CCY_NM',
    ]);
    expect(createTable('Customer', 'dimension', ctx).code).toBe('D_CUST');
  });

  it('keeps user columns between standard ones when the type changes', () => {
    let t = createTable('Customer', 'domain', ctx);
    t = { ...t, columns: [...t.columns, newUserColumn('Birth Date', ctx)] };
    t = updateTableHeader(t, { type: 'stage' }, ctx);
    expect(t.code).toBe('STG_CUST');
    expect(t.columns.map((c) => c.code)).toEqual(['BIRTH_DT', 'LOAD_TS', 'SRC_SYS_CD', 'BATCH_ID']);
  });

  it('regenerates codes on rename unless locked', () => {
    let t = createTable('Customer', 'domain', ctx);
    t = updateTableHeader(t, { name: 'Client' }, ctx);
    expect(t.code).toBe('CLNT');
    expect(t.columns[0].code).toBe('CLNT_KEY');
    t = updateTableHeader(t, { code: 'MY_CLIENT' }, ctx);
    t = updateTableHeader(t, { name: 'Customer' }, ctx);
    expect(t.code).toBe('MY_CLIENT');
  });

  it('regenerates user column codes but keeps locked ones', () => {
    const t = createTable('Customer', 'domain', ctx);
    const cols = [{ ...newUserColumn('Birth Date', ctx), name: 'Death Date' }, { ...newUserColumn('Email', ctx), code: 'MAIL', codeLocked: true }];
    const r = regenerateColumnCodes({ ...t, columns: [...t.columns, ...cols] }, ctx);
    expect(r.columns.map((c) => c.code)).toContain('DEATH_DT');
    expect(r.columns.map((c) => c.code)).toContain('MAIL');
  });

  it('generates and refreshes a historized table', () => {
    let customer = createTable('Customer', 'domain', ctx, ['crm']);
    customer = { ...customer, columns: [...customer.columns, newUserColumn('Full Name', ctx)] };
    const { source, historized } = generateHistorized(customer, ctx);
    expect(source.historizedTable).toBe('CUST_H');
    expect(historized.code).toBe('CUST_H');
    expect(historized.name).toBe('Customer History');
    expect(historized.historizes).toBe('CUST');
    expect(historized.areas).toEqual(['crm']);
    expect(historized.columns.map((c) => c.code)).toEqual([
      'CUST_KEY',
      'VALID_FROM_TS',
      'FULL_NM',
      'VALID_TO_TS',
      'CURR_FLG',
      'REC_HASH',
      'SRC_SYS_CD',
      'INS_TS',
      'BATCH_ID',
    ]);
    expect(historized.relations[0]).toMatchObject({ to: 'CUST', columns: [{ from: 'CUST_KEY', to: 'CUST_KEY' }] });

    // Adding a column to the domain table propagates on refresh, own columns survive.
    const extra = { ...historized, columns: [...historized.columns, { ...newUserColumn('Comment', ctx) }] };
    const changed = { ...source, columns: [...source.columns, newUserColumn('Email', ctx)] };
    const refreshed = generateHistorized(changed, ctx, extra).historized;
    expect(refreshed.columns.map((c) => c.code)).toEqual(expect.arrayContaining(['FULL_NM', 'EMAIL', 'CMNT']));
    expect(refreshed.relations).toHaveLength(1);
  });

  it('refuses to historize unsupported types', () => {
    expect(() => generateHistorized(createTable('Customer', 'stage', ctx), ctx)).toThrow();
  });
});

describe('validation', () => {
  it('reports duplicates, unknown words and broken relations', () => {
    const model = defaultModel();
    const ctx = createContext(model);
    const a = createTable('Customer', 'domain', ctx);
    const b = createTable('Customer', 'domain', ctx);
    const c = { ...createTable('Zorglub', 'domain', ctx), relations: [{ to: 'NOPE', columns: [], cardinality: 'N:1' as const }] };
    const issues = validateModel({ ...model, tables: [a, b, c] });
    const text = issues.map((i) => i.message).join('\n');
    expect(text).toContain('použit vícekrát');
    expect(text).toContain('zorglub');
    expect(text).toContain('NOPE');
  });
});

class MemoryStorage implements ModelStorage {
  label = 'memory';
  files = new Map<string, string>();
  async read(p: string) {
    return this.files.get(p);
  }
  async write(p: string, c: string) {
    this.files.set(p, c);
  }
  async remove(p: string) {
    this.files.delete(p);
  }
  async list(dir: string, pattern = /\.ya?ml$/i) {
    return [...this.files.keys()].filter((k) => k.startsWith(`${dir}/`) && pattern.test(k)).map((k) => k.slice(dir.length + 1));
  }
}

describe('yaml round trip', () => {
  it('saves one file per object and loads the same model back', async () => {
    const model = defaultModel();
    const ctx = createContext(model);
    const cust = createTable('Customer', 'domain', ctx, ['general']);
    const { source, historized } = generateHistorized(cust, ctx);
    const sql = "SELECT\n  S.CUST_NUM, -- business key\n  'a: b' AS X\nFROM STG.STG_CUST S\n";
    const mapping: Mapping = {
      ...createMapping(source, model),
      dialect: 'oracle',
      sources: [{ table: 'STG_CUST', alias: 'S' }],
      columns: [{ target: 'CUST_KEY', expression: 'SRC.CUST_NUM' }, { target: 'EMPTY', expression: ' ' }],
      sourceSql: sql,
    };
    const csv = 'CUST_KEY;SRC_SYS_CD\n1;"A;B"\n';
    const m = { ...model, tables: [source, historized], mappings: [mapping], testData: [{ table: 'CUST', csv }] };
    const storage = new MemoryStorage();
    const snapshot = await saveModel(storage, m, {}, '0.1.0');
    expect([...storage.files.keys()].sort()).toEqual([
      'areas/general.yaml',
      'dwh-model.yaml',
      'glossary/glossary.yaml',
      'mappings/CUST.yaml',
      'standards/table-types.yaml',
      'tables/CUST.yaml',
      'tables/CUST_H.yaml',
      'testdata/CUST.csv',
    ]);
    expect(storage.files.get('dwh-model.yaml')).toContain('format_version: 4');
    expect(storage.files.get('tables/CUST.yaml')).toContain('historized_table: CUST_H');

    const loaded = await loadModel(storage);
    const strip = (ts: typeof m.tables) => ts.map(({ uid: _uid, ...rest }) => rest);
    expect(strip(loaded.model.tables)).toEqual(strip(m.tables));
    expect(loaded.model.standards).toEqual(m.standards);
    const { uid: _uid, ...loadedMapping } = loaded.model.mappings[0];
    expect(loadedMapping).toEqual({
      id: 'CUST',
      target: 'CUST',
      pattern: 'merge',
      dialect: 'oracle',
      description: undefined,
      sources: [{ table: 'STG_CUST', alias: 'S' }],
      columns: [{ target: 'CUST_KEY', expression: 'SRC.CUST_NUM' }],
      sourceSql: sql,
    });
    expect(loaded.model.testData).toEqual([{ table: 'CUST', csv }]);
    expect(storage.files.get('testdata/CUST.csv')).toBe(csv);
    // SQL is stored as a readable block, not as one escaped line.
    expect(storage.files.get('mappings/CUST.yaml')).toContain('source_sql: |\n  SELECT\n');
    expect(loaded.model.glossary.terms.length).toBe(m.glossary.terms.length);

    // Deleting a table removes its file; unchanged files are not rewritten.
    storage.files.set('glossary/glossary.yaml', storage.files.get('glossary/glossary.yaml')!);
    await saveModel(storage, { ...m, tables: [source], testData: [] }, snapshot);
    expect(storage.files.has('tables/CUST_H.yaml')).toBe(false);
    expect(storage.files.has('testdata/CUST.csv')).toBe(false);
  });

  it('refuses a model saved in a newer format', async () => {
    const storage = new MemoryStorage();
    storage.files.set('dwh-model.yaml', 'name: X\nformat_version: 99\n');
    await expect(loadModel(storage)).rejects.toBeInstanceOf(ModelFormatError);
  });

  it('serializes keys in snake_case', () => {
    const files = serializeModel(defaultModel());
    expect(files['standards/table-types.yaml']).toContain('mandatory_columns:');
    expect(files['dwh-model.yaml']).toContain('sql_dialect: snowflake');
  });
});

describe('update check', () => {
  it('compares versions', () => {
    expect(compareVersions('v0.2.0', '0.1.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0', '1.0.1')).toBeLessThan(0);
  });

  it('returns a newer release and ignores errors', async () => {
    const ok = (async () =>
      new Response(JSON.stringify({ tag_name: 'v0.3.0', name: 'Mappingy', body: '- novinka', html_url: 'https://x' }))) as typeof fetch;
    expect(await checkForUpdate('0.1.0', ok)).toMatchObject({ version: '0.3.0', notes: '- novinka' });
    expect(await checkForUpdate('0.3.0', ok)).toBeUndefined();
    const fail = (async () => {
      throw new Error('offline');
    }) as typeof fetch;
    expect(await checkForUpdate('0.1.0', fail)).toBeUndefined();
  });
});

describe('rename propagation', () => {
  it('renames foreign keys in child tables when a parent key changes', async () => {
    const { renameKeyReferences } = await import('./tables.ts');
    const model = defaultModel();
    const ctx = createContext(model);
    const cust = createTable('Customer', 'domain', ctx);
    let acc = createTable('Account', 'domain', ctx);
    acc = {
      ...acc,
      columns: [...acc.columns, { name: 'Customer Key', code: 'CUST_KEY', codeLocked: true, type: 'bigint', origin: 'user' }],
      relations: [{ to: 'CUST', columns: [{ from: 'CUST_KEY', to: 'CUST_KEY' }], cardinality: 'N:1' }],
    };
    const renamed = updateTableHeader(cust, { name: 'Client' }, ctx);
    const tables = renameKeyReferences([renamed, { ...acc, relations: [{ ...acc.relations[0], to: 'CLNT' }] }], 'CLNT', new Map([['CUST_KEY', { code: 'CLNT_KEY', name: 'Client Key' }]]));
    const child = tables[1];
    expect(child.relations[0].columns).toEqual([{ from: 'CLNT_KEY', to: 'CLNT_KEY' }]);
    expect(child.columns.some((c) => c.code === 'CLNT_KEY' && c.name === 'Client Key')).toBe(true);
    expect(validateModel({ ...model, tables }).filter((i) => i.level === 'error')).toEqual([]);
  });
});

describe('diagram', () => {
  it('lays out tables by layer, keeps stored positions and follows renames', async () => {
    const { layoutDiagram, renameDiagramTable, setDiagramNodes, diagramTables } = await import('./diagram.ts');
    const model = defaultModel();
    const ctx = createContext(model);
    const stg = createTable('Customer', 'stage', ctx, ['a']);
    const ref = createTable('Country', 'reference', ctx, ['b']);
    const cust = { ...createTable('Customer', 'domain', ctx, ['a']), relations: [{ to: 'REF_CNTRY', columns: [], cardinality: 'N:1' as const }] };
    const m = { ...model, tables: [stg, ref, cust] };
    const pos = layoutDiagram(m, m.tables, undefined, 'all');
    expect(pos.get('STG_CUST')!.x).toBeLessThan(pos.get('REF_CNTRY')!.x);
    expect(pos.get('REF_CNTRY')!.x).toBeLessThan(pos.get('CUST')!.x);

    const stored = layoutDiagram(m, m.tables, [{ table: 'CUST', x: 5, y: 7 }], 'all');
    expect(stored.get('CUST')).toEqual({ table: 'CUST', x: 5, y: 7 });

    let diagrams = setDiagramNodes([], 'all', [{ table: 'CUST', x: 1.4, y: 2.6 }]);
    expect(diagrams).toEqual([{ id: 'all', nodes: [{ table: 'CUST', x: 1, y: 3 }] }]);
    diagrams = renameDiagramTable(diagrams, 'CUST', 'CLNT');
    expect(diagrams[0].nodes[0].table).toBe('CLNT');
    expect(renameDiagramTable(diagrams, 'CLNT', undefined)[0].nodes).toEqual([]);

    // Area diagram shows referenced tables from other areas as shortcuts.
    const area = diagramTables(m, 'a', true);
    expect(area.tables.map((t) => t.code).sort()).toEqual(['CUST', 'REF_CNTRY', 'STG_CUST']);
    expect([...area.external]).toEqual(['REF_CNTRY']);
    expect(diagramTables(m, 'a', false).tables).toHaveLength(2);
  });

  it('saves diagrams to diagrams/<id>.yaml', () => {
    const model = { ...defaultModel(), diagrams: [{ id: 'all', nodes: [{ table: 'CUST_H', x: 10, y: 20 }] }] };
    const files = serializeModel(model);
    expect(files['diagrams/all.yaml']).toContain('table: CUST_H');
  });
});

describe('mappings', () => {
  const model = defaultModel();
  const ctx = createContext(model);
  const stage = { ...createTable('Customer', 'stage', ctx), columns: [newUserColumn('Customer Number', ctx), ...createTable('Customer', 'stage', ctx).columns] };
  const cust = createTable('Customer', 'domain', ctx);
  const target = { ...cust, columns: [cust.columns[0], { ...newUserColumn('Customer Number', ctx), nullable: false, bk: true }, newUserColumn('Email', ctx), ...cust.columns.slice(1)] };
  const withTables = { ...model, tables: [stage, target] };

  it('creates a mapping with a pattern by table type and a unique id', () => {
    const m = createMapping(target, withTables);
    expect(m).toMatchObject({ id: 'CUST', target: 'CUST', pattern: 'merge' });
    expect(createMapping(stage, withTables).pattern).toBe('full');
    expect(createMapping(target, { ...withTables, mappings: [m] }).id).toBe('CUST_2');
  });

  it('prefills business columns and removes emptied expressions', () => {
    let m = createMapping(target, withTables);
    m = setExpression(m, 'EMAIL', 'LOWER(SRC.EMAIL)');
    m = prefillExpressions(m, target);
    expect(m.columns).toEqual([
      { target: 'EMAIL', expression: 'LOWER(SRC.EMAIL)' },
      { target: 'CUST_NUM', expression: 'SRC.CUST_NUM' },
    ]);
    expect(setExpression(m, 'EMAIL', ' ').columns).toEqual([{ target: 'CUST_NUM', expression: 'SRC.CUST_NUM' }]);
  });

  it('detects sources in SQL and generates a skeleton from them', () => {
    const sql = "SELECT 1 FROM stg.STG_CUST s -- from CUST\nJOIN CUST AS C ON 1 = 1 LEFT JOIN EXT.OTHER o ON 1 = 1 WHERE x = 'from CUST'";
    expect(detectSources(sql, withTables)).toEqual([{ table: 'STG_CUST', alias: 's' }, { table: 'CUST', alias: 'C' }]);
    expect(detectSources(sql, withTables, 'CUST')).toEqual([{ table: 'STG_CUST', alias: 's' }]);
    expect(detectSources('SELECT * FROM CUST WHERE 1 = 1', withTables)).toEqual([{ table: 'CUST' }]);
    const m = { ...createMapping(target, withTables), sources: [{ table: 'STG_CUST', alias: 'S' }, { table: 'EXT_TAB' }] };
    const skeleton = sourceSqlSkeleton(m, withTables);
    expect(skeleton).toContain('SELECT\n  S.CUST_NUM,\n  S.LOAD_TS');
    expect(skeleton).toContain('FROM STG.STG_CUST S\nLEFT JOIN EXT_TAB S2');
  });

  it('follows renamed tables and columns, but not reordering', () => {
    const m: Mapping = {
      ...createMapping(target, withTables),
      sources: [{ table: 'STG_CUST' }],
      columns: [{ target: 'CUST_NUM', expression: 'SRC.A' }, { target: 'EMAIL', expression: 'SRC.B' }, { target: 'CUST_KEY', expression: 'SRC.K' }],
    };
    const renamedCols = target.columns.map((c) => (c.code === 'CUST_KEY' ? { ...c, code: 'CLNT_KEY' } : c.code === 'EMAIL' ? { ...c, code: 'EMAIL_ADDR' } : c));
    const after = [{ ...stage, code: 'STG_CLNT' }, { ...target, code: 'CLNT', columns: renamedCols }];
    const [followed] = followTableChanges([m], withTables.tables, after);
    expect(followed).toMatchObject({ id: 'CLNT', target: 'CLNT', sources: [{ table: 'STG_CLNT' }] });
    expect(followed.columns.map((c) => c.target)).toEqual(['CUST_NUM', 'EMAIL_ADDR', 'CLNT_KEY']);

    const swapped = { ...target, columns: [target.columns[0], target.columns[2], target.columns[1], ...target.columns.slice(3)] };
    expect(columnRenames(target, swapped).size).toBe(0);
    expect(columnRenames(target, { ...target, columns: target.columns.slice(1) }).size).toBe(0);
    // A custom id and an ambiguous (duplicate) table code are left alone.
    expect(followTableChanges([{ ...m, id: 'X' }], withTables.tables, after)[0].id).toBe('X');
    const dup = [...withTables.tables, { ...target, uid: 'other' }];
    expect(followTableChanges([m], dup, [after[0], after[1], dup[2]])[0].target).toBe('CUST');
  });

  it('validates targets, columns and missing SQL', () => {
    const m: Mapping = { ...createMapping(target, withTables), columns: [{ target: 'NOPE', expression: '1' }] };
    const text = (mappings: Mapping[]) => validateModel({ ...withTables, mappings }).filter((i) => i.mapping).map((i) => `${i.level}: ${i.message}`).join('\n');
    const issues = text([m, { ...m, uid: 'x', target: 'GONE' }]);
    expect(issues).toContain('error: ID mappingu CUST je použito vícekrát.');
    expect(issues).toContain('error: Sloupec NOPE v cílové tabulce CUST neexistuje.');
    expect(issues).toContain('error: Cílová tabulka GONE neexistuje.');
    expect(issues).toContain('warning: Chybí Source SQL.');
    // Problems of the generated load SQL are reported once there is a Source SQL.
    const noKey = { ...m, columns: [{ target: 'EMAIL', expression: 'SRC.EMAIL' }], sourceSql: 'SELECT 1' };
    expect(text([noKey])).toContain('error: Vzor Merge / SCD1 potřebuje klíč');
    const complete = setExpression(prefillExpressions({ ...m, columns: [], sourceSql: 'SELECT 1' }, target), 'SRC_SYS_CD', "'CRM'");
    expect(text([{ ...complete, columns: complete.columns.filter((c) => c.target !== 'SRC_SYS_CD') }])).toBe(
      'warning: Sloupec SRC_SYS_CD je NOT NULL a nemá výraz ani hodnotu ze vzoru plnění.',
    );
    expect(text([complete])).toBe('');
  });

  it('ships an example model whose mappings are valid', () => {
    const example = createExampleModel({ tableTypes: serializeModel(model)['standards/table-types.yaml'], glossary: serializeModel(model)['glossary/glossary.yaml'] });
    expect(example.mappings.map((m) => `${m.id}:${m.pattern}:${m.sources.map((s) => s.table).join('+')}`)).toEqual([
      'CUST:merge:STG_CUST+REF_CNTRY',
      'CUST_H:scd2:CUST',
      'D_CUST:scd2:CUST+REF_CNTRY+REF_CUST_SGMT',
    ]);
    expect(validateModel(example).filter((i) => i.mapping)).toEqual([]);
  });
});
