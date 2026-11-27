import type { Column, Model, Table } from './types.ts';

/**
 * Where a column (by its code) is used across the model and how it is described there. The same
 * code in several tables is the same piece of data, so its descriptions should not differ.
 */

export interface ColumnUse {
  table: Table;
  column: Column;
}

export interface ColumnUsage {
  code: string;
  uses: ColumnUse[];
  /** Distinct values over the uses; an empty description counts as a value of its own. */
  names: string[];
  types: string[];
  descriptionsEn: string[];
  descriptionsCz: string[];
  /** Every use is a standard column: the descriptions come from the table types. */
  standard: boolean;
  /** The descriptions differ between the uses (or some are missing while others are not). */
  inconsistent: boolean;
}

const distinct = (values: (string | undefined)[]) => [...new Set(values.map((v) => v?.trim() ?? ''))];

/** Every column code of the model with its uses, sorted by code. */
export function columnUsage(model: Pick<Model, 'tables'>): ColumnUsage[] {
  const byCode = new Map<string, ColumnUse[]>();
  for (const table of model.tables) {
    for (const column of table.columns) byCode.set(column.code, [...(byCode.get(column.code) ?? []), { table, column }]);
  }
  return [...byCode]
    .map(([code, uses]): ColumnUsage => {
      const descriptionsEn = distinct(uses.map((u) => u.column.descriptionEn));
      const descriptionsCz = distinct(uses.map((u) => u.column.descriptionCz));
      return {
        code,
        uses,
        names: distinct(uses.map((u) => u.column.name)),
        types: distinct(uses.map((u) => u.column.type)),
        descriptionsEn,
        descriptionsCz,
        standard: uses.every((u) => u.column.origin === 'standard'),
        inconsistent: descriptionsEn.length > 1 || descriptionsCz.length > 1,
      };
    })
    .sort((a, b) => a.code.localeCompare(b.code));
}

/** Number of tables every column code is used in. */
export function usageCounts(model: Pick<Model, 'tables'>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const table of model.tables) for (const c of table.columns) counts.set(c.code, (counts.get(c.code) ?? 0) + 1);
  return counts;
}

/**
 * Tables changed by giving every use of a column code the same descriptions. Only columns the user
 * owns are written: standard columns are described by their table type, and columns of a
 * historized table follow their source table by themselves.
 */
export function unifyDescriptions(model: Pick<Model, 'tables'>, code: string, descriptions: { descriptionEn?: string; descriptionCz?: string }): Table[] {
  const en = descriptions.descriptionEn?.trim() || undefined;
  const cz = descriptions.descriptionCz?.trim() || undefined;
  const changed: Table[] = [];
  for (const table of model.tables) {
    let touched = false;
    const columns = table.columns.map((c) => {
      if (c.code !== code || (c.origin ?? 'user') !== 'user' || ((c.descriptionEn ?? undefined) === en && (c.descriptionCz ?? undefined) === cz)) return c;
      touched = true;
      const { descriptionEn: _en, descriptionCz: _cz, ...rest } = c;
      return { ...rest, ...(en ? { descriptionEn: en } : {}), ...(cz ? { descriptionCz: cz } : {}) };
    });
    if (touched) changed.push({ ...table, columns });
  }
  return changed;
}
