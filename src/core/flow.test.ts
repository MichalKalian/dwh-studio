import { describe, expect, it } from 'vitest';
import { columnUsage, unifyDescriptions, usageCounts } from './columnusage.ts';
import { deriveTable, suggestedNextType } from './derive.ts';
import { boxHeight, layoutByRelations, layoutDiagram, relatedTables } from './diagram.ts';
import { createLargeExample, createCoreExample as createExampleModel } from './example.ts';
import { blocking, columnImpact, impactLines, tableImpact } from './impact.ts';
import { humanizeName, importTable, logicalType, parseColumnList, parseDdl, parseImport } from './importer.ts';
import { LINEAGE_DIAGRAM, dataFlow, layoutLineage, lineageChain, lineageEdges, lineageLevels, lineageTables } from './lineage.ts';
import { loadSql } from './sqlgen.ts';
import { createContext, moveColumns, stripDescriptionPeriods } from './tables.ts';
import { csvToGrid, defaultGridHeader, gridToCsv, pasteIntoGrid, testDataSql } from './testdata.ts';
import { defaultModel } from './testing.ts';
import type { Model } from './types.ts';
import { columnFindings, fieldFindings, relationFindings, validateModel } from './validate.ts';
import { serializeModel } from './yamlio.ts';

function exampleModel(): Model {
  const files = serializeModel(defaultModel());
  return createExampleModel({ tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] });
}

describe('data lineage', () => {
  const model = exampleModel();
  const withExternal = { ...model, mappings: [...model.mappings, { ...model.mappings[0], uid: 'x', id: 'STG_LOAD', target: 'STG_CUST', sources: [{ table: 'CRM.CUSTOMERS' }, { table: 'STG_CUST' }] }] };

  it('derives edges, levels and chains from the mappings', () => {
    expect(lineageEdges(model).map((e) => `${e.from} → ${e.to} (${e.mapping.id})`)).toEqual([
      'STG_CUST → CUST (CORE_CUST_MERGE)',
      'REF_CNTRY → CUST (CORE_CUST_MERGE)',
      'CUST → CUST_H (HIST_CUST_H_SCD2)',
      'CUST → D_CUST (MART_D_CUST_SCD2)',
      'REF_CNTRY → D_CUST (MART_D_CUST_SCD2)',
      'REF_CUST_SGMT → D_CUST (MART_D_CUST_SCD2)',
    ]);
    const { tables, external } = lineageTables(withExternal);
    expect(tables.map((t) => t.code).sort()).toEqual(['CRM.CUSTOMERS', 'CUST', 'CUST_H', 'D_CUST', 'REF_CNTRY', 'REF_CUST_SGMT', 'STG_CUST']);
    expect([...external]).toEqual(['CRM.CUSTOMERS']);
    const levels = lineageLevels(tables.map((t) => t.code), lineageEdges(withExternal));
    expect(Object.fromEntries(levels)).toMatchObject({ 'CRM.CUSTOMERS': 0, STG_CUST: 1, REF_CNTRY: 0, CUST: 2, CUST_H: 3, D_CUST: 3 });
    const chain = lineageChain('CUST', lineageEdges(withExternal));
    expect([...chain.upstream].sort()).toEqual(['CRM.CUSTOMERS', 'REF_CNTRY', 'STG_CUST']);
    expect([...chain.downstream].sort()).toEqual(['CUST_H', 'D_CUST']);
    // A cycle of mappings does not hang.
    const cycle = [...lineageEdges(model), { from: 'D_CUST', to: 'STG_CUST', mapping: model.mappings[0] }];
    expect(lineageLevels(['CUST'], cycle).size).toBeGreaterThan(0);
    expect(lineageChain('CUST', cycle).upstream.has('D_CUST')).toBe(true);
  });

  it('lays tables out from left to right and keeps stored positions', () => {
    const { tables } = lineageTables(model);
    const pos = layoutLineage(model, tables, undefined, 'none');
    expect(pos.get('STG_CUST')!.x).toBeLessThan(pos.get('CUST')!.x);
    expect(pos.get('CUST')!.x).toBeLessThan(pos.get('D_CUST')!.x);
    expect(pos.get('D_CUST')!.x).toBe(pos.get('CUST_H')!.x);
    expect(pos.get('D_CUST')!.y).not.toBe(pos.get('CUST_H')!.y);
    expect(layoutLineage(model, tables, [{ table: 'CUST', x: 7, y: 9 }], 'none').get('CUST')).toEqual({ table: 'CUST', x: 7, y: 9 });
    expect(LINEAGE_DIAGRAM.startsWith('_')).toBe(true);
  });
});

describe('import of tables', () => {
  const model = exampleModel();
  const ctx = createContext(model);
  const ddl = `
    -- source system
    CREATE TABLE crm."CUSTOMER_ADDRESS" (
      ADDRESS_ID NUMBER(10) NOT NULL,
      customer_id number(19,0) not null,
      STREET VARCHAR2(100 CHAR) DEFAULT 'n/a, unknown',
      [Zip Code] char(5),
      VALID_FROM timestamp with time zone,
      BALANCE NUMERIC(18, 2) DEFAULT 0 NOT NULL,
      NOTE CLOB, IS_MAIN BOOLEAN,
      SHAPE GEOMETRY,
      CONSTRAINT PK_ADDR PRIMARY KEY (ADDRESS_ID),
      FOREIGN KEY (customer_id) REFERENCES crm.customer (id)
    );
    create or replace table if not exists t2 (id int primary key, name string);`;

  it('parses CREATE TABLE statements', () => {
    const [address, t2] = parseDdl(ddl);
    expect(address.name).toBe('CUSTOMER_ADDRESS');
    expect(address.columns.map((c) => `${c.name}|${c.type}|${c.nullable ? 'null' : 'not null'}${c.pk ? '|pk' : ''}`)).toEqual([
      'ADDRESS_ID|NUMBER(10)|not null|pk',
      'customer_id|number(19,0)|not null',
      'STREET|VARCHAR2(100 CHAR)|null',
      'Zip Code|char(5)|null',
      'VALID_FROM|timestamp with time zone|null',
      'BALANCE|NUMERIC(18, 2)|not null',
      'NOTE|CLOB|null',
      'IS_MAIN|BOOLEAN|null',
      'SHAPE|GEOMETRY|null',
    ]);
    expect(t2).toEqual({ name: 't2', columns: [{ name: 'id', type: 'int', nullable: false, pk: true }, { name: 'name', type: 'string', nullable: true, pk: false }] });
    expect(parseDdl('SELECT 1')).toEqual([]);
  });

  it('translates physical types to logical ones', () => {
    const types = ['VARCHAR2(100 CHAR)', 'nvarchar(max)', 'char', 'NUMBER(10)', 'number(19,0)', 'NUMBER(38)', 'numeric(18, 2)', 'NUMBER', 'int', 'double precision', 'timestamp with time zone', 'DATETIME2', 'bit', 'STRING', 'geometry'];
    expect(types.map(logicalType)).toEqual(['string(100)', 'text', 'string(1)', 'bigint', 'bigint', 'decimal(38,0)', 'decimal(18,2)', 'decimal(38,10)', 'integer', 'decimal(38,10)', 'timestamp', 'timestamp', 'boolean', 'text', undefined]);
    expect(logicalType('number(9)')).toBe('integer');
    expect(humanizeName('CUSTOMER_ADDRESS')).toBe('Customer Address');
    expect(humanizeName('zipCode')).toBe('Zip Code');
  });

  it('builds a staging table that mirrors the source', () => {
    const { table, unknownTypes } = importTable(parseDdl(ddl)[0], { type: 'stage', areas: ['customer'], keepCodes: true }, ctx);
    expect(table).toMatchObject({ name: 'Customer Address', code: 'STG_CUSTOMER_ADDRESS', codeLocked: true, areas: ['customer'] });
    expect(table.columns.map((c) => `${c.code} ${c.type}${c.bk ? ' bk' : ''}`)).toEqual([
      'ADDRESS_ID bigint bk',
      'CUSTOMER_ID bigint',
      'STREET string(100)',
      'ZIP_CODE string(5)',
      'VALID_FROM timestamp',
      'BALANCE decimal(18,2)',
      'NOTE text',
      'IS_MAIN boolean',
      'SHAPE geometry',
      'LOAD_TS timestamp',
      'SRC_SYS_CD string(30)',
      'BATCH_ID bigint',
    ]);
    expect(table.columns[0]).toMatchObject({ name: 'Address Id', codeLocked: true, nullable: false, origin: 'user' });
    expect(unknownTypes).toEqual(['GEOMETRY']);
  });

  it('generates codes from the glossary when asked, and skips columns the type provides', () => {
    const parsed = { name: 'customer_account', columns: parseColumnList('Account Number\tvarchar(34)\tN\tČíslo účtu\nOpening Date\tdate\nBATCH_ID\tbigint\n') };
    const { table } = importTable(parsed, { type: 'domain', keepCodes: false }, ctx);
    expect(table.code).toBe('CUST_ACC');
    expect(table.columns.map((c) => c.code)).toEqual(['CUST_ACC_KEY', 'ACC_NUM', 'OPEN_DT', 'SRC_SYS_CD', 'INS_TS', 'UPD_TS', 'BATCH_ID', 'DEL_FLG']);
    expect(table.columns[1]).toMatchObject({ nullable: false, descriptionCz: 'Číslo účtu' });
    expect(table.columns[1].codeLocked).toBeUndefined();
  });

  it('reads a pasted list of columns in several shapes', () => {
    expect(parseColumnList('Column\tType\nCUST_NUM\tVARCHAR(20)\tNOT NULL\tNumber of the customer\nEMAIL\tVARCHAR(200)\n')).toEqual([
      { name: 'CUST_NUM', type: 'VARCHAR(20)', nullable: false, pk: false, description: 'Number of the customer' },
      { name: 'EMAIL', type: 'VARCHAR(200)', nullable: true, pk: false },
    ]);
    expect(parseColumnList('ID  NUMBER(10) NOT NULL,\nNAME varchar(50),\nNOTE').map((c) => `${c.name}|${c.type}|${c.nullable}`)).toEqual(['ID|NUMBER(10)|false', 'NAME|varchar(50)|true', 'NOTE|string|true']);
    expect(parseColumnList('ID;int;PK;Klíč')).toEqual([{ name: 'ID', type: 'int', nullable: false, pk: true, description: 'Klíč' }]);
    expect(parseImport('A int\nB date', 'My Source').map((t) => `${t.name}:${t.columns.length}`)).toEqual(['My Source:2']);
    expect(parseImport(ddl, 'x').map((t) => t.name)).toEqual(['CUSTOMER_ADDRESS', 't2']);
    expect(parseImport('  ', 'x')).toEqual([]);
  });
});

describe('follow-up table', () => {
  const model = exampleModel();
  const stage = model.tables.find((t) => t.code === 'STG_CUST')!;
  const acc = model.tables.find((t) => t.code === 'ACC')!;

  it('suggests the next type of the flow', () => {
    expect(suggestedNextType(stage, model)).toBe('domain');
    expect(suggestedNextType(acc, model)).toBe('dimension');
  });

  it('creates the table with a mapping whose SQL can be generated', () => {
    const { table, mapping } = deriveTable(acc, 'dimension', 'Account', model);
    expect(table).toMatchObject({ code: 'D_ACC', type: 'dimension', areas: acc.areas, descriptionCz: acc.descriptionCz });
    expect(table.columns.map((c) => c.code)).toEqual(['ACC_KEY', 'ACC_NUM', 'IBAN', 'OPEN_DT', 'CLOSE_DT', 'BAL_AMT', 'CUST_KEY', 'PROD_KEY', 'ACC_TP_KEY', 'CCY_KEY', 'VALID_FROM_TS', 'VALID_TO_TS', 'CURR_FLG', 'INS_TS', 'BATCH_ID']);
    expect(table.columns.find((c) => c.code === 'ACC_NUM')).toMatchObject({ bk: true, origin: 'user' });
    expect(mapping).toMatchObject({ id: 'MART_D_ACC_SCD2', target: 'D_ACC', pattern: 'scd2', sources: [{ table: 'ACC', alias: 'S' }] });
    expect(mapping.sourceSql).toBe('SELECT\n  S.ACC_NUM,\n  S.IBAN,\n  S.OPEN_DT,\n  S.CLOSE_DT,\n  S.BAL_AMT,\n  S.CUST_KEY,\n  S.PROD_KEY,\n  S.ACC_TP_KEY,\n  S.CCY_KEY\nFROM CORE.ACC S\n');
    const next = { ...model, tables: [...model.tables, table], mappings: [...model.mappings, mapping] };
    expect(loadSql(mapping, next).problems).toEqual([]);
    expect(validateModel(next).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('carries the source system and renames locked source codes through the glossary', () => {
    const locked = { ...stage, columns: stage.columns.map((c) => (c.code === 'EMAIL' ? { ...c, name: 'Email Address', code: 'MAIL', codeLocked: true } : c)) };
    const base = { ...model, tables: model.tables.map((t) => (t === stage ? locked : t)) };
    const { table, mapping } = deriveTable(locked, 'domain', 'Client', base);
    expect(table.code).toBe('CLNT');
    expect(table.columns.map((c) => c.code)).toContain('EMAIL_ADDR');
    expect(mapping.sourceSql).toContain('  S.MAIL AS EMAIL_ADDR,\n');
    expect(mapping.sourceSql).toContain('  S.SRC_SYS_CD\nFROM STG.STG_CUST S\n');
    expect(mapping.columns.at(-1)).toEqual({ target: 'SRC_SYS_CD', expression: 'SRC.SRC_SYS_CD' });
    // Staging has no business key, so the new table needs one before its merge can be generated.
    const next = { ...base, tables: [...base.tables, table] };
    expect(loadSql(mapping, next).problems.map((p) => p.message)).toEqual(['Vzor Merge / SCD1 potřebuje klíč: označte v tabulce CLNT sloupec jako BK a zadejte mu výraz.']);
    const keyed = { ...table, columns: table.columns.map((c) => (c.code === 'CUST_NUM' ? { ...c, bk: true } : c)) };
    expect(loadSql(mapping, { ...base, tables: [...base.tables, keyed] }).problems).toEqual([]);
  });
});

describe('moving columns', () => {
  it('moves one or more columns before another one', () => {
    const cols = ['a', 'b', 'c', 'd', 'e'];
    expect(moveColumns(cols, [3], 1)).toEqual(['a', 'd', 'b', 'c', 'e']);
    expect(moveColumns(cols, [0, 1], 5)).toEqual(['c', 'd', 'e', 'a', 'b']);
    expect(moveColumns(cols, [4, 1], 0)).toEqual(['b', 'e', 'a', 'c', 'd']);
    expect(moveColumns(cols, [1, 2], 2)).toBe(cols);
    expect(moveColumns(cols, [], 2)).toBe(cols);
    expect(moveColumns(cols, [9], 0)).toBe(cols);
  });
});

describe('test data grid', () => {
  const model = exampleModel();
  const stage = model.tables.find((t) => t.code === 'STG_CUST')!;

  it('converts between CSV and a grid', () => {
    const grid = csvToGrid('A;B\n1;"x;y"\n2\n');
    expect(grid).toEqual({ header: ['A', 'B'], rows: [['1', 'x;y'], ['2', '']] });
    expect(gridToCsv({ header: ['A', 'B'], rows: [['1', 'x,y'], ['', ''], [' pad', 'q"q']] })).toBe('A,B\n1,"x,y"\n" pad","q""q"\n');
    expect(gridToCsv({ header: [], rows: [] })).toBe('');
    expect(csvToGrid(gridToCsv(grid))).toEqual(grid);
    expect(defaultGridHeader(stage, model)).toEqual(['CUST_NUM', 'FRST_NM', 'LAST_NM', 'BIRTH_DT', 'EMAIL', 'CNTRY_CD']);
  });

  it('pastes spreadsheet cells, adding rows and matching a pasted header', () => {
    const grid = { header: ['CUST_NUM', 'FRST_NM', 'EMAIL'], rows: [['C1', 'Jan', '']] };
    expect(pasteIntoGrid(grid, { row: 0, col: 1 }, 'Eva\te@x.cz\textra\nPetr\tp@x.cz\r\n').rows).toEqual([
      ['C1', 'Eva', 'e@x.cz'],
      ['', 'Petr', 'p@x.cz'],
    ]);
    // A header in the clipboard decides the columns, wherever the paste starts.
    expect(pasteIntoGrid(grid, { row: 1, col: 2 }, 'email\tcust_num\na@x.cz\tC2\nb@x.cz\tC3').rows).toEqual([
      ['C1', 'Jan', ''],
      ['C2', '', 'a@x.cz'],
      ['C3', '', 'b@x.cz'],
    ]);
    expect(pasteIntoGrid(grid, { row: 0, col: 0 }, 'C9,"A, B"').rows[0]).toEqual(['C9', 'A, B', '']);
    const pasted = pasteIntoGrid({ header: defaultGridHeader(stage, model), rows: [] }, { row: 0, col: 0 }, 'C1\tJan\tNovák\t1980-01-01\t\tCZ');
    expect(testDataSql(stage, model, gridToCsv(pasted)).problems).toEqual([]);
  });
});

describe('flow of data through a table or a column', () => {
  const model = exampleModel();
  const show = (f: ReturnType<typeof dataFlow>) => ({ nodes: f.nodes.map((n) => `${n.level} ${n.key}${n.external ? ' ext' : ''}`), edges: f.edges.map((e) => `${e.from} → ${e.to} (${e.mappings.join(', ')})`).sort() });

  it('follows the mappings both ways from a table', () => {
    const withExternal = { ...model, mappings: [...model.mappings, { ...model.mappings[0], uid: 'x', id: 'STG_LOAD', target: 'STG_CUST', sources: [{ table: 'CRM.CUSTOMERS' }] }] };
    expect(show(dataFlow(withExternal, 'CUST'))).toEqual({
      nodes: ['-2 CRM.CUSTOMERS ext', '-1 REF_CNTRY', '-1 STG_CUST', '0 CUST', '1 CUST_H', '1 D_CUST'],
      edges: ['CRM.CUSTOMERS → STG_CUST (STG_LOAD)', 'CUST → CUST_H (HIST_CUST_H_SCD2)', 'CUST → D_CUST (MART_D_CUST_SCD2)', 'REF_CNTRY → CUST (CORE_CUST_MERGE)', 'STG_CUST → CUST (CORE_CUST_MERGE)'],
    });
    expect(dataFlow(model, 'D_CUST').nodes.map((n) => `${n.level} ${n.key}`)).toEqual(['-2 REF_CNTRY', '-2 STG_CUST', '-1 CUST', '-1 REF_CUST_SGMT', '0 D_CUST']);
    expect(dataFlow(model, 'NOWHERE')).toMatchObject({ start: 'NOWHERE', nodes: [{ key: 'NOWHERE', level: 0, external: true }], edges: [] });
  });

  it('follows one column through the expressions and the Source SQL', () => {
    const flow = show(dataFlow(model, 'CUST', 'EMAIL'));
    expect(flow.nodes[0]).toBe('-1 STG_CUST.EMAIL');
    expect(flow.nodes).toContain('0 CUST.EMAIL');
    expect(flow.nodes).toContain('1 CUST_H.EMAIL');
    expect(flow.edges).toContain('STG_CUST.EMAIL → CUST.EMAIL (CORE_CUST_MERGE)');
    expect(flow.nodes.every((n) => n.endsWith('.EMAIL'))).toBe(true);
    // From the far end the whole chain is upstream.
    expect(show(dataFlow(model, 'CUST_H', 'EMAIL')).nodes).toEqual(['-2 STG_CUST.EMAIL', '-1 CUST.EMAIL', '0 CUST_H.EMAIL']);
  });
});

describe('findings of the checks by column and relation', () => {
  it('names the columns and relations the issues are about', () => {
    const model = exampleModel();
    const tables = model.tables.map((t) =>
      t.code !== 'CUST'
        ? t
        : {
            ...t,
            columns: t.columns.map((c) => (c.code === 'EMAIL' ? { ...c, type: 'nonsense', descriptionCz: '' } : c)),
            relations: [...t.relations, { to: 'GONE', columns: [], cardinality: 'N:1' as const }],
          },
    );
    const issues = validateModel({ ...model, tables }).filter((i) => i.table === 'CUST');
    const columns = columnFindings(issues);
    expect(columns.get('EMAIL')).toEqual({ level: 'warning', text: 'Sloupec EMAIL má neznámý datový typ „nonsense“.\nSloupec nemá anglický popis.\nSloupec nemá český popis.' });
    expect([...relationFindings(issues)]).toEqual([[String(tables.find((t) => t.code === 'CUST')!.relations.length - 1), { level: 'error', text: 'Vazba odkazuje na neexistující tabulku GONE.' }]]);
    // A NOT NULL column without a value is marked in its mapping.
    const unmapped = { ...model, mappings: model.mappings.map((m) => (m.id === 'CORE_CUST_MERGE' ? { ...m, columns: m.columns.filter((c) => c.target !== 'LAST_NM') } : m)) };
    const found = columnFindings(validateModel(unmapped).filter((i) => i.mapping === 'CORE_CUST_MERGE'));
    expect([...found.keys()]).toEqual(model.tables.find((t) => t.code === 'CUST')!.columns.find((c) => c.code === 'LAST_NM')!.nullable === false ? ['LAST_NM'] : []);
  });
});

describe('descriptions without a period, findings by property', () => {
  it('reports descriptions ending with a period and removes the periods everywhere', () => {
    const model = exampleModel();
    expect(validateModel(model).filter((i) => i.rule === 'description_period')).toEqual([]);
    const tables = model.tables.map((t) =>
      t.code !== 'CUST' ? t : { ...t, descriptionEn: 'Bank customers.', descriptionCz: 'Zákazníci atd.', areas: [], columns: t.columns.map((c) => (c.code === 'EMAIL' ? { ...c, descriptionCz: 'E-mail…', descriptionEn: 'E-mail. ' } : c)) },
    );
    const tableTypes = model.standards.tableTypes.map((t) => (t.id !== 'stage' ? t : { ...t, mandatoryColumns: t.mandatoryColumns.map((c) => ({ ...c, descriptionCz: `${c.descriptionCz}.` })) }));
    const dotted = { ...model, tables, standards: { ...model.standards, tableTypes } };
    const found = validateModel(dotted).filter((i) => i.rule === 'description_period');
    expect(found.map((i) => `${i.table ?? '-'}: ${i.message}`)).toEqual([
      '-: Typ tabulky „Staging“: popisy standardních sloupců končí tečkou (LOAD_TS, SRC_SYS_CD, BATCH_ID).',
      'CUST: Anglický popis tabulky končí tečkou.',
      'CUST: Anglické popisy sloupců končí tečkou: EMAIL.',
    ]);
    const fields = fieldFindings(validateModel(dotted).filter((i) => i.table === 'CUST'));
    expect(fields.get('descriptionEn')).toEqual({ level: 'warning', text: 'Anglický popis tabulky končí tečkou.' });
    expect(fields.get('areas')).toEqual({ level: 'info', text: 'Tabulka není v žádné oblasti.' });

    const clean = stripDescriptionPeriods(dotted);
    expect(validateModel(clean).filter((i) => i.rule === 'description_period')).toEqual([]);
    const cust = clean.tables.find((t) => t.code === 'CUST')!;
    expect([cust.descriptionEn, cust.descriptionCz, cust.columns.find((c) => c.code === 'EMAIL')!.descriptionEn, cust.columns.find((c) => c.code === 'EMAIL')!.descriptionCz]).toEqual(['Bank customers', 'Zákazníci atd.', 'E-mail', 'E-mail…']);
    // Untouched objects keep their identity (the change detection relies on it).
    expect(clean.tables.find((t) => t.code === 'ACC')).toBe(dotted.tables.find((t) => t.code === 'ACC'));
    expect(stripDescriptionPeriods(model)).toBe(model);
  });
});

describe('usage of columns across the model', () => {
  it('counts where a column code is used, compares its descriptions and unifies them', () => {
    const model = exampleModel();
    const described = model.tables.map((t) =>
      t.code === 'CUST' ? { ...t, columns: t.columns.map((c) => (c.code === 'EMAIL' ? { ...c, descriptionEn: 'E-mail of the customer', descriptionCz: 'E-mail zákazníka' } : c)) } : t,
    );
    const usage = columnUsage({ tables: described });
    const email = usage.find((u) => u.code === 'EMAIL')!;
    expect(email.uses.map((u) => `${u.table.code}:${u.column.origin}`)).toEqual(['CUST:user', 'CUST_H:historized', 'STG_CUST:user']);
    expect(email).toMatchObject({ descriptionsEn: ['E-mail of the customer', ''], descriptionsCz: ['E-mail zákazníka', ''], inconsistent: true, standard: false });
    expect(email.types).toEqual(['string(200)']);
    expect(usage.find((u) => u.code === 'BATCH_ID')).toMatchObject({ standard: true });
    expect(usageCounts({ tables: described }).get('EMAIL')).toBe(3);

    const changed = unifyDescriptions({ tables: described }, 'EMAIL', { descriptionEn: 'E-mail of the customer', descriptionCz: 'E-mail zákazníka' });
    // The table that already has the texts and the historized copy are not rewritten.
    expect(changed.map((t) => t.code)).toEqual(['STG_CUST']);
    expect(changed[0].columns.find((c) => c.code === 'EMAIL')).toMatchObject({ descriptionEn: 'E-mail of the customer', descriptionCz: 'E-mail zákazníka' });
    expect(unifyDescriptions({ tables: described }, 'BATCH_ID', { descriptionEn: 'x' })).toEqual([]);
    expect(unifyDescriptions({ tables: described }, 'EMAIL', {}).map((t) => t.code)).toEqual(['CUST']);
  });
});

describe('automatic layout of a diagram', () => {
  const files = serializeModel(defaultModel());
  const large = createLargeExample({ tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] });
  const columnsOf = (positions: Map<string, { x: number; y: number }>) => {
    const byX = new Map<number, number>();
    for (const n of positions.values()) byX.set(n.x, (byX.get(n.x) ?? 0) + 1);
    return byX;
  };

  it('gives a layer with many tables several columns and keeps related tables together', () => {
    const positions = layoutDiagram(large, large.tables, [], 'all');
    expect(positions.size).toBe(large.tables.length);
    const columns = columnsOf(positions);
    // 104 tables in 5 layers: far more than one column per layer, and no column of dozens of tables.
    expect(columns.size).toBeGreaterThan(8);
    expect(Math.max(...columns.values())).toBeLessThan(16);
    // The layers still go from left to right.
    const x = (code: string) => positions.get(code)!.x;
    const first = (prefix: string) => Math.min(...large.tables.filter((t) => t.code.startsWith(prefix)).map((t) => x(t.code)));
    const last = (prefix: string) => Math.max(...large.tables.filter((t) => t.code.startsWith(prefix)).map((t) => x(t.code)));
    expect(last('STG_')).toBeLessThan(first('REF_'));
    // No two boxes overlap.
    const boxes = large.tables.map((t) => ({ ...positions.get(t.code)!, h: boxHeight(t, 'all') }));
    for (const a of boxes) for (const b of boxes) if (a !== b && a.x === b.x) expect(a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    // A small model keeps one column per layer when it fits.
    const small = exampleModel();
    expect(columnsOf(layoutDiagram(small, small.tables.filter((t) => t.code.startsWith('REF_')), [], 'all')).size).toBe(1);
    // Stored positions win: a moved table stays where the user put it.
    expect(layoutDiagram(large, large.tables, [{ table: 'CUST', x: 5000, y: 77 }], 'all').get('CUST')).toEqual({ table: 'CUST', x: 5000, y: 77 });
  });

  it('lays tables out by their relations, whatever the layers', () => {
    const model = exampleModel();
    const positions = layoutByRelations(model.tables, 'all');
    expect(positions.size).toBe(model.tables.length);
    const at = (code: string) => positions.get(code)!;
    // A referenced table is to the left of the table that refers to it.
    for (const t of model.tables) for (const r of t.relations) if (r.to !== t.code) expect(at(r.to).x, `${t.code} → ${r.to}`).toBeLessThan(at(t.code).x);
    const boxes = model.tables.map((t) => ({ ...at(t.code), h: boxHeight(t, 'all') }));
    for (const a of boxes) for (const b of boxes) if (a !== b && a.x === b.x) expect(a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    expect(layoutByRelations([], 'all').size).toBe(0);
  });
});

describe('tables tied to a selected one', () => {
  it('finds the direct ties, and the indirect ones without mixing the directions', () => {
    const model = exampleModel();
    const direct = relatedTables(model.tables, ['CUST'], false);
    // What CUST refers to, what refers to it, and its history.
    expect([...direct].sort()).toEqual(['ACC', 'CUST', 'CUST_H', 'REF_CNTRY', 'REF_CUST_SGMT']);
    const all = relatedTables(model.tables, ['CUST'], true);
    for (const code of direct) expect(all.has(code)).toBe(true);
    // Through ACC: its history and whatever refers to accounts. Not the other tables that merely share a reference table.
    expect(all.has('ACC_H')).toBe(true);
    expect(all.has('REF_ACC_TP')).toBe(false);
    expect(all.size).toBeGreaterThan(direct.size);
    expect([...relatedTables(model.tables, ['NOWHERE'], true)]).toEqual(['NOWHERE']);
    expect(relatedTables(model.tables, [], true).size).toBe(0);
  });
});

describe('impact of a change', () => {
  const model = exampleModel();
  const table = (code: string) => model.tables.find((t) => t.code === code)!;
  const texts = (items: { text: string }[]) => items.map((i) => i.text);

  it('lists what depends on a table', () => {
    const impact = texts(tableImpact(model, table('CUST')));
    expect(impact).toEqual(
      expect.arrayContaining([
        'Vazba z tabulky ACC (CUST_KEY → CUST_KEY)',
        'Historizovaná tabulka CUST_H se z ní synchronizuje',
        'Mapping CORE_CUST_MERGE tuto tabulku plní',
        'Mapping HIST_CUST_H_SCD2 z ní čte a plní tabulku CUST_H',
        'Mapping MART_D_CUST_SCD2 z ní čte a plní tabulku D_CUST',
      ]),
    );
    // A staging table with test data: its data go with it, and everything loaded from it is named.
    const stage = texts(tableImpact(model, table('STG_CUST')));
    expect(stage.some((x) => /^Testovací data \(\d+ řádků\)$/.test(x))).toBe(true);
    expect(stage).toContain('Mapping CORE_CUST_MERGE z ní čte a plní tabulku CUST');
    expect(stage.find((x) => x.startsWith('Dál po toku dat ovlivní:'))).toContain('D_CUST');
    // Nothing depends on a table nobody reads or refers to.
    expect(blocking(tableImpact({ ...model, mappings: [], testData: [], expected: [] }, table('CUST_H')))).toEqual([]);
  });

  it('lists what depends on a column', () => {
    const email = texts(columnImpact(model, table('CUST'), 'EMAIL'));
    expect(email).toEqual(expect.arrayContaining(['Mapping CORE_CUST_MERGE má pro sloupec výraz', 'Počítá se z něj CUST_H.EMAIL (mapping HIST_CUST_H_SCD2)', 'Sloupec je i v historizované tabulce CUST_H; změna se do ní propíše']));
    const key = columnImpact(model, table('CUST'), 'CUST_KEY');
    expect(texts(key)).toEqual(expect.arrayContaining(['Je primární klíč tabulky', 'Vazba z ACC.CUST_KEY']));
    expect(blocking(key).some((i) => i.kind === 'key')).toBe(false);
    // A column used only to join in a Source SQL is still found.
    expect(texts(columnImpact(model, table('REF_CNTRY'), 'CNTRY_CD'))).toContain('Source SQL mappingu CORE_CUST_MERGE sloupec čte');
    expect(impactLines(tableImpact(model, table('CUST')), 2).split('\n')).toHaveLength(3);
    expect(impactLines([])).toBe('');
  });
});
