import { BOX_WIDTH, GAP_X, GAP_Y, boxHeight, type BoxDisplay, type ColumnDisplay } from './diagram.ts';
import type { DiagramNode, Mapping, Model, Table } from './types.ts';

/**
 * Data lineage: which tables a table is loaded from and which tables it feeds, as told by the
 * sources and targets of the mappings.
 */

/** Diagram id of the lineage view (an area id is a slug, so it never starts with `_`). */
export const LINEAGE_DIAGRAM = '_lineage';

export interface LineageEdge {
  /** Code of the source table (possibly one that is not in the model). */
  from: string;
  /** Code of the target table. */
  to: string;
  mapping: Mapping;
}

/** One edge per source of every mapping. A mapping reading its own target is not an edge. */
export function lineageEdges(model: Pick<Model, 'mappings'>): LineageEdge[] {
  const edges: LineageEdge[] = [];
  for (const mapping of model.mappings) {
    if (!mapping.target) continue;
    for (const from of new Set(mapping.sources.map((s) => s.table))) {
      if (from && from !== mapping.target) edges.push({ from, to: mapping.target, mapping });
    }
  }
  return edges;
}

/** Marks a stand-in for a source table that is not modeled. */
export const EXTERNAL_UID = 'ext:';

/** Tables that take part in the lineage; sources outside the model get a stand-in without columns. */
export function lineageTables(model: Pick<Model, 'mappings' | 'tables'>): { tables: Table[]; external: Set<string> } {
  const edges = lineageEdges(model);
  const codes = new Set(edges.flatMap((e) => [e.from, e.to]));
  for (const m of model.mappings) if (m.target) codes.add(m.target);
  const tables = model.tables.filter((t) => codes.has(t.code));
  const known = new Set(tables.map((t) => t.code));
  const external = new Set([...codes].filter((c) => !known.has(c)));
  for (const code of external) tables.push({ uid: `${EXTERNAL_UID}${code}`, name: 'Zdroj mimo model', code, type: '', areas: [], columns: [], relations: [] });
  return { tables, external };
}

/** Distance of every table from the start of the flow: 0 = read only, then the longest path of loads. */
export function lineageLevels(codes: Iterable<string>, edges: LineageEdge[]): Map<string, number> {
  const sourcesOf = new Map<string, string[]>();
  for (const e of edges) sourcesOf.set(e.to, [...(sourcesOf.get(e.to) ?? []), e.from]);
  const levels = new Map<string, number>();
  const visiting = new Set<string>();
  const level = (code: string): number => {
    const known = levels.get(code);
    if (known !== undefined) return known;
    if (visiting.has(code)) return 0; // a cycle of mappings: break it here
    visiting.add(code);
    const value = Math.max(-1, ...(sourcesOf.get(code) ?? []).map(level)) + 1;
    visiting.delete(code);
    levels.set(code, value);
    return value;
  };
  for (const code of codes) level(code);
  return levels;
}

/** Everything the table is (transitively) loaded from, and everything it (transitively) feeds. */
export function lineageChain(code: string, edges: LineageEdge[]): { upstream: Set<string>; downstream: Set<string> } {
  const walk = (next: (c: string) => string[]) => {
    const seen = new Set<string>();
    const queue = [code];
    while (queue.length) {
      for (const c of next(queue.pop()!)) {
        if (c !== code && !seen.has(c)) {
          seen.add(c);
          queue.push(c);
        }
      }
    }
    return seen;
  };
  return {
    upstream: walk((c) => edges.filter((e) => e.to === c).map((e) => e.from)),
    downstream: walk((c) => edges.filter((e) => e.from === c).map((e) => e.to)),
  };
}

/** Positions for the lineage view: one column per level, the flow goes from left to right. Stored positions win. */
export function layoutLineage(model: Pick<Model, 'mappings'>, tables: Table[], stored: DiagramNode[] | undefined, display: ColumnDisplay | BoxDisplay): Map<string, DiagramNode> {
  const levels = lineageLevels(tables.map((t) => t.code), lineageEdges(model));
  const result = new Map<string, DiagramNode>();
  const height = new Map<number, number>();
  for (const t of [...tables].sort((a, b) => a.code.localeCompare(b.code))) {
    const level = levels.get(t.code) ?? 0;
    const y = height.get(level) ?? 0;
    result.set(t.code, { table: t.code, x: level * (BOX_WIDTH + GAP_X * 1.6), y });
    height.set(level, y + boxHeight(t, display) + GAP_Y);
  }
  for (const n of stored ?? []) {
    if (result.has(n.table) && !n.area) result.set(n.table, n);
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Column lineage

export interface ColumnRef {
  table: string;
  column: string;
}

/** Splits text on commas that are outside parentheses. */
function splitTop(text: string): string[] {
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
  parts.push(current);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** SQL without comments and with string literals emptied, so that words in them are not read as columns. */
const codeOnly = (sql: string) => sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'/g, "''");

/**
 * Items of the outermost select list of a query: output name → the expression that produces it.
 * `S.EMAIL` is named EMAIL, `LOWER(S.EMAIL) AS MAIL` is named MAIL. Queries without one plain
 * outer select (UNION…) give an empty map.
 */
export function selectItems(sql: string): Map<string, string> {
  const code = codeOnly(sql);
  let depth = 0;
  let select = -1;
  let from = -1;
  for (const m of code.matchAll(/[()]|\b(SELECT|FROM|UNION|EXCEPT|INTERSECT|MINUS)\b/gi)) {
    if (m[0] === '(') depth++;
    else if (m[0] === ')') depth--;
    else if (depth === 0) {
      const word = m[1].toUpperCase();
      if (word === 'SELECT') select = m.index + m[0].length;
      else if (word === 'FROM') {
        if (from === -1) from = m.index;
      } else return new Map();
    }
  }
  const items = new Map<string, string>();
  if (select === -1 || from === -1 || from < select) return items;
  for (const item of splitTop(code.slice(select, from).replace(/^\s*DISTINCT\b/i, ''))) {
    const alias = /^(.*?)\s+(?:AS\s+)?("?[A-Za-z_][\w$]*"?)$/is.exec(item);
    const bare = /^(?:[A-Za-z_][\w$]*\s*\.\s*)*([A-Za-z_][\w$]*)$/.exec(item);
    if (bare) items.set(bare[1].toUpperCase(), item);
    else if (alias && !/[.(]$/.test(alias[1].trim())) items.set(alias[2].replace(/"/g, '').toUpperCase(), alias[1]);
  }
  return items;
}

/** Columns of source tables an expression of the Source SQL reads (`alias.COLUMN`, `TABLE.COLUMN`). */
function sourceRefs(expression: string, mapping: Mapping, sql: string, model: Pick<Model, 'tables'>): ColumnRef[] {
  // Aliases come from the FROM/JOIN clauses of the SQL; the sources of the mapping fill in the rest.
  const aliases = new Map<string, string>();
  for (const t of model.tables) aliases.set(t.code.toUpperCase(), t.code);
  for (const s of mapping.sources) if (s.alias) aliases.set(s.alias.toUpperCase(), s.table);
  for (const m of codeOnly(sql).matchAll(/\b(?:FROM|JOIN)\s+(?:[A-Za-z_][\w$]*\s*\.\s*)*([A-Za-z_][\w$]*)(?:\s+(?:AS\s+)?([A-Za-z_][\w$]*))?/gi)) {
    const table = model.tables.find((t) => t.code.toUpperCase() === m[1].toUpperCase());
    if (table && m[2]) aliases.set(m[2].toUpperCase(), table.code);
  }
  const refs: ColumnRef[] = [];
  for (const m of expression.matchAll(/(?<![\w$.])([A-Za-z_][\w$]*)\s*\.\s*([A-Za-z_][\w$]*)(?![\w$(])/g)) {
    const table = aliases.get(m[1].toUpperCase());
    const column = table && model.tables.find((t) => t.code === table)?.columns.find((c) => c.code.toUpperCase() === m[2].toUpperCase());
    if (table && column && !refs.some((r) => r.table === table && r.column === column.code)) refs.push({ table, column: column.code });
  }
  return refs;
}

/**
 * For every mapped target column of a mapping: the source columns its value is computed from.
 * The column expression names outputs of the Source SQL (SRC.X); each output is traced to the
 * `alias.COLUMN` references of the select item that produces it.
 */
export function mappingColumnLineage(mapping: Mapping, model: Pick<Model, 'tables'>): Map<string, ColumnRef[]> {
  const result = new Map<string, ColumnRef[]>();
  const items = selectItems(mapping.sourceSql);
  for (const c of mapping.columns) {
    const refs: ColumnRef[] = [];
    for (const m of codeOnly(c.expression).matchAll(/(?<![\w$.])SRC\s*\.\s*([A-Za-z_][\w$]*)/gi)) {
      const item = items.get(m[1].toUpperCase());
      for (const ref of item ? sourceRefs(item, mapping, mapping.sourceSql, model) : []) {
        if (!refs.some((r) => r.table === ref.table && r.column === ref.column)) refs.push(ref);
      }
    }
    if (refs.length) result.set(c.target, refs);
  }
  return result;
}

export interface ColumnFlow {
  /** Code of the column in the table asked about. */
  column: string;
  /** Columns it is computed from, with the mapping that does it. */
  from: (ColumnRef & { mapping: string })[];
  /** Columns of other tables computed from it. */
  to: (ColumnRef & { mapping: string })[];
}

/** Direct column lineage of every column of a table: where its value comes from and where it goes. */
export function tableColumnLineage(table: Table, model: Pick<Model, 'tables' | 'mappings'>): ColumnFlow[] {
  const flows = new Map<string, ColumnFlow>(table.columns.map((c) => [c.code, { column: c.code, from: [], to: [] }]));
  for (const mapping of model.mappings) {
    const lineage = mappingColumnLineage(mapping, model);
    for (const [target, refs] of lineage) {
      if (mapping.target === table.code) flows.get(target)?.from.push(...refs.map((r) => ({ ...r, mapping: mapping.id })));
      for (const r of refs) {
        if (r.table === table.code && mapping.target !== table.code) flows.get(r.column)?.to.push({ table: mapping.target, column: target, mapping: mapping.id });
      }
    }
  }
  return [...flows.values()];
}

// ---------------------------------------------------------------------------------------------
// The whole flow through one table or one column

export interface FlowNode {
  /** Table code, or `TABLE.COLUMN` in the flow of a column. */
  key: string;
  table: string;
  column?: string;
  /** 0 = the table/column asked about, negative = what it is loaded from, positive = what it feeds. */
  level: number;
  /** A source table that is not in the model. */
  external?: boolean;
}

export interface FlowEdge {
  from: string;
  to: string;
  /** Ids of the mappings that carry the data along the edge. */
  mappings: string[];
}

export interface DataFlow {
  start: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

/**
 * Everything the table (or one of its columns) is transitively loaded from and everything it feeds,
 * as a layered graph. Levels are the longest paths to the start, so every edge goes left to right.
 */
export function dataFlow(model: Pick<Model, 'tables' | 'mappings'>, table: string, column?: string): DataFlow {
  const all = new Map<string, FlowEdge>();
  const link = (from: string, to: string, mapping: string) => {
    if (from === to) return;
    const id = `${from}\n${to}`;
    const edge = all.get(id) ?? { from, to, mappings: [] };
    if (!edge.mappings.includes(mapping)) edge.mappings.push(mapping);
    all.set(id, edge);
  };
  if (column === undefined) for (const e of lineageEdges(model)) link(e.from, e.to, e.mapping.id);
  else {
    for (const mapping of model.mappings) {
      for (const [target, refs] of mappingColumnLineage(mapping, model)) for (const r of refs) link(`${r.table}.${r.column}`, `${mapping.target}.${target}`, mapping.id);
    }
  }
  const start = column === undefined ? table : `${table}.${column}`;
  const into = new Map<string, FlowEdge[]>();
  const outOf = new Map<string, FlowEdge[]>();
  for (const e of all.values()) {
    into.set(e.to, [...(into.get(e.to) ?? []), e]);
    outOf.set(e.from, [...(outOf.get(e.from) ?? []), e]);
  }
  const levels = new Map<string, number>([[start, 0]]);
  const edges: FlowEdge[] = [];
  for (const [edgesOf, far, step] of [
    [into, (e: FlowEdge) => e.from, -1],
    [outOf, (e: FlowEdge) => e.to, 1],
  ] as const) {
    // Reachable nodes first, then the longest distance of each from the start.
    const reached = new Set<string>();
    const queue = [start];
    while (queue.length) {
      for (const e of edgesOf.get(queue.pop()!) ?? []) {
        const next = far(e);
        if (next === start || levels.has(next) || reached.has(next)) continue;
        reached.add(next);
        queue.push(next);
      }
    }
    const near = step < 0 ? outOf : into;
    const nearEnd = (e: FlowEdge) => (step < 0 ? e.to : e.from);
    const distance = new Map<string, number>([[start, 0]]);
    const visiting = new Set<string>();
    const measure = (key: string): number => {
      const known = distance.get(key);
      if (known !== undefined) return known;
      if (visiting.has(key)) return 0; // mappings in a circle: break it here
      visiting.add(key);
      const value = 1 + Math.max(0, ...(near.get(key) ?? []).map(nearEnd).filter((k) => k === start || reached.has(k)).map(measure));
      visiting.delete(key);
      distance.set(key, value);
      return value;
    };
    for (const key of reached) measure(key);
    for (const key of reached) levels.set(key, step * distance.get(key)!);
    for (const key of [start, ...reached]) {
      for (const e of edgesOf.get(key) ?? []) if (reached.has(far(e)) && Math.sign(levels.get(far(e))! - levels.get(key)!) === step) edges.push(e);
    }
  }
  const known = new Set(model.tables.map((t) => t.code));
  const nodes = [...levels].map(([key, level]): FlowNode => {
    const [t, c] = column === undefined ? [key, undefined] : [key.slice(0, key.indexOf('.')), key.slice(key.indexOf('.') + 1)];
    return { key, table: t, ...(c ? { column: c } : {}), level, ...(known.has(t) ? {} : { external: true }) };
  });
  return { start, nodes: nodes.sort((a, b) => a.level - b.level || a.key.localeCompare(b.key)), edges };
}
