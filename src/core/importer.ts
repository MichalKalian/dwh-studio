import { splitWords } from './codegen.ts';
import { rewriteSqlCode } from './sqlrewrite.ts';
import { applyStandardColumns, createTable, findTableType, type ModelContext } from './tables.ts';
import type { Column, Table } from './types.ts';

/** Importing tables from DDL (CREATE TABLE) or from a pasted list of columns. */

export interface ParsedColumn {
  name: string;
  /** Type as written in the source. */
  type: string;
  nullable: boolean;
  pk: boolean;
  /** Description in Czech (a description of unknown language is taken as Czech). */
  description?: string;
  descriptionEn?: string;
  /** English name of the column when the source gives one; otherwise it is made from `name`. */
  title?: string;
}

export interface ParsedTable {
  /** Table name as written, without the schema. */
  name: string;
  columns: ParsedColumn[];
  /** English name of the table when the source gives one; otherwise it is made from `name`. */
  title?: string;
  descriptionCz?: string;
  descriptionEn?: string;
}

const unquote = (id: string) => id.trim().replace(/^["`[]|["`\]]$/g, '');

/** Splits on commas that are not inside parentheses. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts.map((p) => p.trim()).filter(Boolean);
}

const IDENT = '(?:"[^"]+"|`[^`]+`|\\[[^\\]]+\\]|[A-Za-z_#][\\w$#]*)';

/** Tables found in CREATE TABLE statements; everything else in the text is ignored. */
export function parseDdl(text: string): ParsedTable[] {
  // Comments and string literals (defaults, comments on columns) would confuse the splitting.
  const code = text.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const tables: ParsedTable[] = [];
  const head = new RegExp(`CREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:(?:GLOBAL\\s+)?TEMP(?:ORARY)?\\s+|TRANSIENT\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?((?:${IDENT}\\s*\\.\\s*)*${IDENT})\\s*\\(`, 'gi');
  for (const m of code.matchAll(head)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    for (; i < code.length && depth > 0; i++) {
      if (code[i] === '(') depth++;
      else if (code[i] === ')') depth--;
    }
    const body = code.slice(start, i - 1);
    const name = unquote(m[1].split('.').pop()!);
    const columns: ParsedColumn[] = [];
    const keys = new Set<string>();
    for (const item of splitTopLevel(body)) {
      const pk = /^(?:CONSTRAINT\s+\S+\s+)?PRIMARY\s+KEY\s*\(([^)]*)\)/i.exec(item);
      if (pk) {
        for (const c of pk[1].split(',')) keys.add(unquote(c.trim().split(/\s+/)[0]).toUpperCase());
        continue;
      }
      if (/^(?:CONSTRAINT|FOREIGN\s+KEY|UNIQUE|CHECK|INDEX|KEY|PERIOD|LIKE)\b/i.test(item)) continue;
      const col = new RegExp(`^(${IDENT})\\s+(.*)$`, 's').exec(item);
      if (!col) continue;
      const rest = col[2].replace(/\s+/g, ' ');
      // The type ends where the first column option starts.
      const type = rest.split(/\s+(?=(?:NOT\s+NULL|NULL|DEFAULT|PRIMARY|REFERENCES|CONSTRAINT|UNIQUE|CHECK|GENERATED|IDENTITY|AUTOINCREMENT|AUTO_INCREMENT|COMMENT|COLLATE|ENCODE|MASKING)\b)/i)[0].trim();
      columns.push({ name: unquote(col[1]), type, nullable: !/\bNOT\s+NULL\b/i.test(rest) && !/\bPRIMARY\s+KEY\b/i.test(rest), pk: /\bPRIMARY\s+KEY\b/i.test(rest) });
    }
    for (const c of columns) {
      if (keys.has(c.name.toUpperCase())) {
        c.pk = true;
        c.nullable = false;
      }
    }
    if (columns.length) tables.push({ name, columns });
  }
  return tables;
}

/**
 * Columns from pasted rows (e.g. from Excel): name, type, then optionally nullability and a
 * description. Cells are separated by tabs, semicolons or at least two spaces; a single space
 * separates the name from the type when nothing else does. A header row is skipped.
 */
export function parseColumnList(text: string): ParsedColumn[] {
  const columns: ParsedColumn[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim().replace(/,$/, '');
    if (!line) continue;
    let cells = line.includes('\t') ? line.split('\t') : line.includes(';') ? line.split(';') : line.split(/\s{2,}/);
    if (cells.length === 1) cells = [line.split(/\s+/)[0], line.split(/\s+/).slice(1).join(' ')];
    cells = cells.map((c) => c.trim());
    const [name, type = '', third = '', ...more] = cells;
    // A header row: both the name and the type cell are titles.
    if (!name || (/^(column|column[_ ]name|name|sloupec|n[aá]zev)$/i.test(name) && /^(type|data[_ ]?type|typ|datov[yý] typ)$/i.test(type))) continue;
    const flag = /^(not null|null|y|n|yes|no|ano|ne|true|false|pk|)$/i.test(third);
    const notNull = /\bNOT\s+NULL\b/i.test(type) || (flag && /^(not null|n|no|ne|false|pk)$/i.test(third));
    const description = (flag ? more : [third, ...more]).filter(Boolean).join(' ') || undefined;
    columns.push({ name: unquote(name), type: type.replace(/\bNOT\s+NULL\b|\bNULL\b/gi, '').trim() || 'string', nullable: !notNull, pk: /^pk$/i.test(third), ...(description ? { description } : {}) });
  }
  return columns;
}

/** Logical type for a physical one of any supported database; undefined when it is not recognized. */
export function logicalType(physical: string): string | undefined {
  const m = /^\s*([a-z_][a-z0-9_ ]*?)\s*(?:\(\s*(\d+|max)\s*(?:char|byte)?\s*(?:,\s*(-?\d+)\s*)?\))?\s*(?:with(?:out)? (?:local )?time zone)?\s*$/i.exec(physical);
  if (!m) return undefined;
  const base = m[1].toLowerCase().replace(/\s+/g, ' ');
  const [, , a, b] = m;
  switch (base) {
    case 'varchar':
    case 'varchar2':
    case 'nvarchar':
    case 'nvarchar2':
    case 'char':
    case 'nchar':
    case 'character':
    case 'character varying':
    case 'string':
      return a && a.toLowerCase() !== 'max' ? `string(${a})` : base === 'char' || base === 'nchar' || base === 'character' ? 'string(1)' : 'text';
    case 'text':
    case 'clob':
    case 'nclob':
    case 'ntext':
    case 'long':
      return 'text';
    case 'int':
    case 'integer':
    case 'smallint':
    case 'tinyint':
    case 'mediumint':
    case 'int2':
    case 'int4':
      return 'integer';
    case 'bigint':
    case 'int8':
      return 'bigint';
    case 'number':
    case 'numeric':
    case 'decimal':
    case 'dec':
      if (!a) return base === 'number' ? 'decimal(38,10)' : 'decimal(18,2)';
      if (!b || b === '0') return base === 'number' || !b ? (Number(a) <= 9 ? 'integer' : Number(a) <= 19 ? 'bigint' : `decimal(${a},0)`) : `decimal(${a},0)`;
      return `decimal(${a},${b})`;
    case 'float':
    case 'double':
    case 'double precision':
    case 'real':
    case 'binary_float':
    case 'binary_double':
    case 'money':
      return 'decimal(38,10)';
    case 'date':
      return 'date';
    case 'timestamp':
    case 'timestamp_ntz':
    case 'timestamp_ltz':
    case 'timestamp_tz':
    case 'timestamptz':
    case 'datetime':
    case 'datetime2':
    case 'smalldatetime':
    case 'datetimeoffset':
      return 'timestamp';
    case 'boolean':
    case 'bool':
    case 'bit':
      return 'boolean';
    default:
      return undefined;
  }
}

/** "CUSTOMER_ACCOUNT" or "customerAccount" → "Customer Account". */
export function humanizeName(identifier: string): string {
  return splitWords(identifier)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

export interface ImportOptions {
  /** Id of the table type of the new tables. */
  type: string;
  areas?: string[];
  /**
   * true: codes are taken from the source names and locked (a staging table mirrors its source);
   * false: codes are generated from the humanized names through the glossary.
   */
  keepCodes: boolean;
}

export interface ImportedTable {
  table: Table;
  /** Source types that were not recognized (kept as written, reported by the model checks). */
  unknownTypes: string[];
  /** Upper-case source name of a column → code of the column in the table (for relations of the source). */
  columnCodes: Map<string, string>;
}

/** Builds a table of the given type from parsed columns; standard columns of the type are added around them. */
export function importTable(parsed: ParsedTable, options: ImportOptions, ctx: ModelContext): ImportedTable {
  const type = findTableType(ctx.standards, options.type);
  const name = parsed.title?.trim() || humanizeName(parsed.name) || parsed.name;
  let table = createTable(name, options.type, ctx, options.areas ?? []);
  if (parsed.descriptionCz) table.descriptionCz = parsed.descriptionCz;
  if (parsed.descriptionEn) table.descriptionEn = parsed.descriptionEn;
  if (options.keepCodes) {
    const code = parsed.name.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const prefix = type?.codePrefix ?? '';
    const suffix = type?.codeSuffix ?? '';
    table = applyStandardColumns({ ...table, code: `${code.startsWith(prefix) ? '' : prefix}${code}${code.endsWith(suffix) ? '' : suffix}`, codeLocked: true }, ctx);
  }
  const unknownTypes: string[] = [];
  const taken = new Set(table.columns.map((c) => c.code));
  const columns: Column[] = [];
  const columnCodes = new Map<string, string>();
  for (const c of parsed.columns) {
    const columnName = c.title?.trim() || humanizeName(c.name) || c.name;
    const code = options.keepCodes ? c.name.toUpperCase().replace(/[^A-Z0-9_]/g, '_') : ctx.glossary.generate(columnName, ctx.naming).code;
    if (!columnCodes.has(c.name.toUpperCase())) columnCodes.set(c.name.toUpperCase(), code);
    // A column the table type already provides (audit columns, the key) is not added twice.
    if (taken.has(code)) continue;
    taken.add(code);
    const logical = logicalType(c.type);
    if (!logical) unknownTypes.push(c.type);
    columns.push({
      name: columnName,
      code,
      ...(options.keepCodes ? { codeLocked: true } : {}),
      type: logical ?? c.type.toLowerCase(),
      nullable: c.nullable,
      ...(c.pk ? { bk: true } : {}),
      origin: 'user',
      ...(c.descriptionEn ? { descriptionEn: c.descriptionEn } : {}),
      ...(c.description ? { descriptionCz: c.description } : {}),
    });
  }
  return { table: applyStandardColumns({ ...table, columns: [...table.columns, ...columns] }, ctx), unknownTypes: [...new Set(unknownTypes)], columnCodes };
}

/** Parses pasted text: CREATE TABLE statements, or a list of columns for a table called `fallbackName`. */
export function parseImport(text: string, fallbackName: string): ParsedTable[] {
  const fromDdl = parseDdl(rewriteSqlCode(text, (c) => c));
  if (fromDdl.length) return fromDdl;
  const columns = parseColumnList(text);
  return columns.length ? [{ name: fallbackName.trim() || 'Imported Table', columns }] : [];
}
