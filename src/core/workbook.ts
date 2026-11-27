import { importTable, type ImportedTable, type ParsedColumn, type ParsedTable } from './importer.ts';
import { createContext, findTableType } from './tables.ts';
import type { Cardinality, Model, Relation, Table } from './types.ts';
import type { Sheet } from './xlsx.ts';
import { t } from './i18n.ts';

/**
 * Importing several tables with their relations from a workbook (.xlsx). Sheets are recognized by
 * their header row, not by their names:
 *  - a list of columns (headers "column" and "type"; the table is a column of the sheet, or the
 *    sheet itself is one table), optionally with a reference "TABLE.COLUMN" on a column,
 *  - a list of tables (name, table type, area, descriptions),
 *  - a list of relations (table, column, target table, target column).
 */

export interface ParsedRelation {
  /** Child table and parent table as named in the workbook. */
  fromTable: string;
  toTable: string;
  /** Without `to` the column references the key of the parent table. */
  columns: { from: string; to?: string }[];
  name?: string;
  cardinality?: Cardinality;
}

export interface WorkbookTable extends ParsedTable {
  /** Table type and areas as written in the workbook (id or name). */
  type?: string;
  areas?: string[];
}

export interface ParsedWorkbook {
  tables: WorkbookTable[];
  relations: ParsedRelation[];
  /** What was skipped or not understood, for the user. */
  notes: string[];
}

type Field =
  | 'table'
  | 'column'
  | 'name'
  | 'type'
  | 'tableType'
  | 'area'
  | 'nullable'
  | 'notNull'
  | 'pk'
  | 'desc'
  | 'descCz'
  | 'descEn'
  | 'ref'
  | 'toTable'
  | 'toColumn'
  | 'cardinality'
  | 'relName';

const HEADERS: Record<Field, string[]> = {
  table: ['table', 'table name', 'table code', 'tabulka', 'nazev tabulky', 'kod tabulky', 'entity', 'entita', 'from table', 'child table', 'fk table', 'z tabulky', 'podrizena tabulka'],
  column: ['column', 'column name', 'column code', 'sloupec', 'nazev sloupce', 'kod sloupce', 'attribute', 'atribut', 'field', 'pole', 'from column', 'child column', 'fk column', 'ze sloupce', 'podrizeny sloupec'],
  name: ['name', 'nazev', 'english name', 'anglicky nazev', 'business name', 'logical name', 'logicky nazev'],
  type: ['type', 'typ', 'data type', 'datatype', 'datovy typ'],
  tableType: ['table type', 'typ tabulky'],
  area: ['area', 'areas', 'subject area', 'oblast', 'oblasti'],
  nullable: ['nullable', 'null'],
  notNull: ['not null', 'mandatory', 'required', 'povinny', 'povinne', 'povinny sloupec'],
  pk: ['pk', 'primary key', 'primarni klic', 'key', 'klic'],
  desc: ['description', 'popis', 'comment', 'komentar'],
  descCz: ['description cz', 'description cs', 'popis cz', 'popis cs', 'cesky popis', 'popis cesky'],
  descEn: ['description en', 'popis en', 'anglicky popis', 'popis anglicky', 'english description'],
  ref: ['fk', 'foreign key', 'references', 'reference', 'cizi klic', 'vazba', 'odkaz', 'odkazuje na'],
  toTable: ['to table', 'ref table', 'referenced table', 'references table', 'parent table', 'pk table', 'target table', 'cilova tabulka', 'na tabulku', 'nadrizena tabulka'],
  toColumn: ['to column', 'ref column', 'referenced column', 'references column', 'parent column', 'pk column', 'target column', 'cilovy sloupec', 'na sloupec', 'nadrizeny sloupec'],
  cardinality: ['cardinality', 'kardinalita'],
  relName: ['relation', 'relation name', 'constraint', 'constraint name', 'fk name', 'nazev vazby'],
};

const FIELD_OF = new Map<string, Field>(Object.entries(HEADERS).flatMap(([field, titles]) => titles.map((t) => [t, field as Field] as [string, Field])));

/** "Datový typ" → "datovy typ". */
const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const YES = /^(y|yes|a|ano|true|1|x|✓|✔)$/i;
const NO = /^(n|no|ne|false|0|-)$/i;

/** Table name without the schema and quotes. */
const bareName = (text: string) =>
  text
    .trim()
    .split('.')
    .pop()!
    .replace(/^["`[]|["`\]]$/g, '')
    .trim();

const list = (text: string) =>
  text
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);

interface Located {
  /** Index of the header row. */
  row: number;
  fields: Map<Field, number>;
}

/** The header is the row within the first rows of the sheet with the most known titles (at least two). */
function locateHeader(sheet: Sheet): Located | undefined {
  let best: Located | undefined;
  for (let row = 0; row < Math.min(sheet.rows.length, 15); row++) {
    const fields = new Map<Field, number>();
    sheet.rows[row].forEach((cell, i) => {
      const field = FIELD_OF.get(normalize(cell));
      if (field && !fields.has(field)) fields.set(field, i);
    });
    if (fields.size >= 2 && fields.size > (best?.fields.size ?? 0)) best = { row, fields };
  }
  return best;
}

/** Tables and relations found in the sheets of a workbook. */
export function parseWorkbook(sheets: Sheet[]): ParsedWorkbook {
  const tables = new Map<string, WorkbookTable>();
  const notes: string[] = [];
  const tableOf = (name: string): WorkbookTable => {
    const key = name.toUpperCase();
    if (!tables.has(key)) tables.set(key, { name, columns: [] });
    return tables.get(key)!;
  };
  /** References written on a column are read once all tables are known. */
  const columnRefs: { table: string; column: string; ref: string }[] = [];
  const relations: ParsedRelation[] = [];
  const located = sheets.map((sheet) => ({ sheet, header: locateHeader(sheet) }));
  // Lists of tables first: they decide the order of the tables.
  const kind = (h: Located) => {
    const has = (f: Field) => h.fields.has(f);
    if ((has('column') || (has('name') && !has('table'))) && has('type')) return 'columns';
    if (has('toTable') && has('table')) return 'relations';
    if (has('table') && !has('column')) return 'tables';
    return undefined;
  };

  for (const pass of ['tables', 'columns', 'relations'] as const) {
    for (const { sheet, header } of located) {
      if (!header || kind(header) !== pass) continue;
      const rows = sheet.rows.slice(header.row + 1);
      const at = (row: string[], field: Field) => (header.fields.has(field) ? (row[header.fields.get(field)!] ?? '').trim() : '');
      if (pass === 'tables') {
        for (const row of rows) {
          const name = bareName(at(row, 'table'));
          if (!name) continue;
          const table = tableOf(name);
          const type = at(row, 'tableType') || at(row, 'type');
          const areas = list(at(row, 'area'));
          if (at(row, 'name')) table.title = at(row, 'name');
          if (type) table.type = type;
          if (areas.length) table.areas = areas;
          if (at(row, 'descCz') || at(row, 'desc')) table.descriptionCz = at(row, 'descCz') || at(row, 'desc');
          if (at(row, 'descEn')) table.descriptionEn = at(row, 'descEn');
        }
      } else if (pass === 'columns') {
        const nameField: Field = header.fields.has('column') ? 'column' : 'name';
        // Without a column for the table the sheet is one table; a table written once (merged cells) holds for the rows under it.
        let current = header.fields.has('table') ? '' : sheet.name.trim();
        for (const row of rows) {
          current = bareName(at(row, 'table')) || current;
          const name = at(row, nameField);
          if (!name || !current) continue;
          const table = tableOf(current);
          if (table.columns.some((c) => c.name.toUpperCase() === name.toUpperCase())) {
            notes.push(t('List „{name}“: sloupec {current}.{name2} je uveden vícekrát, platí první výskyt.', { name: sheet.name, current, name2: name }));
            continue;
          }
          const rawType = at(row, 'type');
          const pk = YES.test(at(row, 'pk')) || /\bpk\b/i.test(at(row, 'pk'));
          const nullableCell = at(row, 'nullable');
          const notNull = pk || /\bNOT\s+NULL\b/i.test(rawType) || YES.test(at(row, 'notNull')) || /^not\s+null$/i.test(nullableCell) || NO.test(nullableCell);
          const column: ParsedColumn = { name, type: rawType.replace(/\bNOT\s+NULL\b|\bNULL\b/gi, '').trim() || 'string', nullable: !notNull, pk };
          const title = nameField === 'column' ? at(row, 'name') : '';
          if (title) column.title = title;
          if (at(row, 'descCz') || at(row, 'desc')) column.description = at(row, 'descCz') || at(row, 'desc');
          if (at(row, 'descEn')) column.descriptionEn = at(row, 'descEn');
          table.columns.push(column);
          if (at(row, 'toTable')) relations.push({ fromTable: current, toTable: bareName(at(row, 'toTable')), columns: [{ from: name, ...(at(row, 'toColumn') ? { to: at(row, 'toColumn') } : {}) }] });
          else if (at(row, 'ref')) columnRefs.push({ table: current, column: name, ref: at(row, 'ref') });
        }
      } else {
        let current = '';
        for (const row of rows) {
          current = bareName(at(row, 'table')) || current;
          const toTable = bareName(at(row, 'toTable'));
          const from = list(at(row, 'column'));
          const to = list(at(row, 'toColumn'));
          if (!current || !toTable) continue;
          if (to.length && to.length !== from.length) {
            notes.push(t('List „{name}“: vazba {current} → {toTable} má jiný počet sloupců na každé straně, přeskočena.', { name: sheet.name, current, toTable }));
            continue;
          }
          const name = at(row, 'relName') || at(row, 'name') || undefined;
          const cardinality: Cardinality | undefined = /1\s*[:.]\s*1/.test(at(row, 'cardinality')) ? '1:1' : at(row, 'cardinality') ? 'N:1' : undefined;
          const columns = from.map((f, i) => ({ from: f, ...(to[i] ? { to: to[i] } : {}) }));
          // Rows with the same relation name are columns of one (composite) relation.
          const same = name ? relations.find((r) => r.name === name && r.fromTable.toUpperCase() === current.toUpperCase() && r.toTable.toUpperCase() === toTable.toUpperCase()) : undefined;
          if (same) same.columns.push(...columns);
          else relations.push({ fromTable: current, toTable, columns, ...(name ? { name } : {}), ...(cardinality ? { cardinality } : {}) });
        }
      }
    }
  }
  for (const { sheet, header } of located) {
    if (sheet.rows.some((r) => r.some(Boolean)) && (!header || !kind(header))) notes.push(t('List „{name}“ přeskočen: v záhlaví jsem nenašel sloupce tabulek, sloupců ani vazeb.', { name: sheet.name }));
  }

  // "TABLE.COLUMN", "TABLE(COLUMN)", "SCHEMA.TABLE" or just "TABLE".
  for (const { table, column, ref } of columnRefs) {
    const call = /^(.*?)\s*\(\s*([^)]+?)\s*\)$/.exec(ref);
    const parts = ref.split('.').map((p) => bareName(p));
    let toTable: string;
    let to: string | undefined;
    if (call) [toTable, to] = [bareName(call[1]), call[2]];
    else if (parts.length === 1 || (tables.has(parts.at(-1)!.toUpperCase()) && !tables.has(parts.at(-2)!.toUpperCase()))) toTable = parts.at(-1)!;
    else [toTable, to] = [parts.at(-2)!, parts.at(-1)!];
    if (toTable) relations.push({ fromTable: table, toTable, columns: [{ from: column, ...(to ? { to } : {}) }] });
  }
  return { tables: [...tables.values()], relations, notes };
}

export interface WorkbookOptions {
  /** Table type and areas of the tables for which the workbook does not give them. */
  type: string;
  areas?: string[];
  /** undefined = by the type of each table: staging keeps the source names, other types use the glossary. */
  keepCodes?: boolean;
}

export interface ImportedWorkbookTable extends ImportedTable {
  /** The code is already used in the model or by an earlier table of the workbook; the table is not created. */
  taken: boolean;
}

export interface ImportedWorkbook {
  tables: ImportedWorkbookTable[];
  notes: string[];
}

/** Builds the tables of a workbook and the relations between them (and to tables already in the model). */
export function importWorkbook(parsed: ParsedWorkbook, options: WorkbookOptions, model: Model): ImportedWorkbook {
  const ctx = createContext(model);
  const notes = [...parsed.notes];
  const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();
  const codes = new Set(model.tables.map((t) => t.code));

  const tables: ImportedWorkbookTable[] = parsed.tables.map((p) => {
    let type = options.type;
    if (p.type) {
      const found = model.standards.tableTypes.find((t) => same(t.id, p.type!) || same(t.name, p.type!));
      if (found) type = found.id;
      else notes.push(t('Tabulka {name}: typ tabulky „{type}“ neznám, použit typ zvolený v dialogu.', { name: p.name, type: p.type }));
    }
    let areas = options.areas ?? [];
    if (p.areas) {
      const ids: string[] = [];
      for (const a of p.areas) {
        const area = model.areas.find((x) => same(x.id, a) || same(x.name, a));
        if (area) ids.push(area.id);
        else notes.push(t('Tabulka {name}: oblast „{a}“ v modelu není.', { name: p.name, a }));
      }
      if (ids.length) areas = [...new Set(ids)];
    }
    const keepCodes = options.keepCodes ?? !!findTableType(model.standards, type)?.mandatoryColumns.some((c) => c.role === 'load_ts');
    const imported = importTable(p, { type, areas, keepCodes }, ctx);
    const taken = codes.has(imported.table.code);
    codes.add(imported.table.code);
    return { ...imported, taken };
  });

  const findImported = (name: string) => {
    const i = parsed.tables.findIndex((p) => same(p.name, bareName(name)));
    return i < 0 ? undefined : { parsed: parsed.tables[i], imported: tables[i] };
  };
  for (const r of parsed.relations) {
    const label = `Vazba ${r.fromTable} → ${r.toTable}`;
    const child = findImported(r.fromTable);
    if (!child) {
      notes.push(t('{label}: tabulka {fromTable} v souboru není, vazba přeskočena.', { label, fromTable: r.fromTable }));
      continue;
    }
    const source = findImported(r.toTable);
    // The table the relation will really point to: one with that code already in the model wins over the imported one.
    const code = source?.imported.table.code;
    const parent: Table | undefined =
      (code ? (model.tables.find((t) => t.code === code) ?? tables.find((t) => t.table.code === code)?.table) : undefined) ??
      model.tables.find((t) => same(t.code, bareName(r.toTable)) || same(t.name, bareName(r.toTable)));
    if (!parent) {
      notes.push(t('{label}: tabulku {toTable} jsem nenašel v souboru ani v modelu, vazba přeskočena.', { label, toTable: r.toTable }));
      continue;
    }
    const parentColumn = (name: string) => {
      const mapped = source?.imported.columnCodes.get(name.trim().toUpperCase());
      return (parent.columns.find((c) => c.code === mapped) ?? parent.columns.find((c) => same(c.code, name) || same(c.name, name)))?.code;
    };
    // Without target columns: the key of the parent as the source knows it.
    const keys = source ? source.parsed.columns.filter((c) => c.pk).map((c) => c.name) : parent.columns.filter((c) => (parent.columns.some((x) => x.bk) ? c.bk : c.pk)).map((c) => c.code);
    const columns: Relation['columns'] = [];
    let problem = '';
    r.columns.forEach((rc, i) => {
      const from = child.imported.columnCodes.get(rc.from.trim().toUpperCase());
      const toName = rc.to ?? (keys.length === r.columns.length ? keys[i] : undefined);
      const to = toName === undefined ? undefined : parentColumn(toName);
      if (!from) problem ||= t('sloupec {fromTable}.{from} v souboru není', { fromTable: r.fromTable, from: rc.from });
      else if (toName === undefined) problem ||= t('není uveden cílový sloupec a tabulka {toTable} nemá {p1}', { toTable: r.toTable, p1: r.columns.length === 1 ? t('jednosloupcový klíč') : t('klíč o stejném počtu sloupců') });
      else if (!to) problem ||= `sloupec ${r.toTable}.${toName} neexistuje`;
      else columns.push({ from, to });
    });
    if (problem || columns.length === 0) {
      notes.push(t('{label}: {p1}, vazba přeskočena.', { label, p1: problem || t('chybí sloupce') }));
      continue;
    }
    const table = child.imported.table;
    if (table.relations.some((x) => x.to === parent.code && JSON.stringify(x.columns) === JSON.stringify(columns))) continue;
    let name = r.name ?? `${table.code}_${parent.code}_FK`;
    for (let n = 2; table.relations.some((x) => x.name === name); n++) name = `${r.name ?? `${table.code}_${parent.code}_FK`}_${n}`;
    child.imported.table = { ...table, relations: [...table.relations, { name, to: parent.code, columns, cardinality: r.cardinality ?? 'N:1' }] };
  }
  return { tables, notes };
}

/** A workbook showing the expected layout, with a small example to overwrite. */
export function importTemplate(): Sheet[] {
  return [
    {
      name: 'Tabulky',
      rows: [
        ['Tabulka', 'Název', 'Typ tabulky', 'Oblast', 'Popis CZ', 'Popis EN'],
        ['CUSTOMER', 'Customer', '', '', 'Zákazníci ze zdrojového systému', 'Customers of the source system'],
        ['ACCOUNT', 'Account', '', '', 'Účty zákazníků', 'Customer accounts'],
      ],
    },
    {
      name: 'Sloupce',
      rows: [
        ['Tabulka', 'Sloupec', 'Datový typ', 'PK', 'Povinný', 'Popis CZ', 'Popis EN'],
        ['CUSTOMER', 'CUSTOMER_ID', 'NUMBER(10)', 'ano', 'ano', 'Identifikátor zákazníka', 'Customer identifier'],
        ['CUSTOMER', 'FULL_NAME', 'VARCHAR(200)', '', 'ano', 'Celé jméno', 'Full name'],
        ['CUSTOMER', 'BIRTH_DATE', 'DATE', '', '', 'Datum narození', 'Date of birth'],
        ['ACCOUNT', 'ACCOUNT_ID', 'NUMBER(10)', 'ano', 'ano', 'Identifikátor účtu', 'Account identifier'],
        ['ACCOUNT', 'CUSTOMER_ID', 'NUMBER(10)', '', 'ano', 'Majitel účtu', 'Owner of the account'],
        ['ACCOUNT', 'BALANCE', 'DECIMAL(18,2)', '', '', 'Zůstatek', 'Balance'],
      ],
    },
    {
      name: 'Vazby',
      rows: [
        ['Tabulka', 'Sloupec', 'Cílová tabulka', 'Cílový sloupec', 'Kardinalita', 'Název vazby'],
        ['ACCOUNT', 'CUSTOMER_ID', 'CUSTOMER', 'CUSTOMER_ID', 'N:1', ''],
      ],
    },
  ];
}
