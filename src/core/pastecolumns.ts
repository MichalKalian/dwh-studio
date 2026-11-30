import type { ModelContext } from './tables.ts';
import { newUserColumn } from './tables.ts';
import type { Column, Table } from './types.ts';

/**
 * A block of cells copied from a spreadsheet and pasted into the grid of columns. The cells go
 * into the fields of the grid in the order they are drawn, starting at the field the paste
 * landed in; rows past the last column of the table become new columns.
 */

/** Fields of the grid of columns, left to right. */
export const PASTE_FIELDS = ['name', 'code', 'type', 'pk', 'bk', 'nullable', 'descriptionEn', 'descriptionCz'] as const;
export type PasteField = (typeof PASTE_FIELDS)[number];

/** True when the clipboard holds more than one cell; a single value is left to the browser. */
export const isBlock = (text: string): boolean => /[\t\n]/.test(text.replace(/\r/g, '').replace(/\n+$/, ''));

/**
 * Cells of clipboard text as a spreadsheet writes it: rows on lines, cells separated by tabs, a
 * cell with a line break or a tab in quotes with the quotes inside doubled.
 */
export function parseBlock(text: string): string[][] {
  const src = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let at = 0;
  const endRow = () => {
    rows.push(row);
    row = [];
  };
  while (at <= src.length) {
    let cell = '';
    if (src[at] === '"') {
      at++;
      while (at < src.length && !(src[at] === '"' && src[at + 1] !== '"')) {
        if (src[at] === '"') at++;
        cell += src[at++];
      }
      at++; // the closing quote
      while (at < src.length && src[at] !== '\t' && src[at] !== '\n') cell += src[at++];
    } else {
      while (at < src.length && src[at] !== '\t' && src[at] !== '\n') cell += src[at++];
    }
    row.push(cell);
    if (at >= src.length || src[at] === '\n') endRow();
    at++;
  }
  return rows;
}

const YES = new Set(['1', 'x', 'y', 'yes', 'true', 'ano', 'a', 'pk', 'bk', '✓', '✔']);
const NO = new Set(['', '0', 'n', 'no', 'false', 'ne', '-']);

/** A cell of a yes/no field; undefined when it says neither (the field then keeps its value). */
function flag(cell: string): boolean | undefined {
  const v = cell.trim().toLowerCase();
  // NOT NULL / NULL as people write it in a list of columns.
  if (v === 'not null') return false;
  if (v === 'null') return true;
  return YES.has(v) ? true : NO.has(v) ? false : undefined;
}

/** A description is one line in the model; a cell with line breaks is joined. */
const oneLine = (cell: string) => cell.replace(/\s*\n\s*/g, ' ').trim();

function apply(column: Column, field: PasteField, cell: string, ctx: ModelContext): Column {
  const text = oneLine(cell);
  switch (field) {
    case 'name': {
      if (!text) return column;
      const next = { ...column, name: text };
      if (!column.codeLocked) next.code = ctx.glossary.generate(text, ctx.naming).code;
      return next;
    }
    case 'code':
      // An empty cell leaves the code as the glossary made it.
      return text ? { ...column, code: text.toUpperCase(), codeLocked: true } : column;
    case 'type':
      return text ? { ...column, type: text } : column;
    case 'pk':
    case 'bk': {
      const value = flag(cell);
      return value === undefined ? column : { ...column, [field]: value || undefined };
    }
    case 'nullable': {
      const value = flag(cell);
      return value === undefined ? column : { ...column, nullable: value };
    }
    default:
      return { ...column, [field]: text || undefined };
  }
}

export interface PasteResult {
  columns: Column[];
  /** How many existing columns were written into and how many were added. */
  changed: number;
  added: number;
  /** Rows that could not go anywhere: a new column without a name. */
  skipped: number;
}

/**
 * Pastes `block` into the columns of `table`. `row` is the index of the column the paste started
 * in, or undefined when it started in the field for a new column; `field` is where its first cell
 * goes. Columns the table gets from its type or from the table it historizes are stepped over.
 */
export function pasteColumns(table: Table, row: number | undefined, field: PasteField, block: string[][], ctx: ModelContext): PasteResult {
  const editable = (c: Column | undefined) => !!c && c.origin !== 'standard' && c.origin !== 'historized';
  const first = PASTE_FIELDS.indexOf(field);
  const columns = [...table.columns];
  let at = row ?? columns.length;
  let changed = 0;
  let skipped = 0;
  const created: Column[] = [];
  for (const cells of block) {
    if (cells.every((c) => !c.trim())) continue;
    while (at < columns.length && !editable(columns[at])) at++;
    const write = (column: Column) => cells.reduce((c, cell, i) => (PASTE_FIELDS[first + i] ? apply(c, PASTE_FIELDS[first + i], cell, ctx) : c), column);
    if (at < columns.length) {
      columns[at] = write(columns[at]);
      changed++;
      at++;
    } else if (first === 0 && cells[0].trim()) {
      created.push(write(newUserColumn(oneLine(cells[0]), ctx)));
    } else {
      skipped++;
    }
  }
  // New columns go before the trailing standard (audit) columns, as a column added by hand does.
  let end = columns.length;
  while (end > 0 && columns[end - 1].origin === 'standard' && !columns[end - 1].pk) end--;
  return { columns: [...columns.slice(0, end), ...created, ...columns.slice(end)], changed, added: created.length, skipped };
}
