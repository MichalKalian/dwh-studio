import { schemaOf } from './layers.ts';
import { SOURCE_ALIAS, expressionOf, setExpression } from './mappings.ts';
import { scanSql } from './sqlrewrite.ts';
import { columnRoles } from './tables.ts';
import type { ColumnRole, Mapping, Model, Table } from './types.ts';

/** Mapping a target column from a column of a source table: the Source SQL and the expression in one step. */

export interface SourceColumn {
  /** Code of the source table. */
  table: string;
  /** Alias of the table in the Source SQL (the table code when it has none). */
  alias: string;
  column: string;
  name: string;
  type: string;
}

const aliasOf = (source: Mapping['sources'][number], index: number) => source.alias || `S${index + 1}`;

/** Columns of the mapping's source tables that are in the model, in the order of the sources. */
export function sourceColumns(mapping: Mapping, model: Pick<Model, 'tables'>): SourceColumn[] {
  return mapping.sources.flatMap((s, i) => {
    const table = model.tables.find((t) => t.code === s.table);
    return (table?.columns ?? []).map((c) => ({ table: s.table, alias: aliasOf(s, i), column: c.code, name: c.name, type: c.type }));
  });
}

/** Position of the first FROM of the outermost query, or undefined when the query cannot be extended safely. */
function outerFrom(sql: string): number | undefined {
  let depth = 0;
  let offset = 0;
  let found: number | undefined;
  for (const part of scanSql(sql)) {
    if (part.code) {
      const re = /[()]|\b(FROM|UNION|EXCEPT|INTERSECT|MINUS)\b/gi;
      for (const m of part.text.matchAll(re)) {
        if (m[0] === '(') depth++;
        else if (m[0] === ')') depth--;
        else if (depth === 0) {
          // A set operation has several select lists; adding a column to one of them would break it.
          if (m[1].toUpperCase() !== 'FROM') return undefined;
          found ??= offset + m.index;
        }
      }
    }
    offset += part.text.length;
  }
  return found;
}

/** True when the outer select already returns a column called `name` (as an alias or as a bare column). */
function selects(sql: string, name: string): boolean {
  const from = outerFrom(sql);
  const list = scanSql(from === undefined ? sql : sql.slice(0, from))
    .filter((p) => p.code)
    .map((p) => p.text)
    .join(' ');
  const n = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:\\bAS\\s+|\\.\\s*|[,\\s])${n}\\s*(?:,|$)`, 'i').test(list.trimEnd()) || new RegExp(`\\bAS\\s+${n}\\b`, 'i').test(list);
}

/**
 * Adds `item` to the select list of the outermost query. Returns undefined when the SQL has no
 * plain outer SELECT … FROM (e.g. a UNION), so that the caller can ask the user to do it by hand.
 */
export function addSelectItem(sql: string, item: string): string | undefined {
  const from = outerFrom(sql);
  if (from === undefined) return undefined;
  const head = sql.slice(0, from).replace(/\s+$/, '');
  if (!/\bSELECT\b/i.test(head)) return undefined;
  const empty = /\bSELECT\s*(?:DISTINCT\s*)?$/i.test(head);
  return `${head}${empty ? '' : ','}\n  ${item}\n${sql.slice(from)}`;
}

export interface MapResult {
  mapping: Mapping;
  /** Target columns that could not be added to the Source SQL automatically. */
  manual: string[];
}

/**
 * Maps target columns from source columns: every pair adds `alias.COLUMN [AS TARGET]` to the Source
 * SQL (unless the query already returns the target name) and sets the expression `SRC.TARGET`.
 * An empty Source SQL is started as a SELECT from the mapping's sources.
 */
export function mapFromSource(mapping: Mapping, pairs: { target: string; source: SourceColumn }[], model: Pick<Model, 'tables' | 'standards' | 'manifest'>): MapResult {
  let sql = mapping.sourceSql;
  const manual: string[] = [];
  let next = mapping;
  if (!sql.trim() && mapping.sources.length) {
    const [first, ...rest] = mapping.sources;
    const qualified = (code: string) => {
      const schema = schemaOf(model.tables.find((t) => t.code === code), model);
      return schema ? `${schema}.${code}` : code;
    };
    sql = `SELECT\nFROM ${qualified(first.table)} ${aliasOf(first, 0)}${rest.map((s, i) => `\nLEFT JOIN ${qualified(s.table)} ${aliasOf(s, i + 1)}\n  ON 1 = 1 -- doplňte podmínku spojení`).join('')}\n`;
  }
  for (const { target, source } of pairs) {
    if (!selects(sql, target)) {
      const added = addSelectItem(sql, `${source.alias}.${source.column}${source.column === target ? '' : ` AS ${target}`}`);
      if (added === undefined) {
        manual.push(target);
        continue;
      }
      sql = added;
    }
    next = setExpression(next, target, `${SOURCE_ALIAS}.${target}`);
  }
  return { mapping: { ...next, sourceSql: sql }, manual };
}

/** Roles of standard columns the load pattern fills itself; such columns are not mapped from a source. */
const FILLED_BY_PATTERN: ColumnRole[] = ['surrogate_key', 'load_ts', 'insert_ts', 'update_ts', 'batch_id', 'deleted_flag', 'valid_from', 'valid_to', 'current_flag', 'record_hash'];

/**
 * Source columns for the target columns that have no expression yet, matched by code and then by
 * name. Columns the load pattern fills (keys, audit columns, validity) are left out. The first
 * source that has the column wins.
 */
export function matchByName(mapping: Mapping, target: Table, model: Model): { target: string; source: SourceColumn }[] {
  const available = sourceColumns(mapping, model);
  const roles = columnRoles(target, model);
  const pairs: { target: string; source: SourceColumn }[] = [];
  for (const c of target.columns) {
    if (expressionOf(mapping, c.code).trim()) continue;
    if (c.origin === 'standard' && FILLED_BY_PATTERN.includes(roles.get(c.code)!)) continue;
    const source = available.find((s) => s.column === c.code) ?? available.find((s) => s.name.toLowerCase() === c.name.toLowerCase());
    if (source) pairs.push({ target: c.code, source });
  }
  return pairs;
}
