import { findTableType } from './tables.ts';
import type { Diagram, DiagramNode, Model, Table } from './types.ts';

export const ALL_DIAGRAM = 'all';

export const BOX_WIDTH = 250;
export const HEADER_HEIGHT = 30;
export const ROW_HEIGHT = 18;
const BOX_PADDING = 8;
const GAP_X = 110;
const GAP_Y = 40;

export type ColumnDisplay = 'all' | 'keys' | 'none';

/** What a diagram box shows: which columns, and whether standard (type-given) columns are left out. */
export interface BoxDisplay {
  columns: ColumnDisplay;
  /** Hides standard columns except keys, so the box shows what the user modeled. */
  hideStandard?: boolean;
}

const asBox = (display: ColumnDisplay | BoxDisplay): BoxDisplay => (typeof display === 'string' ? { columns: display } : display);

/** Columns shown in a diagram box: all, only keys (PK, BK, FK) or none. */
export function visibleColumns(table: Table, display: ColumnDisplay | BoxDisplay) {
  const { columns, hideStandard } = asBox(display);
  if (columns === 'none') return [];
  const fk = foreignKeyColumns(table);
  return table.columns.filter((c) => {
    const key = c.pk || c.bk || fk.has(c.code);
    if (hideStandard && c.origin === 'standard' && !key) return false;
    return columns === 'all' || key;
  });
}

export function foreignKeyColumns(table: Table): Set<string> {
  return new Set(table.relations.flatMap((r) => r.columns.map((c) => c.from)));
}

export function boxHeight(table: Table, display: ColumnDisplay | BoxDisplay): number {
  const none = asBox(display).columns === 'none';
  const rows = visibleColumns(table, display).length;
  const hidden = table.columns.length - rows;
  return HEADER_HEIGHT + (rows + (hidden > 0 && !none ? 1 : 0)) * ROW_HEIGHT + (none ? 0 : BOX_PADDING);
}

/** Tables shown in a diagram: the whole model or the tables of one area. */
export function diagramTables(model: Model, diagramId: string, includeRelated: boolean): { tables: Table[]; external: Set<string> } {
  if (diagramId === ALL_DIAGRAM) return { tables: model.tables, external: new Set() };
  const own = model.tables.filter((t) => t.areas.includes(diagramId));
  const codes = new Set(own.map((t) => t.code));
  const external = new Set<string>();
  if (includeRelated) {
    // Shortcuts: parents referenced by area tables and historization partners outside the area.
    for (const t of own) {
      for (const r of t.relations) if (!codes.has(r.to)) external.add(r.to);
      if (t.historizedTable && !codes.has(t.historizedTable)) external.add(t.historizedTable);
      if (t.historizes && !codes.has(t.historizes)) external.add(t.historizes);
    }
  }
  const extTables = model.tables.filter((t) => external.has(t.code));
  return { tables: [...own, ...extTables], external };
}

/**
 * Positions for all tables of a diagram. Stored positions win; tables without one are
 * placed automatically in columns by layer (STG → REF → CORE → HIST → MART).
 */
export function layoutDiagram(model: Model, tables: Table[], stored: DiagramNode[] | undefined, display: ColumnDisplay | BoxDisplay): Map<string, DiagramNode> {
  const result = new Map<string, DiagramNode>();
  for (const n of stored ?? []) {
    if (tables.some((t) => t.code === n.table)) result.set(n.table, n);
  }
  const missing = tables.filter((t) => !result.has(t.code));
  if (missing.length === 0) return result;

  // Column order: staging, reference data next to the core tables that use them, history, marts.
  const preferred = ['STG', 'REF', 'CORE', 'HIST', 'MART'];
  const layers = [...new Set([...preferred, ...model.standards.tableTypes.map((t) => t.layer)])];
  const layerOf = (t: Table) => {
    const i = layers.indexOf(findTableType(model.standards, t.type)?.layer ?? '');
    return i === -1 ? layers.length : i;
  };
  // Start new tables to the right of / below already placed ones.
  let offsetX = 0;
  for (const n of result.values()) offsetX = Math.max(offsetX, n.x + BOX_WIDTH + GAP_X);

  const columns = new Map<number, Table[]>();
  for (const t of missing) columns.set(layerOf(t), [...(columns.get(layerOf(t)) ?? []), t]);
  let col = 0;
  for (const key of [...columns.keys()].sort((a, b) => a - b)) {
    let y = 0;
    for (const t of columns.get(key)!.sort((a, b) => a.code.localeCompare(b.code))) {
      result.set(t.code, { table: t.code, x: offsetX + col * (BOX_WIDTH + GAP_X), y });
      y += boxHeight(t, display) + GAP_Y;
    }
    col += 1;
  }
  return result;
}

/** Replaces the stored nodes of one diagram. */
export function setDiagramNodes(diagrams: Diagram[], id: string, nodes: DiagramNode[]): Diagram[] {
  const rounded = nodes.map((n) => ({ table: n.table, x: Math.round(n.x), y: Math.round(n.y) })).sort((a, b) => a.table.localeCompare(b.table));
  const exists = diagrams.some((d) => d.id === id);
  return exists ? diagrams.map((d) => (d.id === id ? { ...d, nodes: rounded } : d)) : [...diagrams, { id, nodes: rounded }];
}

/** Keeps diagram nodes in sync with renamed (or deleted, when `to` is undefined) tables. */
export function renameDiagramTable(diagrams: Diagram[], from: string, to: string | undefined): Diagram[] {
  return diagrams.map((d) => {
    if (!d.nodes.some((n) => n.table === from)) return d;
    return {
      ...d,
      nodes: to === undefined ? d.nodes.filter((n) => n.table !== from) : d.nodes.map((n) => (n.table === from ? { ...n, table: to } : n)),
    };
  });
}
