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
import { createCoreExample as createExampleModel } from './example.ts';
import { MODEL_FORMAT_VERSION, type Mapping } from './types.ts';
import { createContext, createTable, ensureIds, generateHistorized, newUserColumn, regenerateColumnCodes, updateTableHeader } from './tables.ts';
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
      ...createMapping(source, { ...model, tables: [source, historized] }),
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
      'mappings/CORE_CUST_MERGE.yaml',
      'standards/table-types.yaml',
      'tables/CUST.yaml',
      'tables/CUST_H.yaml',
      'testdata/CUST.csv',
    ]);
    expect(storage.files.get('dwh-model.yaml')).toContain(`format_version: ${MODEL_FORMAT_VERSION}`);
    expect(storage.files.get('tables/CUST.yaml')).toContain('historized_table: CUST_H');

    const loaded = await loadModel(storage);
    const strip = (ts: typeof m.tables) => ts.map(({ uid: _uid, ...rest }) => rest);
    expect(strip(loaded.model.tables)).toEqual(strip(m.tables));
    expect(loaded.model.standards).toEqual(m.standards);
    const { uid: _uid, ...loadedMapping } = loaded.model.mappings[0];
    expect(loadedMapping).toEqual({
      id: 'CORE_CUST_MERGE',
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
    expect(storage.files.get('mappings/CORE_CUST_MERGE.yaml')).toContain('source_sql: |\n  SELECT\n');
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
    expect(m).toMatchObject({ id: 'CORE_CUST_MERGE', target: 'CUST', pattern: 'merge' });
    // The stage table code already starts with its layer; it is not repeated.
    expect(createMapping(stage, withTables).id).toBe('STG_CUST_FULL');
    expect(createMapping(stage, withTables).pattern).toBe('full');
    expect(createMapping(target, { ...withTables, mappings: [m] }).id).toBe('CORE_CUST_MERGE_2');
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
    expect(followed).toMatchObject({ target: 'CLNT', sources: [{ table: 'STG_CLNT' }] });
    expect(followed.columns.map((c) => c.target)).toEqual(['CUST_NUM', 'EMAIL_ADDR', 'CLNT_KEY']);

    const swapped = { ...target, columns: [target.columns[0], target.columns[2], target.columns[1], ...target.columns.slice(3)] };
    expect(columnRenames(target, swapped).size).toBe(0);
    expect(columnRenames(target, { ...target, columns: target.columns.slice(1) }).size).toBe(0);
    // An ambiguous (duplicate) table code is left alone.
    const dup = [...withTables.tables, { ...target, uid: 'other' }];
    expect(followTableChanges([m], dup, [after[0], after[1], dup[2]])[0].target).toBe('CUST');
  });

  it('validates targets, columns and missing SQL', () => {
    const m: Mapping = { ...createMapping(target, withTables), columns: [{ target: 'NOPE', expression: '1' }] };
    const text = (mappings: Mapping[]) => validateModel({ ...withTables, mappings }).filter((i) => i.mapping && i.level !== 'info').map((i) => `${i.level}: ${i.message}`).join('\n');
    const issues = text([m, { ...m, uid: 'x', target: 'GONE' }]);
    expect(issues).toContain('error: ID mappingu CORE_CUST_MERGE je použito vícekrát.');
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
      'CORE_CUST_MERGE:merge:STG_CUST+REF_CNTRY',
      'HIST_CUST_H_SCD2:scd2:CUST',
      'MART_D_CUST_SCD2:scd2:CUST+REF_CNTRY+REF_CUST_SGMT',
    ]);
    expect(validateModel(example).filter((i) => i.mapping)).toEqual([]);
    expect(validateModel(example).filter((i) => i.level !== 'info')).toEqual([]);
  });
});

describe('format 5: descriptions, layers, mapping names, checks', () => {
  const model = defaultModel();
  const ctx = createContext(model);

  it('gives standard columns descriptions in both languages', () => {
    const key = createTable('Customer', 'domain', ctx).columns[0];
    expect(key).toMatchObject({ descriptionEn: 'Surrogate key.', descriptionCz: 'Surrogate klíč.' });
  });

  it('migrates a format 4 model: descriptions, layer schemes, mapping ids', async () => {
    const cust = { ...createTable('Customer', 'domain', ctx), descriptionEn: undefined };
    const current = serializeModel({ ...model, tables: [cust] });
    // Rebuild what format 4 looked like: one Czech description, no schemes, mappings named after the target.
    const oldStandards = current['standards/table-types.yaml']
      .replace(/^ +description_en: .*\n/gm, '')
      .replace(/description_cz:/g, 'description:')
      .replace(/\nlayer_schemes:[\s\S]*$/, '\n')
      .replace(/^( +)layer: (\w+)\n/gm, '$1layer: $2\n$1schema: $2\n');
    expect(oldStandards).not.toContain('description_en');
    expect(oldStandards).toContain('    schema: CORE\n');
    const storage = new MemoryStorage();
    storage.files.set('dwh-model.yaml', 'name: Old\nformat_version: 4\nsql_dialect: oracle\nnaming:\n  separator: _\n  max_length: 30\n');
    storage.files.set('standards/table-types.yaml', oldStandards);
    storage.files.set(
      'tables/CUST.yaml',
      current['tables/CUST.yaml'].replace(/^ +description_en: .*\n/gm, '').replace(/description_cz:/g, 'description:').replace('type: domain\n', 'type: domain\ndescription: Zákazníci.\n'),
    );
    storage.files.set('mappings/CUST.yaml', 'id: CUST\ntarget: CUST\npattern: merge\nsources: []\ncolumns: []\nsource_sql: ""\n');
    storage.files.set('mappings/MY_LOAD.yaml', 'id: MY_LOAD\ntarget: CUST\npattern: full\nsources: []\ncolumns: []\nsource_sql: ""\n');

    const { model: loaded } = await loadModel(storage);
    expect(loaded.standards).toEqual(model.standards);
    expect(loaded.manifest).toMatchObject({ formatVersion: MODEL_FORMAT_VERSION, layerScheme: 'dwh', disabledChecks: [], naming: { mappingTemplate: '{layer}_{table}_{pattern}' } });
    expect(loaded.tables[0]).toMatchObject({ descriptionCz: 'Zákazníci.' });
    expect(loaded.tables[0].descriptionEn).toBeUndefined();
    expect(loaded.tables[0].columns[0]).toMatchObject({ descriptionEn: 'Surrogate key.', descriptionCz: 'Surrogate klíč.' });
    expect(JSON.stringify(loaded.tables)).not.toContain('"description"');
    expect(loaded.mappings.map((m) => [m.id, m.idLocked ?? false])).toEqual([
      ['CORE_CUST_MERGE', false],
      ['MY_LOAD', true],
    ]);
    const saved = serializeModel(loaded);
    expect(saved['mappings/MY_LOAD.yaml']).toContain('id_locked: true');
    expect(saved['mappings/CORE_CUST_MERGE.yaml']).not.toContain('id_locked');
  });

  it('groups tables by the active layer scheme', async () => {
    const { groupByLayer, modelLayers, tableLayer } = await import('./layers.ts');
    const tables = [createTable('Customer', 'dimension', ctx), createTable('Customer', 'domain', ctx), createTable('Country', 'reference', ctx), createTable('Customer', 'stage', ctx)];
    const scheme = (id: string) => ({ ...model, manifest: { ...model.manifest, layerScheme: id } });
    const groups = (id: string) => groupByLayer(tables, (t) => t, scheme(id)).map((g) => `${g.layer.code}: ${g.items.map((t) => t.code).join(' ')}`);
    expect(groups('dwh')).toEqual(['STG: STG_CUST', 'REF: REF_CNTRY', 'CORE: CUST', 'MART: D_CUST']);
    expect(groups('levels')).toEqual(['L0: STG_CUST', 'L1: CUST REF_CNTRY', 'L2: D_CUST']);
    expect(groups('medallion')).toEqual(['BRONZE: STG_CUST', 'SILVER: CUST REF_CNTRY', 'GOLD: D_CUST']);
    expect(tableLayer(tables[1], scheme('medallion'))).toEqual({ code: 'SILVER', name: 'Silver' });
    // An unknown scheme falls back to the first one; a layer no scheme knows stands for itself.
    expect(modelLayers(scheme('nope')).map((l) => l.code)).toEqual(['STG', 'REF', 'CORE', 'HIST', 'MART']);
    const odd = { ...scheme('levels'), standards: { ...model.standards, tableTypes: [...model.standards.tableTypes, { ...model.standards.tableTypes[0], id: 'x', layer: 'ODS' }] } };
    expect(modelLayers(odd).map((l) => l.code)).toEqual(['L0', 'L1', 'L2', 'ODS']);
  });

  it('names mappings by the template and keeps locked ids', async () => {
    const { mappingIdFor, renameMappings } = await import('./mappings.ts');
    const cust = createTable('Customer', 'domain', ctx);
    const dim = createTable('Customer', 'dimension', ctx);
    const base = { ...model, tables: [cust, dim] };
    const naming = (mappingTemplate: string, layerScheme = 'dwh') => ({ ...base, manifest: { ...base.manifest, layerScheme, naming: { ...base.manifest.naming, mappingTemplate } } });
    expect(mappingIdFor({ target: 'D_CUST', pattern: 'scd2' }, base)).toBe('MART_D_CUST_SCD2');
    expect(mappingIdFor({ target: 'CUST', pattern: 'incremental' }, naming('{layer}_{table}_{pattern}', 'medallion'))).toBe('SILVER_CUST_INC');
    expect(mappingIdFor({ target: 'CUST', pattern: 'full' }, naming('m_{schema}.{table}  {pattern}!'))).toBe('m_CORE.CUST_FULL');
    expect(mappingIdFor({ target: 'GONE', pattern: 'full' }, base)).toBe('GONE_FULL');

    const a = createMapping(cust, base);
    const b = createMapping(cust, { ...base, mappings: [a] });
    const locked = { ...createMapping(dim, base), id: 'MINE', idLocked: true };
    const all = [a, b, locked];
    expect(renameMappings(all, base)).toBe(all);
    expect(renameMappings(all, naming('{layer}_{table}_{pattern}', 'levels')).map((m) => m.id)).toEqual(['L1_CUST_MERGE', 'L1_CUST_MERGE_2', 'MINE']);
    expect(renameMappings([{ ...a, pattern: 'full' }, b], base).map((m) => m.id)).toEqual(['CORE_CUST_FULL', 'CORE_CUST_MERGE_2']);
  });

  it('runs the new checks and lets warnings and recommendations be switched off', async () => {
    const { CHECKS, countIssues } = await import('./validate.ts');
    const parent = createTable('Country', 'reference', ctx, ['general']);
    const bare = createTable('Customer', 'domain', ctx);
    const child = {
      ...bare,
      descriptionEn: 'Customers.',
      columns: [
        bare.columns[0],
        { ...newUserColumn('Country Key', ctx), type: 'integer', descriptionCz: 'Země.' },
        { ...newUserColumn('Email', ctx), type: 'geometry', descriptionEn: 'E-mail.', descriptionCz: 'E-mail.' },
        ...bare.columns.slice(1),
      ],
      relations: [{ to: parent.code, columns: [{ from: 'CNTRY_KEY', to: 'CNTRY_KEY' }], cardinality: 'N:1' as const }],
    };
    const m = { ...model, tables: [parent, child, bare].map((t, i) => (i === 2 ? { ...t, code: 'EMPTY', codeLocked: true } : t)) };
    const of = (code: string, issues = validateModel(m)) => issues.filter((i) => i.table === code).map((i) => `${i.rule}: ${i.message}`);
    expect(of('CUST')).toEqual([
      'table_area: Tabulka není v žádné oblasti.',
      'description_cz: Tabulka nemá český popis.',
      'column_type: Sloupec EMAIL má neznámý datový typ „geometry“.',
      'description_en: Sloupce bez anglického popisu: CNTRY_KEY.',
      'business_key: Tabulka nemá business klíč (sloupec označený BK); merge a SCD2 podle něj párují řádky.',
      'table_mapping: Tabulku neplní žádný mapping.',
      'relation_type: Vazba na REF_CNTRY: CNTRY_KEY je integer, ale REF_CNTRY.CNTRY_KEY je bigint.',
    ]);
    expect(of('EMPTY')).toEqual(expect.arrayContaining(['table_empty: Tabulka má jen technické sloupce (klíč, auditní sloupce).', 'table_relations: Tabulka nemá žádnou vazbu na jinou tabulku.']));
    expect(of('REF_CNTRY')).toEqual(['description_en: Tabulka nemá anglický popis.', 'description_cz: Tabulka nemá český popis.', 'table_mapping: Tabulku neplní žádný mapping.']);
    // A staging table is loaded from outside: no key, mapping or relation is expected.
    const stage = createTable('Customer', 'stage', ctx, ['general']);
    expect(validateModel({ ...model, tables: [stage] }).map((i) => i.rule)).toEqual(['description_en', 'description_cz', 'table_empty']);

    const off = { ...m, manifest: { ...m.manifest, disabledChecks: ['description_en', 'description_cz', 'relation_type', 'table_code'] } };
    expect(of('CUST', validateModel(off)).map((x) => x.split(':')[0])).toEqual(['table_area', 'column_type', 'business_key', 'table_mapping']);
    // Errors cannot be switched off.
    const dup = { ...off, tables: [parent, parent] };
    expect(countIssues(validateModel(dup)).error).toBe(2);
    expect(new Set(CHECKS.map((c) => c.id)).size).toBe(CHECKS.length);
    expect(validateModel(m).every((i) => CHECKS.some((c) => c.id === i.rule && c.level === i.level))).toBe(true);
  });
});

describe('editing layer schemes', () => {
  const model = defaultModel();

  it('moves a type layer between schemas and names new schemes', async () => {
    const { assignBaseLayer, baseLayers, schemeIdFor } = await import('./layers.ts');
    expect(baseLayers(model.standards)).toEqual(['STG', 'CORE', 'HIST', 'REF', 'MART']);
    const levels = model.standards.layerSchemes.find((s) => s.id === 'levels')!;
    const moved = assignBaseLayer(levels, 'REF', 0);
    expect(moved.layers.map((l) => l.includes)).toEqual([['STG', 'REF'], ['CORE', 'HIST'], ['MART']]);
    expect(levels.layers[1].includes).toEqual(['REF', 'CORE', 'HIST']);
    expect(schemeIdFor('Datová platforma (ČS)', ['dwh'])).toBe('datova_platforma_cs');
    expect(schemeIdFor('DWH', ['dwh', 'dwh_2'])).toBe('dwh_3');
    expect(schemeIdFor('  ', [])).toBe('scheme');
  });

  it('reports what makes a scheme unusable, also as a model error', async () => {
    const { schemeProblems } = await import('./layers.ts');
    for (const s of model.standards.layerSchemes) expect(schemeProblems(s, model.standards)).toEqual([]);
    const broken = {
      id: 'x',
      name: ' ',
      layers: [
        { code: 'RAW', name: 'Raw', includes: ['STG', 'REF'] },
        { code: 'raw', name: 'Again', includes: ['REF'] },
        { code: '1ST', name: '', includes: [] },
        { code: '', name: '', includes: [] },
      ],
    };
    expect(schemeProblems(broken, model.standards)).toEqual([
      'Členění nemá název.',
      'Kód vrstvy raw je použit vícekrát.',
      'Kód vrstvy „1ST“ není platný název schématu (písmena, číslice a podtržítko, nezačíná číslicí).',
      'Vrstva nemá kód (název schématu).',
      'Vrstvy typů tabulek bez schématu: CORE, HIST, MART.',
      'Vrstvy typů tabulek ve více schématech: REF.',
    ]);
    expect(schemeProblems({ id: 'e', name: 'Empty', layers: [] }, model.standards)[0]).toBe('Členění nemá žádnou vrstvu.');
    const withBroken = { ...model, manifest: { ...model.manifest, layerScheme: 'x' }, standards: { ...model.standards, layerSchemes: [...model.standards.layerSchemes, broken] } };
    const issues = validateModel(withBroken).filter((i) => i.rule === 'layer_scheme');
    expect(issues).toHaveLength(6);
    expect(issues[0]).toMatchObject({ level: 'error', message: 'Členění vrstev „ “: Členění nemá název.' });
    expect(validateModel(model).filter((i) => i.rule === 'layer_scheme')).toEqual([]);
  });

  it('a custom scheme decides the schemas and survives a save and load', async () => {
    const { schemaOf } = await import('./layers.ts');
    const custom = { id: 'two', name: 'RAW / DWH', layers: [{ code: 'RAW', name: 'Raw', includes: ['STG'] }, { code: 'DWH', name: 'Sklad', includes: ['REF', 'CORE', 'HIST', 'MART'] }] };
    const ctx = createContext(model);
    const tables = [createTable('Customer', 'stage', ctx), createTable('Customer', 'dimension', ctx)];
    const m = { ...model, tables, manifest: { ...model.manifest, layerScheme: 'two' }, standards: { ...model.standards, layerSchemes: [...model.standards.layerSchemes, custom] } };
    expect(tables.map((t) => schemaOf(t, m))).toEqual(['RAW', 'DWH']);
    const storage = new MemoryStorage();
    await saveModel(storage, m, {});
    const { model: loaded } = await loadModel(storage);
    expect(loaded.manifest.layerScheme).toBe('two');
    expect(loaded.standards.layerSchemes.at(-1)).toEqual(custom);
    expect(loaded.tables.map((t) => schemaOf(t, loaded))).toEqual(['DWH', 'RAW']);
  });
});

describe('diagram by areas', () => {
  const base = defaultModel();
  const ctx = createContext(base);
  const areas = [
    { id: 'customer', name: 'Zákazník', color: '#3b5b8c' },
    { id: 'account', name: 'Účty', color: '#4a7c6f' },
  ];
  const cust = createTable('Customer', 'domain', ctx, ['customer', 'account']);
  const stage = createTable('Customer', 'stage', ctx, ['customer']);
  const acc = createTable('Account', 'domain', ctx, ['account', 'customer']);
  const ref = createTable('Country', 'reference', ctx, ['gone']);
  const loose = createTable('Product', 'domain', ctx);
  const model = { ...base, areas, tables: [cust, stage, acc, ref, loose] };

  it('groups tables by their main area', async () => {
    const { areaGroups, mainArea, diagramTables, AREAS_DIAGRAM } = await import('./diagram.ts');
    expect(mainArea(cust, model)?.id).toBe('customer');
    expect(mainArea(acc, model)?.id).toBe('account');
    // An area that no longer exists does not count.
    expect(mainArea(ref, model)).toBeUndefined();
    expect(mainArea({ ...ref, areas: ['gone', 'account'] }, model)?.id).toBe('account');
    expect(areaGroups(model, model.tables).map((g) => `${g.area?.name ?? '-'}: ${g.tables.map((t) => t.code).join(' ')}`)).toEqual([
      'Zákazník: CUST STG_CUST',
      'Účty: ACC',
      '-: REF_CNTRY PROD',
    ]);
    expect(diagramTables(model, AREAS_DIAGRAM, false).tables).toHaveLength(5);
  });

  it('lays areas out as blocks that do not overlap', async () => {
    const { areaGroups, groupFrame, layoutByAreas } = await import('./diagram.ts');
    const pos = layoutByAreas(model, model.tables, undefined, 'all');
    expect(pos.size).toBe(5);
    const frames = areaGroups(model, model.tables).map((g) => groupFrame(g, pos, 'all')!);
    expect(frames[0]).toMatchObject({ x: 0, y: 0 });
    for (let i = 1; i < frames.length; i++) expect(frames[i].x).toBeGreaterThanOrEqual(frames[i - 1].x + frames[i - 1].width + 50);
    // Inside an area tables are still ordered by layer: staging to the left of core.
    expect(pos.get('STG_CUST')!.x).toBeLessThan(pos.get('CUST')!.x);
    // The frame leaves room for the title above the tables.
    expect(pos.get('STG_CUST')!.y - frames[0].y).toBeGreaterThanOrEqual(50);
    // Many areas wrap into rows.
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, name: `A${i}` }));
    const tables = many.map((a, i) => ({ ...createTable('Customer', 'domain', ctx, [a.id]), code: `T${i}`, uid: `u${i}` }));
    const wide = layoutByAreas({ ...base, areas: many, tables }, tables, undefined, 'none');
    expect(new Set([...wide.values()].map((n) => n.y)).size).toBeGreaterThan(1);
    expect(Math.max(...[...wide.values()].map((n) => n.x))).toBeLessThan(3200);
  });

  it('keeps stored positions and adds new tables to their area', async () => {
    const { areaGroups, groupFrame, layoutByAreas } = await import('./diagram.ts');
    const stored = [
      { table: 'CUST', x: 1000, y: 500 },
      { table: 'ACC', x: 2000, y: 500 },
    ];
    const pos = layoutByAreas(model, model.tables, stored, 'keys');
    expect(pos.get('CUST')).toEqual(stored[0]);
    // A new table of an area that is already placed goes under its tables…
    expect(pos.get('STG_CUST')!.x).toBe(1000);
    expect(pos.get('STG_CUST')!.y).toBeGreaterThan(500);
    // …a whole new group to the right of everything stored.
    expect(pos.get('PROD')!.x).toBeGreaterThan(2000 + 250);
    expect(pos.get('REF_CNTRY')!.x).toBeGreaterThan(2000 + 250);
    const frames = areaGroups(model, model.tables).map((g) => groupFrame(g, pos, 'keys')!);
    // The new group is level with the top of the stored tables.
    expect(Math.min(pos.get('PROD')!.y, pos.get('REF_CNTRY')!.y)).toBe(500);
    expect(frames[2].y).toBe(frames[1].y);
    expect(groupFrame({ id: 'x', tables: [] }, pos, 'keys')).toBeUndefined();

    // A table that moves to another main area leaves its stored place in this diagram only.
    const { releaseFromAreaDiagram, AREAS_DIAGRAM } = await import('./diagram.ts');
    const diagrams = [
      { id: AREAS_DIAGRAM, nodes: stored },
      { id: 'all', nodes: stored },
    ];
    const movedCust = { ...cust, areas: ['account', 'customer'] };
    expect(releaseFromAreaDiagram(diagrams, cust, movedCust, model)).toEqual([{ id: AREAS_DIAGRAM, nodes: [stored[1]] }, diagrams[1]]);
    expect(releaseFromAreaDiagram(diagrams, cust, { ...cust, areas: ['customer'] }, model)).toBe(diagrams);
  });
});

describe('diagram by areas with a table in each of its areas', () => {
  const base = defaultModel();
  const ctx = createContext(base);
  const areas = [
    { id: 'customer', name: 'Zákazník' },
    { id: 'account', name: 'Účty' },
    { id: 'reporting', name: 'Reporting' },
  ];
  const cust = createTable('Customer', 'domain', ctx, ['customer', 'account', 'reporting']);
  const acc = { ...createTable('Account', 'domain', ctx, ['account']), relations: [{ to: 'CUST', columns: [], cardinality: 'N:1' as const }] };
  const loose = createTable('Product', 'domain', ctx);
  const model = { ...base, areas, tables: [cust, acc, loose] };

  it('adds shortcuts to the other areas of a table', async () => {
    const { areaGroups, groupBoxes, boxKey, nodeKey } = await import('./diagram.ts');
    const groups = areaGroups(model, model.tables, true);
    expect(groupBoxes(groups).map((b) => `${b.group || '-'}: ${b.key}${b.area ? ' (shortcut)' : ''}`)).toEqual([
      'customer: CUST',
      'account: ACC',
      'account: CUST@account (shortcut)',
      'reporting: CUST@reporting (shortcut)',
      '-: PROD',
    ]);
    // Without the option every table is there once, and a group without own tables does not exist.
    expect(groupBoxes(areaGroups(model, model.tables)).map((b) => b.key)).toEqual(['CUST', 'ACC', 'PROD']);
    expect(boxKey('CUST')).toBe('CUST');
    expect(nodeKey({ table: 'CUST', area: 'account', x: 0, y: 0 })).toBe('CUST@account');
  });

  it('lays shortcuts out in their areas and stores them with the area', async () => {
    const { areaGroups, groupFrame, layoutByAreas, setDiagramNodes, AREAS_DIAGRAM } = await import('./diagram.ts');
    const pos = layoutByAreas(model, model.tables, undefined, 'none', true);
    expect([...pos.keys()].sort()).toEqual(['ACC', 'CUST', 'CUST@account', 'CUST@reporting', 'PROD']);
    expect(pos.get('CUST@account')).toMatchObject({ table: 'CUST', area: 'account' });
    expect(pos.get('CUST')!.area).toBeUndefined();
    const frames = areaGroups(model, model.tables, true).map((g) => groupFrame(g, pos, 'none')!);
    // The shortcut lies inside the frame of its area, the main box inside the frame of the main area.
    const inside = (key: string, i: number) => pos.get(key)!.x >= frames[i].x && pos.get(key)!.x + 250 <= frames[i].x + frames[i].width;
    expect([inside('CUST', 0), inside('CUST@account', 1), inside('CUST@reporting', 2), inside('CUST@account', 0)]).toEqual([true, true, true, false]);

    // Stored positions are kept per box; a missing shortcut goes under the tables of its area.
    const stored = [
      { table: 'CUST', x: 10, y: 20 },
      { table: 'CUST', area: 'reporting', x: 900.4, y: 30 },
      { table: 'ACC', x: 400, y: 60 },
    ];
    const again = layoutByAreas(model, model.tables, stored, 'none', true);
    expect(again.get('CUST')).toEqual(stored[0]);
    expect(again.get('CUST@reporting')).toEqual(stored[1]);
    expect(again.get('CUST@account')).toMatchObject({ area: 'account', x: 400 });
    expect(again.get('CUST@account')!.y).toBeGreaterThan(60);
    // With the option off the stored shortcut is simply not used.
    expect([...layoutByAreas(model, model.tables, stored, 'none').keys()].sort()).toEqual(['ACC', 'CUST', 'PROD']);

    const saved = setDiagramNodes([], AREAS_DIAGRAM, [...again.values()]);
    expect(saved[0].nodes.filter((n) => n.table === 'CUST')).toEqual([
      { table: 'CUST', x: 10, y: 20 },
      { table: 'CUST', area: 'account', x: 400, y: again.get('CUST@account')!.y },
      { table: 'CUST', area: 'reporting', x: 900, y: 30 },
    ]);
    const files = serializeModel({ ...model, diagrams: saved });
    expect(files['diagrams/_areas.yaml']).toContain('  - table: CUST\n    area: account\n');
  });

  it('keeps shortcuts in step with the areas of the table and of the model', async () => {
    const { releaseFromAreaDiagram, renameDiagramArea, renameDiagramTable, AREAS_DIAGRAM } = await import('./diagram.ts');
    const nodes = [
      { table: 'CUST', x: 1, y: 1 },
      { table: 'CUST', area: 'account', x: 2, y: 2 },
      { table: 'CUST', area: 'reporting', x: 3, y: 3 },
      { table: 'ACC', x: 4, y: 4 },
    ];
    const diagrams = [{ id: AREAS_DIAGRAM, nodes }];
    const left = (after: typeof cust) => releaseFromAreaDiagram(diagrams, cust, after, model)[0].nodes.map((n) => `${n.table}${n.area ? `@${n.area}` : ''}`);
    // Leaving an area removes its shortcut only.
    expect(left({ ...cust, areas: ['customer', 'account'] })).toEqual(['CUST', 'CUST@account', 'ACC']);
    // A new main area: the main box is placed anew and the shortcut in that area is gone.
    expect(left({ ...cust, areas: ['account', 'customer', 'reporting'] })).toEqual(['CUST@reporting', 'ACC']);
    expect(releaseFromAreaDiagram(diagrams, cust, { ...cust, name: 'Client' }, model)).toBe(diagrams);

    expect(renameDiagramArea(diagrams, 'account', 'accounts')[0].nodes[1]).toEqual({ table: 'CUST', area: 'accounts', x: 2, y: 2 });
    expect(renameDiagramArea(diagrams, 'account', undefined)[0].nodes).toHaveLength(3);
    expect(renameDiagramArea(diagrams, 'nope', 'x')[0]).toBe(diagrams[0]);
    // Renaming the table keeps the shortcuts.
    expect(renameDiagramTable(diagrams, 'CUST', 'CLNT')[0].nodes[1]).toEqual({ table: 'CLNT', area: 'account', x: 2, y: 2 });
  });
});

describe('engine pins and files changed on disk', () => {
  it('pins the DuckDB engine of the installed package', async () => {
    const { DUCKDB_DIGESTS, DUCKDB_FILES, DUCKDB_WASM_VERSION, mismatchedEngineFiles } = await import('./engine.ts');
    const { readFileSync } = await import('node:fs');
    const dist = new URL('../../node_modules/@duckdb/duckdb-wasm/', import.meta.url);
    const pkg = JSON.parse(readFileSync(new URL('package.json', dist), 'utf8')) as { version: string };
    // The bundled JavaScript API and the engine loaded at run time have to be the same version.
    expect(DUCKDB_WASM_VERSION).toBe(pkg.version);
    const read = (name: string) => {
      const b = readFileSync(new URL(`dist/${name}`, dist));
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    };
    const files = { worker: read(DUCKDB_FILES.worker), wasm: read(DUCKDB_FILES.wasm) };
    expect(await mismatchedEngineFiles(files)).toEqual([]);
    expect(Object.values(DUCKDB_DIGESTS).every((d) => /^[0-9a-f]{64}$/.test(d))).toBe(true);
    // One changed byte is enough to refuse the file.
    const tampered = new Uint8Array(files.worker.slice(0));
    tampered[10] ^= 1;
    expect(await mismatchedEngineFiles({ ...files, worker: tampered.buffer })).toEqual([DUCKDB_FILES.worker]);
  });

  it('notices files changed, removed or added in the folder since loading', async () => {
    const { externalChanges } = await import('./yamlio.ts');
    const model = defaultModel();
    const ctx = createContext(model);
    const storage = new MemoryStorage();
    const snapshot = await saveModel(storage, { ...model, tables: [createTable('Customer', 'domain', ctx), createTable('Account', 'domain', ctx)] }, {});
    expect(await externalChanges(storage, snapshot)).toEqual([]);
    storage.files.set('tables/CUST.yaml', `${storage.files.get('tables/CUST.yaml')}# edited elsewhere\n`);
    storage.files.delete('tables/ACC.yaml');
    storage.files.set('tables/PROD.yaml', 'name: Product\n');
    storage.files.set('testdata/CUST.csv', 'A\n1\n');
    storage.files.set('notes.txt', 'not a part of the model');
    expect(await externalChanges(storage, snapshot)).toEqual([
      { path: 'tables/ACC.yaml', kind: 'removed' },
      { path: 'tables/CUST.yaml', kind: 'changed' },
      { path: 'tables/PROD.yaml', kind: 'added' },
      { path: 'testdata/CUST.csv', kind: 'added' },
    ]);
  });

  it('tells the changed files after every edit, although unchanged objects are not serialized again', async () => {
    const { changedFiles } = await import('./yamlio.ts');
    let model = createExampleModel({ tableTypes: serializeModel(defaultModel())['standards/table-types.yaml'], glossary: serializeModel(defaultModel())['glossary/glossary.yaml'] });
    const snapshot = serializeModel(model, model.manifest.savedWith);
    const fresh = (m: typeof model) => Object.keys(serializeModel(m, m.manifest.savedWith)).filter((path) => serializeModel(m, m.manifest.savedWith)[path] !== snapshot[path]);
    expect(changedFiles(model, snapshot)).toEqual([]);
    // An edit replaces the edited object; the rest of the model keeps its identity.
    const [first, second] = model.tables;
    model = { ...model, tables: model.tables.map((t) => (t === first ? { ...t, descriptionCz: 'Nový popis' } : t)) };
    expect(changedFiles(model, snapshot)).toEqual([`tables/${first.code}.yaml`]);
    model = { ...model, tables: model.tables.filter((t) => t !== second), mappings: model.mappings.map((m, i) => (i === 0 ? { ...m, note: 'zkontrolovat' } : m)) };
    expect(changedFiles(model, snapshot).sort()).toEqual([...fresh(model), `tables/${second.code}.yaml`].sort());
    expect(changedFiles(model, snapshot)).toContain(`mappings/${model.mappings[0].id}.yaml`);
    // Back to the saved state: nothing is reported, the remembered texts are those of the saved objects.
    expect(changedFiles({ ...model, tables: [first, ...model.tables.slice(1)].toSpliced(1, 0, second), mappings: model.mappings.map((m, i) => (i === 0 ? { ...m, note: undefined } : m)) }, snapshot)).toEqual([]);
  });

  it('loads the files of a folder side by side and keeps their order', async () => {
    const model = createExampleModel({ tableTypes: serializeModel(defaultModel())['standards/table-types.yaml'], glossary: serializeModel(defaultModel())['glossary/glossary.yaml'] });
    const files = serializeModel(model);
    let reading = 0;
    let most = 0;
    // Later files answer sooner, so a loader that relied on the order of the answers would mix them up.
    const storage: ModelStorage = {
      label: 'slow',
      read: async (path) => {
        most = Math.max(most, ++reading);
        await new Promise((done) => setTimeout(done, path.startsWith('tables/') ? 12 - (path.charCodeAt(7) % 10) : 1));
        reading--;
        return files[path];
      },
      write: async () => {},
      remove: async () => {},
      list: async (dir, pattern = /\.ya?ml$/i) => Object.keys(files).filter((f) => f.startsWith(`${dir}/`) && pattern.test(f)).map((f) => f.slice(dir.length + 1)),
    };
    const loaded = await loadModel(storage);
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(16);
    expect(loaded.files).toEqual(files);
    expect(serializeModel(loaded.model)).toEqual(files);
  });
});

describe('stable ids of tables and columns', () => {
  const defaults = () => {
    const files = serializeModel(defaultModel());
    return { tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] };
  };
  const open = async (files: Map<string, string>) => {
    const storage = new MemoryStorage();
    for (const [path, text] of files) storage.files.set(path, text);
    return (await loadModel(storage)).model;
  };
  const saved = async (model: ReturnType<typeof defaultModel>) => {
    const storage = new MemoryStorage();
    await saveModel(storage, model, {});
    return storage.files;
  };
  const table = (m: ReturnType<typeof defaultModel>, code: string) => m.tables.find((t) => t.code === code)!;

  it('are written to the files and read back', async () => {
    const model = createExampleModel(defaults());
    const files = await saved(model);
    expect(files.get('tables/CUST.yaml')).toMatch(/^id: t\w+\nname: Customer\n/);
    expect(files.get('tables/CUST.yaml')).toMatch(/columns:\n {2}- id: s\w+\n {4}name: /);
    const loaded = await open(files);
    expect(loaded.tables.map((t) => t.uid)).toEqual(model.tables.map((t) => t.uid));
    expect(table(loaded, 'CUST').columns.map((c) => c.id)).toEqual(table(model, 'CUST').columns.map((c) => c.id));
    for (const t of loaded.tables) expect(new Set(t.columns.map((c) => c.id)).size).toBe(t.columns.length);
    // A column copied into the historized table is the same column as in its source.
    const id = (code: string, column: string) => table(loaded, code).columns.find((c) => c.code === column)!.id;
    expect(id('CUST_H', 'CUST_NUM')).toBe(id('CUST', 'CUST_NUM'));
  });

  it('are derived from the codes for a model saved before format 9, the same in every branch', async () => {
    const files = await saved(createExampleModel(defaults()));
    for (const [path, text] of files) {
      if (path.startsWith('tables/')) files.set(path, text.replace(/^ *(- )?id: .*\n/gm, (line, dash) => (dash ? line.replace(/- id: .*\n/, '-') : '')).replace(/-( {4}| +)name:/g, '- name:'));
    }
    files.set('dwh-model.yaml', files.get('dwh-model.yaml')!.replace(/format_version: \d+/, 'format_version: 8'));
    expect(files.get('tables/CUST.yaml')).not.toContain('id:');
    const [one, two] = [await open(files), await open(files)];
    expect(one.tables.map((t) => [t.uid, t.columns.map((c) => c.id)])).toEqual(two.tables.map((t) => [t.uid, t.columns.map((c) => c.id)]));
    expect(one.tables.every((t) => t.uid && t.columns.every((c) => c.id))).toBe(true);
    // Standard columns get the id a newly created table would give them.
    const fresh = createTable('Customer', 'domain', createContext(one));
    expect(table(one, 'CUST').columns.find((c) => c.code === 'CUST_KEY')!.id).toBe(fresh.columns.find((c) => c.code === 'CUST_KEY')!.id);
  });

  it('replaces the former saturated default colours of a model saved before format 10, and no others', async () => {
    const files = await saved(createExampleModel(defaults()));
    files.set('dwh-model.yaml', files.get('dwh-model.yaml')!.replace(/format_version: \d+/, 'format_version: 9'));
    files.set('standards/table-types.yaml', files.get('standards/table-types.yaml')!.replace('#3b5b8c', '#2563EB').replace('#9a4f4f', '#123456'));
    files.set('areas/customer.yaml', files.get('areas/customer.yaml')!.replace(/color: .*/, "color: '#16a34a'"));
    const old = await open(files);
    const color = (id: string) => old.standards.tableTypes.find((t) => t.id === id)!.color;
    expect([color('domain'), color('fact'), old.areas.find((a) => a.id === 'customer')!.color]).toEqual(['#3b5b8c', '#123456', '#4a7c6f']);
    // A model of the current format keeps whatever colour it has.
    files.set('dwh-model.yaml', files.get('dwh-model.yaml')!.replace(/format_version: \d+/, `format_version: ${MODEL_FORMAT_VERSION}`));
    expect((await open(files)).areas.find((a) => a.id === 'customer')!.color).toBe('#16a34a');
  });

  it('let two folders agree on renamed tables and columns without asking', async () => {
    const { migrationSql, suggestRenames } = await import('./migration.ts');
    const files = await saved(createExampleModel(defaults()));
    const main = await open(files);
    // The other branch: loaded on its own, a table and a column renamed, a column added at the same place.
    const branch = await open(files);
    const ctx = createContext(branch);
    const renamed = updateTableHeader(table(branch, 'PROD'), { name: 'Product Catalog' }, ctx);
    const columns = renamed.columns.flatMap((c) => (c.code === 'PROD_NM' ? [{ ...newUserColumn('Product Code', ctx), code: 'PROD_NM' }, { ...c, name: 'Product Title', code: 'PROD_TITLE' }] : [c]));
    const next = { ...branch, tables: branch.tables.map((t) => (t.uid === renamed.uid ? { ...renamed, columns } : t)) };
    const after = await open(await saved(next));

    expect(suggestRenames(main, after).filter((r) => r.kind === 'column')).toEqual([]);
    const script = migrationSql(main, after, 'postgres');
    expect(script.summary).toEqual(
      expect.arrayContaining(['Přejmenování tabulky PROD → PROD_CATALOG', 'PROD_CATALOG: přejmenování sloupce PROD_NM → PROD_TITLE', 'PROD_CATALOG: nový sloupec PROD_NM string(100)']),
    );
    // The rename has to come before the new column takes the old code.
    expect(script.sql.indexOf('RENAME COLUMN PROD_NM TO PROD_TITLE')).toBeLessThan(script.sql.indexOf('ADD COLUMN PROD_NM'));
    expect(script.sql).not.toContain('DROP COLUMN');
  });

  it('repair duplicates and follow renames whatever the order of the columns', () => {
    const model = defaultModel();
    const ctx = createContext(model);
    const cust = { ...createTable('Customer', 'domain', ctx), columns: [...createTable('Customer', 'domain', ctx).columns, newUserColumn('Customer Number', ctx), newUserColumn('Email', ctx)] };
    // A table file copied by hand: the same id twice.
    const copy = { ...cust, code: 'CUST_COPY', columns: cust.columns.map((c, i) => (i === 0 ? c : { ...c })) };
    const fixed = ensureIds([cust, copy], model.standards);
    expect(fixed[0]).toBe(cust);
    expect(fixed[1].uid).not.toBe(cust.uid);
    expect(ensureIds(fixed, model.standards)).toBe(fixed);
    const twice = ensureIds([{ ...cust, columns: [...cust.columns, { ...cust.columns.at(-1)!, code: 'EMAIL_2' }] }], model.standards)[0];
    expect(new Set(twice.columns.map((c) => c.id)).size).toBe(twice.columns.length);

    // Moved to the front and renamed at once: still the same column.
    const email = cust.columns.at(-1)!;
    const moved = { ...cust, columns: [{ ...email, code: 'EMAIL_ADDR' }, ...cust.columns.slice(0, -1)] };
    expect([...columnRenames(cust, moved)]).toEqual([[email.code, 'EMAIL_ADDR']]);
    // Deleted and added again under another code is not a rename.
    const replaced = { ...cust, columns: [...cust.columns.slice(0, -1), newUserColumn('Phone', ctx)] };
    expect(columnRenames(cust, replaced).size).toBe(0);
  });
});
