import { columnRenames } from './mappings.ts';
import { columnType, isDatabaseGenerated, qualifiedName, roleValue, type GeneratedSql, type Problem } from './sqlgen.ts';
import { columnRoles } from './tables.ts';
import type { Column, Model, SqlDialect, Table, TestData } from './types.ts';
import { t } from './i18n.ts';

/**
 * Test data: a small CSV per table (header = column codes) kept in the model folder.
 * It is turned into INSERT statements for the in-browser DuckDB.
 */

/**
 * Values test rows get in technical columns the CSV leaves out. The load time is a fixed literal:
 * test data stays reproducible, reference rows are valid "from the past", and DuckDB-WASM cannot
 * cast CURRENT_TIMESTAMP (a timestamp with time zone) to a date without its ICU extension.
 */
const TEST_PARAMS = { batchId: '0', loadTs: "TIMESTAMP '2000-01-01 00:00:00'" };
const TEST_TEXT = "'TEST'";

function detectDelimiter(line: string): string {
  let best = ',';
  let bestCount = 0;
  for (const d of [',', ';', '\t']) {
    const count = line.split(d).length - 1;
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

export interface ParsedCsv {
  header: string[];
  /** Data rows with the number of the line they start on (1-based). */
  rows: { line: number; cells: string[] }[];
}

/** RFC 4180 parser: quoted fields, doubled quotes, line breaks in quotes. Delimiter is `,`, `;` or tab. */
export function parseCsv(text: string): ParsedCsv {
  const clean = text.replace(/^﻿/, '');
  const delimiter = detectDelimiter(clean.split('\n', 1)[0]);
  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  const endRecord = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim() !== '')) records.push({ line: startLine, cells });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '\n') line++;
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) {
      cells.push(cell);
      cell = '';
    } else if (ch === '\n') {
      endRecord();
      startLine = line;
    } else if (ch !== '\r') cell += ch;
  }
  endRecord();
  const [head, ...rows] = records;
  return { header: (head?.cells ?? []).map((c) => c.trim()), rows };
}

/** Test data as a grid: column codes and rows of cell texts (an empty cell is NULL). */
export interface Grid {
  header: string[];
  rows: string[][];
}

export function csvToGrid(csv: string): Grid {
  const { header, rows } = parseCsv(csv);
  return { header, rows: rows.map((r) => header.map((_, i) => r.cells[i] ?? '')) };
}

/** CSV text of a grid; rows without any value are dropped. */
export function gridToCsv(grid: Grid): string {
  if (grid.header.length === 0) return '';
  const quote = (v: string) => (/[",;\n\r\t]/.test(v) || v !== v.trim() ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = grid.rows.filter((r) => r.some((c) => c !== ''));
  return [grid.header, ...rows].map((r) => r.map(quote).join(',')).join('\n') + '\n';
}

/**
 * Pastes clipboard text (cells separated by tabs, as copied from a spreadsheet, or CSV) into the
 * grid starting at the given cell. Rows are added as needed; cells past the last column are dropped.
 * When the first pasted row is a header of the grid's columns, the cells go under those columns.
 */
export function pasteIntoGrid(grid: Grid, at: { row: number; col: number }, text: string): Grid {
  const lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
  const cellsOf = (line: string) => (line.includes('\t') ? line.split('\t') : parseCsv(`${line}\n`).header);
  let block = lines.map(cellsOf);
  if (block.length === 0) return grid;
  const upper = grid.header.map((h) => h.toUpperCase());
  let target = block[0].map((_, i) => at.col + i);
  const first = block[0].map((c) => c.trim().toUpperCase());
  if (block.length > 1 && first.every((c) => upper.includes(c)) && new Set(first).size === first.length) {
    target = first.map((c) => upper.indexOf(c));
    block = block.slice(1);
  }
  const rows = grid.rows.map((r) => [...r]);
  block.forEach((cells, i) => {
    const row = (rows[at.row + i] ??= grid.header.map(() => ''));
    cells.forEach((cell, j) => {
      if (target[j] !== undefined && target[j] < grid.header.length) row[target[j]] = cell;
    });
  });
  return { header: grid.header, rows };
}

/** Header of an empty grid for a table: the columns test data normally has to supply. */
export function defaultGridHeader(table: Table, model: Model): string[] {
  return inputColumns(table, model).map((c) => c.code);
}

/** Columns a CSV has to supply: everything except generated keys and columns filled by their role. */
function inputColumns(table: Table, model: Model): Column[] {
  const roles = columnRoles(table, model);
  return table.columns.filter((c) => {
    const role = roles.get(c.code);
    if (isDatabaseGenerated(c, role) || role === 'source_system' || role === 'record_hash') return false;
    return roleValue('duckdb', c, role, TEST_PARAMS) === undefined;
  });
}

function sampleValue(c: Column, n: number): string {
  const m = /^\s*([a-z]+)\s*(?:\(\s*(\d+))?/i.exec(c.type);
  switch (m?.[1].toLowerCase()) {
    case 'integer':
    case 'bigint':
      return String(n);
    case 'decimal':
      return `${n * 100}.50`;
    case 'date':
      return `2024-01-0${n}`;
    case 'timestamp':
      return `2024-01-0${n} 08:00:00`;
    case 'boolean':
      return n % 2 ? 'true' : 'false';
    default: {
      const text = `${c.name} ${n}`;
      const max = m?.[2] ? Number(m[2]) : text.length;
      return max >= text.length ? text : `${n}`.slice(0, max);
    }
  }
}

/** A starting CSV for a table: header of the columns to fill in and three rows made up from the column types. */
export function sampleCsv(table: Table, model: Model): string {
  const cols = inputColumns(table, model);
  if (cols.length === 0) return '';
  const quote = (v: string) => (/[",;\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [cols.map((c) => c.code).join(',')];
  for (let n = 1; n <= 3; n++) lines.push(cols.map((c) => quote(sampleValue(c, n))).join(','));
  return `${lines.join('\n')}\n`;
}

/**
 * INSERT of the CSV rows into the table. An empty cell is NULL. Columns the CSV leaves out get
 * the value of their role (timestamps, batch 0, validity…), a generated key or NULL.
 */
export function testDataSql(table: Table, model: Model, csv: string, dialect: SqlDialect = 'duckdb'): GeneratedSql {
  const problems: Problem[] = [];
  const { header, rows } = parseCsv(csv);
  if (header.length === 0) return { sql: '', problems };

  const byCode = new Map(table.columns.map((c) => [c.code.toUpperCase(), c]));
  const columns = header.map((h) => byCode.get(h.toUpperCase()));
  const unknown = header.filter((_, i) => !columns[i]);
  if (unknown.length) problems.push({ level: 'error', message: `Sloupce ${unknown.join(', ')} v tabulce ${table.code} nejsou.` });
  const duplicate = header.filter((h, i) => header.findIndex((x) => x.toUpperCase() === h.toUpperCase()) !== i);
  if (duplicate.length) problems.push({ level: 'error', message: t('Sloupec {p0} je v hlavičce vícekrát.', { p0: duplicate[0] }) });
  for (const r of rows) {
    if (r.cells.length !== header.length) {
      problems.push({ level: 'error', message: t('Řádek {line} má {n} hodnot, hlavička má {n2} sloupců.', { line: r.line, n: r.cells.length, n2: header.length }) });
      break;
    }
  }
  if (problems.length) return { sql: '', problems };
  if (rows.length === 0) return { sql: '', problems: [{ level: 'warning', message: t('CSV má jen hlavičku, žádné řádky.') }] };

  const roles = columnRoles(table, model);
  const present = new Set(columns.map((c) => c!.code));
  const extraCols: string[] = [];
  const extraValues: string[] = [];
  for (const c of table.columns) {
    if (present.has(c.code)) continue;
    const role = roles.get(c.code);
    const value = role === 'source_system' || role === 'record_hash' ? TEST_TEXT : roleValue(dialect, c, role, TEST_PARAMS);
    if (value !== undefined) {
      extraCols.push(c.code);
      extraValues.push(value);
    } else if (c.nullable === false && !isDatabaseGenerated(c, role)) {
      problems.push({ level: 'warning', message: t('Povinný sloupec {code} v datech chybí.', { code: c.code }) });
    }
  }

  const literal = (c: Column, raw: string) => {
    if (raw.trim() === '') return 'NULL';
    const text = `'${raw.replace(/'/g, "''")}'`;
    return /^\s*(string|text)\b/i.test(c.type) ? text : `CAST(${text.trim()} AS ${columnType(dialect, c)})`;
  };
  const tuples = rows.map((r) => `  (${[...r.cells.map((cell, i) => literal(columns[i]!, cell)), ...extraValues].join(', ')})`);
  const names = [...columns.map((c) => c!.code), ...extraCols].join(', ');
  return { sql: `INSERT INTO ${qualifiedName(table, model)} (${names})\nVALUES\n${tuples.join(',\n')};`, problems };
}

/** Replaces (or, with an empty CSV, removes) the test data of one table. */
export function setTestData(testData: TestData[], table: string, csv: string): TestData[] {
  const rest = testData.filter((d) => d.table !== table);
  return csv.trim() ? [...rest, { table, csv }].sort((a, b) => a.table.localeCompare(b.table)) : rest;
}

function renameHeader(csv: string, renames: Map<string, string>): string {
  const end = csv.indexOf('\n');
  const first = end === -1 ? csv : csv.slice(0, end);
  const delimiter = detectDelimiter(first);
  const renamed = first
    .replace(/\r$/, '')
    .split(delimiter)
    .map((h) => renames.get(h.trim().replace(/^"|"$/g, '')) ?? h)
    .join(delimiter);
  return renamed + (end === -1 ? '' : csv.slice(first.endsWith('\r') ? end - 1 : end));
}

/**
 * Keeps test data attached to renamed tables and columns (tables are paired by uid).
 * Ambiguous table codes are left alone, as in `followTableChanges` for mappings.
 */
export function followTestData(testData: TestData[], before: Table[], after: Table[]): TestData[] {
  if (testData.length === 0) return testData;
  const count = (tables: Table[], code: string) => tables.filter((t) => t.code === code).length;
  const changes = new Map<string, { code: string; columns: Map<string, string> }>();
  for (const b of before) {
    const a = after.find((t) => t.uid === b.uid);
    if (!a || count(before, b.code) !== 1 || count(after, a.code) !== 1) continue;
    const columns = columnRenames(b, a);
    if (a.code !== b.code || columns.size) changes.set(b.code, { code: a.code, columns });
  }
  if (changes.size === 0) return testData;
  return testData
    .map((d) => {
      const change = changes.get(d.table);
      if (!change) return d;
      return { table: change.code, csv: change.columns.size ? renameHeader(d.csv, change.columns) : d.csv };
    })
    .sort((a, b) => a.table.localeCompare(b.table));
}

// ---------------------------------------------------------------------------------------------
// Expected results

export interface ExpectationSql {
  /** Query returning expected rows that the table does not hold. */
  missing: string;
  /** Query returning rows of the table that were not expected. */
  unexpected: string;
  /** Column codes compared, in the order of the queries' columns. */
  columns: string[];
  problems: Problem[];
}

/**
 * Queries comparing the content of a table with the expected rows (a CSV with the columns to
 * compare; columns it leaves out, such as generated keys and timestamps, are not compared).
 * The comparison is done by the database, with the expected values cast to the column types,
 * so that `1`, `1.00` and dates are compared as values and not as texts.
 */
export function expectationSql(table: Table, model: Model, csv: string, dialect: SqlDialect = 'duckdb'): ExpectationSql | undefined {
  const { header, rows } = parseCsv(csv);
  if (header.length === 0) return undefined;
  const problems: Problem[] = [];
  const byCode = new Map(table.columns.map((c) => [c.code.toUpperCase(), c]));
  const columns = header.map((h) => byCode.get(h.toUpperCase()));
  const unknown = header.filter((_, i) => !columns[i]);
  if (unknown.length) problems.push({ level: 'error', message: `Sloupce ${unknown.join(', ')} v tabulce ${table.code} nejsou.` });
  const ragged = rows.find((r) => r.cells.length !== header.length);
  if (ragged) problems.push({ level: 'error', message: t('Řádek {line} má {n} hodnot, hlavička má {n2} sloupců.', { line: ragged.line, n: ragged.cells.length, n2: header.length }) });
  if (problems.length) return { missing: '', unexpected: '', columns: [], problems };

  const codes = columns.map((c) => c!.code);
  const literal = (c: Column, raw: string) => (raw.trim() === '' ? `CAST(NULL AS ${columnType(dialect, c)})` : `CAST('${raw.trim().replace(/'/g, "''")}' AS ${columnType(dialect, c)})`);
  const actual = `SELECT ${codes.join(', ')} FROM ${qualifiedName(table, model)}`;
  // An empty expectation means "the table is expected to be empty".
  const expected = rows.length
    ? `SELECT * FROM (VALUES\n${rows.map((r) => `  (${r.cells.map((cell, i) => literal(columns[i]!, cell)).join(', ')})`).join(',\n')}\n) AS E(${codes.join(', ')})`
    : `SELECT ${codes.join(', ')} FROM ${qualifiedName(table, model)} WHERE 1 = 0`;
  return { missing: `${expected}\nEXCEPT ALL\n${actual}`, unexpected: `${actual}\nEXCEPT ALL\n${expected}`, columns: codes, problems };
}
