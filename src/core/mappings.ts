import { schemaOf, tableLayer } from './layers.ts';
import { rewriteSqlCode } from './sqlrewrite.ts';
import { newUid } from './tables.ts';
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
    ...(raw.idLocked ? { idLocked: true } : {}),
    target: raw.target ?? '',
    pattern: raw.pattern ?? 'full',
    dialect: raw.dialect,
    description: raw.description,
    ...(raw.status ? { status: raw.status } : {}),
    ...(raw.note ? { note: raw.note } : {}),
    ...(raw.detectDeletes ? { detectDeletes: true } : {}),
    sources: (raw.sources ?? []).filter((s) => s?.table).map((s) => (s.alias ? { table: s.table, alias: s.alias } : { table: s.table })),
    columns: (raw.columns ?? []).filter((c) => c?.target).map((c) => ({ target: c.target, expression: String(c.expression ?? '') })),
    sourceSql: raw.sourceSql ?? '',
  };
}

/** Default naming standard of mappings: layer, target table, load pattern. */
export const DEFAULT_MAPPING_TEMPLATE = '{layer}_{table}_{pattern}';

/** Short codes of the load patterns used in mapping ids. */
export const PATTERN_CODES: Record<LoadPattern, string> = { full: 'FULL', incremental: 'INC', merge: 'MERGE', scd2: 'SCD2' };

type NamingModel = Pick<Model, 'manifest' | 'standards' | 'tables'>;

/**
 * Id of a mapping by the model's naming template, e.g. CORE_CUST_MERGE. Placeholders:
 * {layer} (layer of the table = its schema; {schema} means the same), {table}, {pattern}.
 * A table code that already starts with the layer is not prefixed twice (STG_CUST, not STG_STG_CUST).
 */
export function mappingIdFor(mapping: Pick<Mapping, 'target' | 'pattern'>, model: NamingModel): string {
  const table = model.tables.find((t) => t.code === mapping.target);
  const values: Record<string, string> = {
    layer: table ? tableLayer(table, model).code : '',
    schema: schemaOf(table, model) ?? '',
    table: mapping.target,
    pattern: PATTERN_CODES[mapping.pattern] ?? String(mapping.pattern).toUpperCase(),
  };
  const template = model.manifest.naming.mappingTemplate || DEFAULT_MAPPING_TEMPLATE;
  let id = template.replace(/\{(\w+)\}/g, (m, key: string) => (key in values ? values[key] : m));
  for (const prefix of [values.layer, values.schema]) {
    if (prefix) id = id.split(`${prefix}_${prefix}_`).join(`${prefix}_`);
  }
  return id.replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/_{2,}/g, '_').replace(/^_|_$/g, '') || mapping.target;
}

function uniqueId(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/**
 * Gives every mapping whose id is not locked the id of the naming template. Ids that already
 * fit (incl. a numeric suffix of a second mapping of the same table and pattern) are kept.
 */
export function renameMappings(mappings: Mapping[], model: NamingModel): Mapping[] {
  const taken = new Set(mappings.filter((m) => m.idLocked).map((m) => m.id));
  let changed = false;
  const result = mappings.map((m) => {
    if (m.idLocked) return m;
    const base = mappingIdFor(m, model);
    const fits = (m.id === base || (m.id.startsWith(`${base}_`) && /^\d+$/.test(m.id.slice(base.length + 1)))) && !taken.has(m.id);
    const id = fits ? m.id : uniqueId(base, taken);
    taken.add(id);
    if (id === m.id) return m;
    changed = true;
    return { ...m, id };
  });
  return changed ? result : mappings;
}

/** New empty mapping for `target`; the load pattern is preselected by the table type. */
export function createMapping(target: Table, model: Model): Mapping {
  const mapping: Mapping = {
    uid: newUid(),
    id: '',
    target: target.code,
    pattern: DEFAULT_PATTERN[target.type] ?? 'full',
    sources: [],
    columns: [],
    sourceSql: '',
  };
  return renameMappings([...model.mappings, mapping], model).at(-1)!;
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

function qualifiedName(code: string, model: Model): string {
  const schema = schemaOf(model.tables.find((t) => t.code === code), model);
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

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * After the schema of tables changed (another layer scheme, another table type), rewrites
 * schema-qualified references to those tables in the Source SQL: `CORE.CUST` → `L1.CUST`.
 * Only exact `schema.table` pairs of model tables are touched (not inside string literals or
 * comments); a table whose code changed at the same time is left alone.
 */
export function followSchemaChanges(mappings: Mapping[], before: Pick<Model, 'manifest' | 'standards' | 'tables'>, after: Pick<Model, 'manifest' | 'standards' | 'tables'>): Mapping[] {
  const moved: { code: string; from: string; to: string }[] = [];
  for (const b of before.tables) {
    const a = after.tables.find((t) => t.uid === b.uid);
    const from = schemaOf(b, before);
    const to = schemaOf(a, after);
    if (a && a.code === b.code && from && to && from !== to) moved.push({ code: b.code, from, to });
  }
  if (moved.length === 0) return mappings;
  // One pass with all pairs, so that a swap of two schemas cannot rewrite a reference twice.
  const pairs = new Map(moved.map((m) => [`${m.from}.${m.code}`.toUpperCase(), `${m.to}.${m.code}`]));
  const pattern = new RegExp(`(?<![\\w.$])(${moved.map((m) => `${escapeRegExp(m.from)}\\s*\\.\\s*${escapeRegExp(m.code)}`).join('|')})(?![\\w$])`, 'gi');
  return mappings.map((m) => {
    const sourceSql = rewriteSqlCode(m.sourceSql, (code) => code.replace(pattern, (hit) => pairs.get(hit.replace(/\s/g, '').toUpperCase()) ?? hit));
    return sourceSql === m.sourceSql ? m : { ...m, sourceSql };
  });
}

/**
 * Column codes renamed between two versions of a table. Columns are paired by their id. Columns
 * without ids and standard columns whose template was changed count as renamed only in place:
 * same position, new code. There reordering or adding/removing columns is never taken for a rename.
 */
export function columnRenames(before: Table, after: Table): Map<string, string> {
  const renames = new Map<string, string>();
  const beforeCodes = new Set(before.columns.map((c) => c.code));
  const afterCodes = new Set(after.columns.map((c) => c.code));
  const beforeIds = new Set(before.columns.map((c) => c.id).filter(Boolean));
  const byId = new Map(after.columns.filter((c) => c.id).map((c) => [c.id, c]));
  for (const b of before.columns) {
    const a = b.id ? byId.get(b.id) : undefined;
    // The old code is free again only when no other column took it.
    if (a && a.code !== b.code && !afterCodes.has(b.code)) renames.set(b.code, a.code);
  }
  if (before.columns.length !== after.columns.length) return renames;
  before.columns.forEach((b, i) => {
    const a = after.columns[i];
    // Two user columns with ids of their own are two columns: one was deleted, the other added.
    const comparable = !b.id || !a.id || (b.origin === 'standard' && a.origin === 'standard');
    const unpaired = comparable && !(b.id && byId.has(b.id)) && !(a.id && beforeIds.has(a.id));
    if (unpaired && b.code !== a.code && !afterCodes.has(b.code) && !beforeCodes.has(a.code)) renames.set(b.code, a.code);
  });
  return renames;
}

/**
 * Keeps mappings pointing at the right tables and columns after tables were edited:
 * tables are paired by uid, renamed codes are followed in targets and sources.
 * Ambiguous codes (used by more than one table) are left alone. Ids are not touched here;
 * the caller renames them by the naming template (`renameMappings`).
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

  return mappings.map((m) => {
    const cols = colRenames.get(m.target);
    const target = tableRenames.get(m.target) ?? m.target;
    const touchesSource = m.sources.some((s) => tableRenames.has(s.table));
    if (!cols && target === m.target && !touchesSource) return m;
    return {
      ...m,
      target,
      sources: touchesSource ? m.sources.map((s) => ({ ...s, table: tableRenames.get(s.table) ?? s.table })) : m.sources,
      columns: cols ? m.columns.map((c) => ({ ...c, target: cols.get(c.target) ?? c.target })) : m.columns,
    };
  });
}
