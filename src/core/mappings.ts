import { findTableType, newUid } from './tables.ts';
import type { LoadPattern, Mapping, MappingColumn, MappingSource, Model, SqlDialect, Table } from './types.ts';

/** Alias under which column expressions see the result of the Source SQL. */
export const SOURCE_ALIAS = 'SRC';

const DEFAULT_PATTERN: Record<string, LoadPattern> = {
  stage: 'full',
  domain: 'merge',
  reference: 'merge',
  historized: 'scd2',
  dimension: 'scd2',
  fact: 'incremental',
};

export function effectiveDialect(mapping: Mapping, model: Model): SqlDialect {
  return mapping.dialect ?? model.manifest.sqlDialect;
}

/** Fills in defaults for a mapping read from YAML (or written by hand). */
export function normalizeMapping(raw: Partial<Mapping>, fallbackId: string): Mapping {
  return {
    uid: newUid(),
    id: raw.id || fallbackId,
    target: raw.target ?? '',
    pattern: raw.pattern ?? 'full',
    dialect: raw.dialect,
    description: raw.description,
    sources: (raw.sources ?? []).filter((s) => s?.table).map((s) => (s.alias ? { table: s.table, alias: s.alias } : { table: s.table })),
    columns: (raw.columns ?? []).filter((c) => c?.target).map((c) => ({ target: c.target, expression: String(c.expression ?? '') })),
    sourceSql: raw.sourceSql ?? '',
  };
}

/** A mapping id not used yet: the target code, then CODE_2, CODE_3… */
export function uniqueMappingId(base: string, mappings: Mapping[]): string {
  const taken = new Set(mappings.map((m) => m.id));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/** New empty mapping for `target`; the load pattern is preselected by the table type. */
export function createMapping(target: Table, model: Model): Mapping {
  return {
    uid: newUid(),
    id: uniqueMappingId(target.code, model.mappings),
    target: target.code,
    pattern: DEFAULT_PATTERN[target.type] ?? 'full',
    sources: [],
    columns: [],
    sourceSql: '',
  };
}

export function expressionOf(mapping: Mapping, column: string): string {
  return mapping.columns.find((c) => c.target === column)?.expression ?? '';
}

/** Sets (or, with an empty expression, removes) the expression of one target column. */
export function setExpression(mapping: Mapping, column: string, expression: string): Mapping {
  const rest = mapping.columns.filter((c) => c.target !== column);
  if (!expression.trim()) return { ...mapping, columns: rest };
  const exists = mapping.columns.some((c) => c.target === column);
  const columns = exists
    ? mapping.columns.map((c) => (c.target === column ? { target: column, expression } : c))
    : [...mapping.columns, { target: column, expression }];
  return { ...mapping, columns };
}

/** Columns the load pattern cannot fill by itself: everything the user modeled (incl. columns copied to a history table). */
function isBusinessColumn(c: Table['columns'][number]): boolean {
  return c.origin !== 'standard';
}

/** Fills `SRC.<CODE>` into business columns that have no expression yet. */
export function prefillExpressions(mapping: Mapping, target: Table): Mapping {
  const mapped = new Set(mapping.columns.map((c) => c.target));
  const added: MappingColumn[] = target.columns
    .filter((c) => isBusinessColumn(c) && !mapped.has(c.code))
    .map((c) => ({ target: c.code, expression: `${SOURCE_ALIAS}.${c.code}` }));
  return added.length ? { ...mapping, columns: [...mapping.columns, ...added] } : mapping;
}

/** Mapped columns that no longer exist in the target table. */
export function orphanColumns(mapping: Mapping, target: Table | undefined): MappingColumn[] {
  if (!target) return [];
  const codes = new Set(target.columns.map((c) => c.code));
  return mapping.columns.filter((c) => !codes.has(c.target));
}

/** NOT NULL business columns of the target without an expression. */
export function unmappedRequired(mapping: Mapping, target: Table): string[] {
  const mapped = new Set(mapping.columns.filter((c) => c.expression.trim()).map((c) => c.target));
  return target.columns.filter((c) => isBusinessColumn(c) && c.nullable === false && !mapped.has(c.code)).map((c) => c.code);
}

function qualifiedName(code: string, model: Model): string {
  const table = model.tables.find((t) => t.code === code);
  const schema = table ? findTableType(model.standards, table.type)?.schema : undefined;
  return schema ? `${schema}.${code}` : code;
}

/** Model tables mentioned in the SQL text as whole words (optionally schema-qualified), in order of appearance. */
export function detectSources(sql: string, model: Model, exclude?: string): MappingSource[] {
  // Drop comments and string literals so that words inside them do not count.
  const code = sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'/g, "''");
  const byCode = new Map(model.tables.map((t) => [t.code.toUpperCase(), t.code]));
  const found: MappingSource[] = [];
  const re = /\b(?:FROM|JOIN)\s+((?:[A-Za-z_][\w$]*\s*\.\s*)*)([A-Za-z_][\w$]*)(?:\s+(?:AS\s+)?([A-Za-z_][\w$]*))?/gi;
  const keywords = new Set(['ON', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'FULL', 'CROSS', 'OUTER', 'GROUP', 'ORDER', 'UNION', 'HAVING', 'LIMIT', 'USING', 'NATURAL', 'QUALIFY', 'WINDOW', 'FETCH', 'OFFSET', 'EXCEPT', 'INTERSECT', 'MINUS', 'PIVOT', 'UNPIVOT', 'LATERAL']);
  for (const m of code.matchAll(re)) {
    const table = byCode.get(m[2].toUpperCase());
    if (!table || table === exclude || found.some((s) => s.table === table)) continue;
    const alias = m[3] && !keywords.has(m[3].toUpperCase()) ? m[3] : undefined;
    found.push(alias ? { table, alias } : { table });
  }
  return found;
}

/** A starting SELECT over the mapping's sources: columns of the first one, joins for the rest. */
export function sourceSqlSkeleton(mapping: Mapping, model: Model): string {
  if (mapping.sources.length === 0) return '';
  const alias = (s: MappingSource, i: number) => s.alias || `S${i + 1}`;
  const [first, ...rest] = mapping.sources;
  const a = alias(first, 0);
  const table = model.tables.find((t) => t.code === first.table);
  const select = table?.columns.length ? table.columns.map((c) => `  ${a}.${c.code}`).join(',\n') : `  ${a}.*`;
  const joins = rest.map((s, i) => `\nLEFT JOIN ${qualifiedName(s.table, model)} ${alias(s, i + 1)}\n  ON 1 = 1 -- doplňte podmínku spojení`);
  return `SELECT\n${select}\nFROM ${qualifiedName(first.table, model)} ${a}${joins.join('')}\n`;
}

/**
 * The query whose result is loaded into the target: column expressions (in the order of the
 * target table) over the Source SQL. The load pattern is applied on top of it when SQL is generated.
 */
export function composeSelect(mapping: Mapping, target: Table | undefined): string {
  const sql = mapping.sourceSql.trim().replace(/;\s*$/, '');
  if (!sql) return '';
  const order = new Map((target?.columns ?? []).map((c, i) => [c.code, i]));
  const cols = mapping.columns
    .filter((c) => c.expression.trim())
    .sort((a, b) => (order.get(a.target) ?? Infinity) - (order.get(b.target) ?? Infinity));
  const list = cols.length ? cols.map((c) => `  ${c.expression.trim()} AS ${c.target}`).join(',\n') : `  ${SOURCE_ALIAS}.*`;
  const body = sql.split('\n').map((l) => (l ? `  ${l}` : l)).join('\n');
  return `SELECT\n${list}\nFROM (\n${body}\n) ${SOURCE_ALIAS}`;
}

/**
 * Column codes renamed in place between two versions of a table (same position, new code).
 * Reordering or adding/removing columns is never taken for a rename.
 */
export function columnRenames(before: Table, after: Table): Map<string, string> {
  const renames = new Map<string, string>();
  if (before.columns.length !== after.columns.length) return renames;
  const beforeCodes = new Set(before.columns.map((c) => c.code));
  const afterCodes = new Set(after.columns.map((c) => c.code));
  before.columns.forEach((b, i) => {
    const a = after.columns[i];
    if (b.code !== a.code && !afterCodes.has(b.code) && !beforeCodes.has(a.code)) renames.set(b.code, a.code);
  });
  return renames;
}

/**
 * Keeps mappings pointing at the right tables and columns after tables were edited:
 * tables are paired by uid, renamed codes are followed in targets, sources and default ids.
 * Ambiguous codes (used by more than one table) are left alone.
 */
export function followTableChanges(mappings: Mapping[], before: Table[], after: Table[]): Mapping[] {
  if (mappings.length === 0) return mappings;
  const count = (tables: Table[], code: string) => tables.filter((t) => t.code === code).length;
  const tableRenames = new Map<string, string>();
  const colRenames = new Map<string, Map<string, string>>();
  for (const b of before) {
    const a = after.find((t) => t.uid === b.uid);
    if (!a || count(before, b.code) !== 1 || count(after, a.code) !== 1) continue;
    if (a.code !== b.code) tableRenames.set(b.code, a.code);
    const cols = columnRenames(b, a);
    if (cols.size) colRenames.set(b.code, cols);
  }
  if (tableRenames.size === 0 && colRenames.size === 0) return mappings;

  const ids = new Set(mappings.map((m) => m.id));
  return mappings.map((m) => {
    const cols = colRenames.get(m.target);
    const target = tableRenames.get(m.target) ?? m.target;
    const touchesSource = m.sources.some((s) => tableRenames.has(s.table));
    if (!cols && target === m.target && !touchesSource) return m;
    let id = m.id;
    if (id === m.target && target !== m.target && !ids.has(target)) {
      ids.delete(id);
      ids.add(target);
      id = target;
    }
    return {
      ...m,
      id,
      target,
      sources: touchesSource ? m.sources.map((s) => ({ ...s, table: tableRenames.get(s.table) ?? s.table })) : m.sources,
      columns: cols ? m.columns.map((c) => ({ ...c, target: cols.get(c.target) ?? c.target })) : m.columns,
    };
  });
}
