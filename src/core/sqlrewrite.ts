import { allSchemas } from './layers.ts';
import { selectItems } from './lineage.ts';
import { SOURCE_ALIAS, columnRenames } from './mappings.ts';
import type { Mapping, Model, Table } from './types.ts';

/**
 * Keeping hand-written Source SQL in step with renamed tables and columns. Nothing is rewritten
 * while the user types a new code (the intermediate names would be followed too and could collide
 * with aliases); renames are collected instead and applied on request, after a preview.
 */

export type Rename =
  | { kind: 'table'; from: string; to: string }
  /** `table` is the current code of the table whose column was renamed. */
  | { kind: 'column'; table: string; from: string; to: string };

/**
 * Splits SQL into code and the parts that must stay as they are: string literals, quoted
 * identifiers, comments and run parameters such as `{{LOAD_TS}}`.
 */
export function scanSql(sql: string): { code: boolean; text: string }[] {
  const parts: { code: boolean; text: string }[] = [];
  const re = /'(?:[^']|'')*'?|"(?:[^"]|"")*"?|`[^`]*`?|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|\{\{\w+\}\}/g;
  let last = 0;
  for (const m of sql.matchAll(re)) {
    if (m.index > last) parts.push({ code: true, text: sql.slice(last, m.index) });
    parts.push({ code: false, text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < sql.length) parts.push({ code: true, text: sql.slice(last) });
  return parts;
}

/** Applies `fn` to the code of a SQL text, leaving literals, quoted identifiers and comments untouched. */
export function rewriteSqlCode(sql: string, fn: (code: string) => string): string {
  return scanSql(sql)
    .map((p) => (p.code ? fn(p.text) : p.text))
    .join('');
}

const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ID = '[A-Za-z_][\\w$]*';
const NOT_ALIAS = new Set(['ON', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'FULL', 'CROSS', 'OUTER', 'GROUP', 'ORDER', 'UNION', 'HAVING', 'LIMIT', 'USING', 'NATURAL', 'QUALIFY', 'WINDOW', 'FETCH', 'OFFSET', 'EXCEPT', 'INTERSECT', 'MINUS', 'PIVOT', 'UNPIVOT', 'LATERAL', 'SET', 'VALUES']);

/** Tables renamed and columns renamed in place between two versions of the tables (paired by uid). */
export function detectRenames(before: Table[], after: Table[]): Rename[] {
  const count = (tables: Table[], code: string) => tables.filter((t) => t.code === code).length;
  const renames: Rename[] = [];
  for (const b of before) {
    const a = after.find((t) => t.uid === b.uid);
    // Ambiguous codes are skipped, as everywhere else: the rename could belong to another table.
    if (!a || !b.code || !a.code || count(before, b.code) !== 1 || count(after, a.code) !== 1) continue;
    if (a.code !== b.code) renames.push({ kind: 'table', from: b.code, to: a.code });
    for (const [from, to] of columnRenames(b, a)) {
      if (from && to) renames.push({ kind: 'column', table: a.code, from, to });
    }
  }
  return renames;
}

/**
 * Adds new renames to the pending ones and folds chains: CUST → CUS followed by CUS → CLNT is one
 * rename CUST → CLNT, and a rename back to the original name disappears.
 */
export function mergeRenames(pending: Rename[], added: Rename[]): Rename[] {
  if (added.length === 0) return pending;
  let result = pending.map((r) => ({ ...r }));
  for (const r of added) {
    if (r.kind === 'table') {
      const chained = result.find((p) => p.kind === 'table' && p.to === r.from);
      if (chained) chained.to = r.to;
      else result.push({ ...r });
      // Column renames remember the table by its current code.
      for (const p of result) if (p.kind === 'column' && p.table === r.from) p.table = r.to;
    } else {
      const chained = result.find((p) => p.kind === 'column' && p.table === r.table && p.to === r.from);
      if (chained) chained.to = r.to;
      else result.push({ ...r });
    }
  }
  result = result.filter((r) => r.from !== r.to);
  return result;
}

/** Aliases under which `table` is read in the SQL code (FROM/JOIN [schema.]table [AS] alias). */
function aliasesOf(code: string, table: string): string[] {
  const re = new RegExp(`\\b(?:FROM|JOIN)\\s+(?:${ID}\\s*\\.\\s*)*${esc(table)}(?![\\w$.])(?:\\s+(?:AS\\s+)?(${ID}))?`, 'gi');
  const aliases: string[] = [];
  for (const m of code.matchAll(re)) {
    if (m[1] && !NOT_ALIAS.has(m[1].toUpperCase())) aliases.push(m[1]);
  }
  return aliases;
}

function rewriteTable(code: string, from: string, to: string, schemas: Set<string>): string {
  // The table code as a whole word. After a dot it is a table only when a schema stands before
  // the dot (CORE.CUST); after an alias (X.CUST) it is a column that merely has the same name.
  const re = new RegExp(`(?:(${ID})\\s*\\.\\s*)?(?<![\\w$])${esc(from)}(?![\\w$])`, 'gi');
  return code.replace(re, (hit: string, qualifier: string | undefined) => {
    if (qualifier && !schemas.has(qualifier.toUpperCase())) return hit;
    return hit.slice(0, hit.length - from.length) + to;
  });
}

/**
 * Source SQL with the renames applied. Tables: the code as a table reference. Columns: only
 * references qualified by the table or by its alias; a bare name may be an output alias or a
 * column of another table, so it is left alone.
 */
export function rewriteSourceSql(sql: string, renames: Rename[], model: Pick<Model, 'standards'>): string {
  if (renames.length === 0 || !sql) return sql;
  const schemas = new Set(allSchemas({ standards: model.standards, manifest: { layerScheme: '' } as Model['manifest'] }).map((s) => s.toUpperCase()));
  let result = sql;
  for (const r of renames) {
    if (r.kind === 'table') result = rewriteSqlCode(result, (code) => rewriteTable(code, r.from, r.to, schemas));
  }
  const columns = renames.filter((r) => r.kind === 'column');
  if (columns.length === 0) return result;
  // Aliases are defined once per statement, so they are collected from all the code of the SQL.
  const allCode = scanSql(result)
    .filter((p) => p.code)
    .map((p) => p.text)
    .join(' ');
  for (const r of columns) {
    const qualifiers = [...new Set([r.table, ...aliasesOf(allCode, r.table)])];
    const re = new RegExp(`(?<![\\w$])(${qualifiers.map(esc).join('|')})(\\s*\\.\\s*)${esc(r.from)}(?![\\w$])`, 'gi');
    result = rewriteSqlCode(result, (code) => code.replace(re, (_hit: string, qualifier: string, dot: string) => `${qualifier}${dot}${r.to}`));
  }
  return result;
}

export interface SqlChange {
  mapping: Mapping;
  before: string;
  after: string;
  /** Column expressions that follow outputs of the query renamed by the rewrite (`SRC.CUST_KEY`). */
  expressions: { target: string; before: string; after: string }[];
}

/**
 * Outputs of a query that the rewrite gave another name: a renamed column selected under its own
 * name (`C.CUST_KEY`) is a renamed column of the result. Paired by position in the select list.
 */
function renamedOutputs(before: string, after: string): Map<string, string> {
  const was = [...selectItems(before).keys()];
  const now = [...selectItems(after).keys()];
  const renamed = new Map<string, string>();
  if (was.length !== now.length) return renamed;
  was.forEach((name, i) => {
    if (name !== now[i] && !now.includes(name)) renamed.set(name, now[i]);
  });
  return renamed;
}

/** The column expressions of a mapping after outputs of its Source SQL were renamed; only those that change. */
function followOutputs(mapping: Mapping, outputs: Map<string, string>): SqlChange['expressions'] {
  if (outputs.size === 0) return [];
  const re = new RegExp(`(?<![\\w$.])(${SOURCE_ALIAS}\\s*\\.\\s*)(${[...outputs.keys()].map(esc).join('|')})(?![\\w$])`, 'gi');
  return mapping.columns.flatMap((c) => {
    const after = rewriteSqlCode(c.expression, (code) => code.replace(re, (_hit: string, alias: string, name: string) => `${alias}${outputs.get(name.toUpperCase())}`));
    return after === c.expression ? [] : [{ target: c.target, before: c.expression, after }];
  });
}

/** Mappings whose Source SQL the pending renames would change, with the SQL before and after. */
export function pendingSqlChanges(model: Model, renames: Rename[]): SqlChange[] {
  if (renames.length === 0) return [];
  const changes: SqlChange[] = [];
  for (const mapping of model.mappings) {
    const after = rewriteSourceSql(mapping.sourceSql, renames, model);
    if (after !== mapping.sourceSql) changes.push({ mapping, before: mapping.sourceSql, after, expressions: followOutputs(mapping, renamedOutputs(mapping.sourceSql, after)) });
  }
  return changes;
}

/** Applies the pending renames to the Source SQL of all mappings; expressions reading renamed outputs follow. */
export function applyRenames(model: Model, renames: Rename[]): Model {
  const changes = new Map(pendingSqlChanges(model, renames).map((c) => [c.mapping.uid, c]));
  if (changes.size === 0) return model;
  return {
    ...model,
    mappings: model.mappings.map((m) => {
      const change = changes.get(m.uid);
      if (!change) return m;
      const expressions = new Map(change.expressions.map((e) => [e.target, e.after]));
      return { ...m, sourceSql: change.after, columns: expressions.size ? m.columns.map((c) => (expressions.has(c.target) ? { ...c, expression: expressions.get(c.target)! } : c)) : m.columns };
    }),
  };
}

/** Text of a rename for the user: `CUST → CLNT`, `STG_CUST.EMAIL → EMAIL_ADDR`. */
export function renameLabel(r: Rename): string {
  return r.kind === 'table' ? `${r.from} → ${r.to}` : `${r.table}.${r.from} → ${r.to}`;
}
