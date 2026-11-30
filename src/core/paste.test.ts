import { describe, expect, it } from 'vitest';
import { isBlock, parseBlock, pasteColumns } from './pastecolumns.ts';
import { createContext } from './tables.ts';
import { exampleModel } from './testing.ts';

describe('pasting cells from a spreadsheet into the grid of columns', () => {
  const model = exampleModel();
  const ctx = createContext(model);
  const table = model.tables.find((x) => x.code === 'CUST')!;
  const firstUser = table.columns.findIndex((c) => c.origin === 'user');

  it('reads cells as a spreadsheet writes them', () => {
    expect(isBlock('one value')).toBe(false);
    expect(isBlock('one value\n')).toBe(false);
    expect(isBlock('a\tb')).toBe(true);
    expect(parseBlock('a\tb\r\nc\t\r\n')).toEqual([
      ['a', 'b'],
      ['c', ''],
    ]);
    // A cell with a line break or a quote comes in quotes, with the quotes inside doubled.
    expect(parseBlock('"two\nlines"\t"say ""hi"""\nx\ty')).toEqual([
      ['two\nlines', 'say "hi"'],
      ['x', 'y'],
    ]);
  });

  it('adds new columns from rows pasted into the field for a new column', () => {
    const result = pasteColumns(table, undefined, 'name', parseBlock('Opening Date\t\tdate\t\tx\tNOT NULL\tDate the account was opened\tDatum otevření\nCredit Limit\tCRD_LMT\tdecimal(18,2)'), ctx);
    expect(result).toMatchObject({ added: 2, changed: 0, skipped: 0 });
    const added = result.columns.filter((c) => !table.columns.includes(c));
    expect(added[0]).toMatchObject({ name: 'Opening Date', type: 'date', bk: true, nullable: false, descriptionEn: 'Date the account was opened', descriptionCz: 'Datum otevření', origin: 'user' });
    expect(added[0].code).toBe(ctx.glossary.generate('Opening Date', ctx.naming).code);
    expect(added[0].codeLocked).toBeUndefined();
    expect(added[1]).toMatchObject({ name: 'Credit Limit', code: 'CRD_LMT', codeLocked: true, type: 'decimal(18,2)' });
    // New columns stand before the trailing audit columns, as a column added by hand does.
    const last = result.columns.lastIndexOf(added[1]);
    expect(result.columns.slice(last + 1).every((c) => c.origin === 'standard')).toBe(true);
    expect(new Set(result.columns.map((c) => c.id)).size).toBe(result.columns.length);
  });

  it('writes over existing columns from the cell it landed in and steps over standard columns', () => {
    const result = pasteColumns(table, 0, 'descriptionEn', parseBlock('First\tPrvní\nSecond\tDruhý'), ctx);
    const changed = result.columns.filter((c, i) => c !== table.columns[i]);
    expect(result.changed).toBe(2);
    expect(changed.map((c) => [c.descriptionEn, c.descriptionCz])).toEqual([
      ['First', 'První'],
      ['Second', 'Druhý'],
    ]);
    expect(changed.every((c) => c.origin === 'user')).toBe(true);
    expect(result.columns.indexOf(changed[0])).toBe(firstUser);
    // Nothing else of the columns changed, and cells past the last field are dropped.
    expect(changed[0]).toEqual({ ...table.columns[firstUser], descriptionEn: 'First', descriptionCz: 'První' });
    expect(pasteColumns(table, firstUser, 'descriptionCz', [['a', 'b', 'c']], ctx).columns[firstUser].descriptionCz).toBe('a');
  });

  it('does not invent a column for a row that has no name', () => {
    const lastUser = table.columns.map((c) => c.origin).lastIndexOf('user');
    const result = pasteColumns(table, lastUser, 'type', [['string(20)'], ['integer'], ['']], ctx);
    expect(result).toMatchObject({ changed: 1, added: 0, skipped: 1 });
    expect(result.columns[lastUser].type).toBe('string(20)');
    expect(result.columns.length).toBe(table.columns.length);
  });
});
