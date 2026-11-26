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
