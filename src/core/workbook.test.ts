import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createCoreExample } from './example.ts';
import { defaultModel } from './testing.ts';
import type { Model } from './types.ts';
import { validateModel } from './validate.ts';
import { importTemplate, importWorkbook, parseWorkbook } from './workbook.ts';
import { readXlsx, unzip, writeXlsx, zip } from './xlsx.ts';
import { serializeModel } from './yamlio.ts';

function exampleModel(): Model {
  const files = serializeModel(defaultModel());
  return createCoreExample({ tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] });
}

/** A ZIP as Excel writes it: deflated entries. */
function deflatedZip(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const data = deflateRawSync(enc.encode(text));
    const name = Buffer.from(path);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(enc.encode(text).length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(enc.encode(text).length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    parts.push(local, name, data);
    directory.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, ...directory, end]));
}

describe('xlsx', () => {
  it('writes a workbook it can read back', async () => {
    const sheets = [
      { name: 'Tabulky & <spol>', rows: [['Tabulka', '', 'Popis "CZ"'], [], ['A', 'x < y', 'řádek\ndruhý']] },
      { name: 'Prázdný', rows: [] },
    ];
    expect(await readXlsx(writeXlsx(sheets))).toEqual([
      { name: 'Tabulky & <spol>', rows: [['Tabulka', '', 'Popis "CZ"'], [], ['A', 'x < y', 'řádek\ndruhý']] },
      { name: 'Prázdný', rows: [] },
    ]);
    const files = await unzip(zip([['a/b.txt', new TextEncoder().encode('žluťoučký')]]));
    expect(new TextDecoder().decode(files.get('a/b.txt'))).toBe('žluťoučký');
  });

  it('reads a workbook as Excel writes it: compressed, shared strings, rich text, numbers, gaps', async () => {
    const data = deflatedZip({
      'xl/workbook.xml': '<workbook xmlns:r="x"><sheets><sheet name="Druhý" sheetId="2" r:id="rId2"/><sheet name="První" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
      'xl/sharedStrings.xml':
        '<sst><si><t>Tabulka</t></si><si><r><rPr><b/></rPr><t>Cust</t></r><r><t xml:space="preserve">omer &amp; Co</t></r><rPh><t>ignored</t></rPh></si><si><t/></si><si><t>a_x000D__x000A_b</t></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="3"><c r="B3"><v>42</v></c><c r="C3" t="b"><v>1</v></c><c r="D3" t="str"><f>A1</f><v>vzorec</v></c><c r="E3" s="2"/><c r="F3" t="s"><v>3</v></c></row></sheetData></worksheet>',
      'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row><c t="inlineStr"><is><t>x</t></is></c><c><v>1.5</v></c></row></sheetData></worksheet>',
    });
    expect(await readXlsx(data)).toEqual([
      { name: 'Druhý', rows: [['x', '1.5']] },
      { name: 'První', rows: [['Tabulka', '', 'Customer & Co'], [], ['', '42', 'TRUE', 'vzorec', '', 'a\nb']] },
    ]);
    await expect(readXlsx(new TextEncoder().encode('not a zip at all, just some text'))).rejects.toThrow('ZIP');
  });

  it('refuses an archive that inflates into something huge', async () => {
    // 120 MB of zeros compress to about a hundred kilobytes: the size is counted while inflating, not believed.
    const bomb = deflatedZip({ 'xl/workbook.xml': '\0'.repeat(120 * 1024 * 1024) });
    expect(bomb.length).toBeLessThan(1024 * 1024);
    await expect(readXlsx(bomb)).rejects.toThrow('příliš velký');
  }, 60000);
});

describe('import of a workbook', () => {
  const model = exampleModel();

  it('creates the tables of the template with the relation between them', async () => {
    const parsed = parseWorkbook(await readXlsx(writeXlsx(importTemplate())));
    expect(parsed.notes).toEqual([]);
    expect(parsed.tables.map((t) => `${t.name}/${t.title}:${t.columns.map((c) => c.name + (c.pk ? '*' : '') + (c.nullable ? '?' : '')).join(',')}`)).toEqual([
      'CUSTOMER/Customer:CUSTOMER_ID*,FULL_NAME,BIRTH_DATE?',
      'ACCOUNT/Account:ACCOUNT_ID*,CUSTOMER_ID,BALANCE?',
    ]);
    expect(parsed.relations).toEqual([{ fromTable: 'ACCOUNT', toTable: 'CUSTOMER', columns: [{ from: 'CUSTOMER_ID', to: 'CUSTOMER_ID' }], cardinality: 'N:1' }]);

    const { tables, notes } = importWorkbook(parsed, { type: 'stage' }, model);
    expect(notes).toEqual([]);
    expect(tables.map((t) => `${t.table.code}${t.taken ? ' taken' : ''}`)).toEqual(['STG_CUSTOMER', 'STG_ACCOUNT']);
    expect(tables[0].table).toMatchObject({ name: 'Customer', descriptionCz: 'Zákazníci ze zdrojového systému', descriptionEn: 'Customers of the source system' });
    expect(tables[0].table.columns[0]).toMatchObject({ code: 'CUSTOMER_ID', type: 'bigint', bk: true, nullable: false, descriptionCz: 'Identifikátor zákazníka', descriptionEn: 'Customer identifier' });
    expect(tables[1].table.relations).toEqual([{ name: 'STG_ACCOUNT_STG_CUSTOMER_FK', to: 'STG_CUSTOMER', columns: [{ from: 'CUSTOMER_ID', to: 'CUSTOMER_ID' }], cardinality: 'N:1' }]);
    // The imported tables fit into the model without errors.
    const next = { ...model, tables: [...model.tables, ...tables.map((t) => t.table)] };
    expect(validateModel(next).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('follows renamed codes: types and areas per table, codes from the glossary, references on columns', () => {
    const parsed = parseWorkbook([
      { name: 'Readme', rows: [['Tento sešit popisuje zdroj.']] },
      {
        name: 'Tables',
        rows: [
          ['Table Name', 'Table Type', 'Area', 'Description'],
          ['crm.customer_account', 'domain', 'Customer', 'Účty'],
          ['PAYMENT_ORDER', 'nonsense', 'Nowhere', ''],
        ],
      },
      {
        name: 'Columns',
        rows: [
          ['Export 1. 1. 2026'],
          [],
          ['Table', 'Column Name', 'Data Type', 'Nullable', 'Key', 'FK', 'Comment'],
          ['CUSTOMER_ACCOUNT', 'Account Number', 'varchar(34)', 'N', 'PK', '', 'Číslo účtu'],
          ['', 'Opening Date', 'date', 'Y', '', '', ''],
          ['', 'Customer Number', 'varchar(20)', 'NOT NULL', '', 'CUST', ''],
          ['PAYMENT_ORDER', 'ORDER_ID', 'NUMBER(12)', '', 'x', '', ''],
          ['PAYMENT_ORDER', 'ACCOUNT_NUMBER', 'varchar(34)', '', '', 'crm.customer_account(Account Number)', ''],
          ['PAYMENT_ORDER', 'CONTRA_ACCOUNT', 'varchar(34)', '', '', 'CUSTOMER_ACCOUNT.Account Number', ''],
          ['PAYMENT_ORDER', 'CONTRA_ACCOUNT', 'int', '', '', '', ''],
          ['PAYMENT_ORDER', 'BRANCH', 'int', '', '', 'BRANCH.ID', ''],
        ],
      },
    ]);
    expect(parsed.notes).toEqual(['List „Columns“: sloupec PAYMENT_ORDER.CONTRA_ACCOUNT je uveden vícekrát, platí první výskyt.', 'List „Readme“ přeskočen: v záhlaví jsem nenašel sloupce tabulek, sloupců ani vazeb.']);

    const { tables, notes } = importWorkbook(parsed, { type: 'stage', areas: ['customer'] }, model);
    const [account, order] = tables.map((t) => t.table);
    expect(account).toMatchObject({ code: 'CUST_ACC', type: 'domain', areas: ['customer'], descriptionCz: 'Účty' });
    expect(account.columns.slice(0, 4).map((c) => `${c.code}${c.bk ? ' bk' : ''}${c.nullable ? ' null' : ''}`)).toEqual(['CUST_ACC_KEY', 'ACC_NUM bk', 'OPEN_DT null', 'CUST_NUM']);
    // A table of the model is referenced by its code; without a target column its business key is taken.
    expect(account.relations).toEqual([{ name: 'CUST_ACC_CUST_FK', to: 'CUST', columns: [{ from: 'CUST_NUM', to: 'CUST_NUM' }], cardinality: 'N:1' }]);
    expect(order).toMatchObject({ code: 'STG_PAYMENT_ORDER', type: 'stage', areas: ['customer'] });
    expect(order.relations).toEqual([
      { name: 'STG_PAYMENT_ORDER_CUST_ACC_FK', to: 'CUST_ACC', columns: [{ from: 'ACCOUNT_NUMBER', to: 'ACC_NUM' }], cardinality: 'N:1' },
      { name: 'STG_PAYMENT_ORDER_CUST_ACC_FK_2', to: 'CUST_ACC', columns: [{ from: 'CONTRA_ACCOUNT', to: 'ACC_NUM' }], cardinality: 'N:1' },
    ]);
    expect(notes.slice(2)).toEqual([
      'Tabulka PAYMENT_ORDER: typ tabulky „nonsense“ neznám, použit typ zvolený v dialogu.',
      'Tabulka PAYMENT_ORDER: oblast „Nowhere“ v modelu není.',
      'Vazba PAYMENT_ORDER → BRANCH: tabulku BRANCH jsem nenašel v souboru ani v modelu, vazba přeskočena.',
    ]);
    const next = { ...model, tables: [...model.tables, account, order] };
    expect(validateModel(next).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('reads one sheet per table and a list of relations with composite keys', () => {
    const parsed = parseWorkbook([
      { name: 'ORDER_ITEM', rows: [['Name', 'Type', 'PK'], ['ORDER_ID', 'int', 'yes'], ['LINE_NO', 'int', 'yes'], ['QTY', 'int', '']] },
      { name: 'SHIPMENT', rows: [['Name', 'Type'], ['SHIPMENT_ID', 'int'], ['ORDER_ID', 'int'], ['LINE_NO', 'int'], ['PREV_ORDER_ID', 'int'], ['PREV_LINE_NO', 'int']] },
      {
        name: 'Relations',
        rows: [
          ['Child Table', 'Child Column', 'Parent Table', 'Parent Column', 'Constraint', 'Cardinality'],
          ['SHIPMENT', 'ORDER_ID', 'ORDER_ITEM', 'ORDER_ID', 'FK_ITEM', '1:1'],
          ['SHIPMENT', 'LINE_NO', 'ORDER_ITEM', 'LINE_NO', 'FK_ITEM', ''],
          ['SHIPMENT', 'PREV_ORDER_ID, PREV_LINE_NO', 'ORDER_ITEM', '', '', ''],
          ['SHIPMENT', 'QTY', 'ORDER_ITEM', 'QTY', '', ''],
          ['SHIPMENT', 'ORDER_ID', 'ORDER_ITEM', '', '', ''],
          ['NOWHERE', 'X', 'ORDER_ITEM', 'QTY', '', ''],
        ],
      },
    ]);
    const { tables, notes } = importWorkbook(parsed, { type: 'stage', keepCodes: true }, { ...model, tables: [...model.tables, { ...model.tables[0], code: 'STG_ORDER_ITEM', uid: 'x' }] });
    expect(tables.map((t) => `${t.table.code}${t.taken ? ' taken' : ''}`)).toEqual(['STG_ORDER_ITEM taken', 'STG_SHIPMENT']);
    expect(tables[1].table.relations).toEqual([]);
    const fresh = importWorkbook(parsed, { type: 'stage', keepCodes: true }, model);
    expect(fresh.tables[1].table.relations).toEqual([
      { name: 'FK_ITEM', to: 'STG_ORDER_ITEM', columns: [{ from: 'ORDER_ID', to: 'ORDER_ID' }, { from: 'LINE_NO', to: 'LINE_NO' }], cardinality: '1:1' },
      { name: 'STG_SHIPMENT_STG_ORDER_ITEM_FK', to: 'STG_ORDER_ITEM', columns: [{ from: 'PREV_ORDER_ID', to: 'ORDER_ID' }, { from: 'PREV_LINE_NO', to: 'LINE_NO' }], cardinality: 'N:1' },
    ]);
    expect(fresh.notes).toEqual([
      'Vazba SHIPMENT → ORDER_ITEM: sloupec SHIPMENT.QTY v souboru není, vazba přeskočena.',
      'Vazba SHIPMENT → ORDER_ITEM: není uveden cílový sloupec a tabulka ORDER_ITEM nemá jednosloupcový klíč, vazba přeskočena.',
      'Vazba NOWHERE → ORDER_ITEM: tabulka NOWHERE v souboru není, vazba přeskočena.',
    ]);
    expect(notes.length).toBeGreaterThan(0);
  });
});
