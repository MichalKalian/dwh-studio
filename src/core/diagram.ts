import { findTableType } from './tables.ts';
import type { Area, Diagram, DiagramNode, Model, Table } from './types.ts';

export const ALL_DIAGRAM = 'all';
/** The whole model laid out and framed by areas. An area id is a slug, so it never starts with `_`. */
export const AREAS_DIAGRAM = '_areas';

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
  if (diagramId === ALL_DIAGRAM || diagramId === AREAS_DIAGRAM) return { tables: model.tables, external: new Set() };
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

// ---------------------------------------------------------------------------------------------
// Diagram by areas

const FRAME_PADDING = 22;
const FRAME_TITLE = 30;
const GROUP_GAP = 70;
/** Groups are put next to each other until a row is about this wide. */
const ROW_WIDTH = 3200;

/** Tables drawn inside one area frame. `area` is undefined for tables without any (existing) area. */
export interface AreaGroup {
  id: string;
  area?: Area;
  tables: Table[];
}

/** The area a table is drawn in: the first of its areas that exists (the "main" area). */
export function mainArea(table: Table, model: Pick<Model, 'areas'>): Area | undefined {
  for (const id of table.areas) {
    const area = model.areas.find((a) => a.id === id);
    if (area) return area;
  }
  return undefined;
}

/**
 * A table whose main area changed gives up its place in the diagram by areas, so that it is
 * placed anew among the tables of its new area instead of stretching that area's frame.
 */
export function releaseFromAreaDiagram(diagrams: Diagram[], before: Table, after: Table, model: Pick<Model, 'areas'>): Diagram[] {
  if (mainArea(before, model)?.id === mainArea(after, model)?.id) return diagrams;
  return diagrams.map((d) => (d.id === AREAS_DIAGRAM && d.nodes.some((n) => n.table === after.code) ? { ...d, nodes: d.nodes.filter((n) => n.table !== after.code) } : d));
}

/** Tables grouped by their main area, in the order of the model's areas; tables without an area come last. */
export function areaGroups(model: Pick<Model, 'areas'>, tables: Table[]): AreaGroup[] {
  const groups: AreaGroup[] = model.areas.map((area) => ({ id: area.id, area, tables: [] }));
  const none: AreaGroup = { id: '', tables: [] };
  for (const t of tables) {
    const area = mainArea(t, model);
    (area ? groups.find((g) => g.id === area.id)! : none).tables.push(t);
  }
  return [...groups, none].filter((g) => g.tables.length > 0);
}

export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Frame around the tables of a group at their current positions (with room for the title on top). */
export function groupFrame(group: AreaGroup, positions: Map<string, DiagramNode>, display: ColumnDisplay | BoxDisplay): Frame | undefined {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const t of group.tables) {
    const p = positions.get(t.code);
    if (!p) continue;
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x + BOX_WIDTH);
    maxY = Math.max(maxY, p.y + boxHeight(t, display));
  }
  if (minX === Infinity) return undefined;
  return { x: minX - FRAME_PADDING, y: minY - FRAME_PADDING - FRAME_TITLE, width: maxX - minX + 2 * FRAME_PADDING, height: maxY - minY + 2 * FRAME_PADDING + FRAME_TITLE };
}

/**
 * Positions for the diagram by areas. Every area is a block of its tables (inside laid out by layer),
 * blocks stand next to each other in rows. Stored positions win; a table without one goes under
 * the tables of its area, a whole new area to the right of everything.
 */
export function layoutByAreas(model: Model, tables: Table[], stored: DiagramNode[] | undefined, display: ColumnDisplay | BoxDisplay): Map<string, DiagramNode> {
  const groups = areaGroups(model, tables);
  // Fresh layout of everything: each group by layer, groups packed into rows.
  const fresh = new Map<string, DiagramNode>();
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const g of groups) {
    const inner = layoutDiagram(model, g.tables, [], display);
    const frame = groupFrame(g, inner, display)!;
    if (x > 0 && x + frame.width > ROW_WIDTH) {
      x = 0;
      y += rowHeight + GROUP_GAP;
      rowHeight = 0;
    }
    for (const n of inner.values()) fresh.set(n.table, { table: n.table, x: n.x - frame.x + x, y: n.y - frame.y + y });
    x += frame.width + GROUP_GAP;
    rowHeight = Math.max(rowHeight, frame.height);
  }

  const result = new Map<string, DiagramNode>();
  for (const n of stored ?? []) {
    if (tables.some((t) => t.code === n.table)) result.set(n.table, n);
  }
  if (result.size === 0) return fresh;

  let right = -Infinity;
  let top = Infinity;
  for (const t of tables) {
    const p = result.get(t.code);
    if (!p) continue;
    right = Math.max(right, p.x + BOX_WIDTH);
    top = Math.min(top, p.y);
  }
  for (const g of groups) {
    const missing = g.tables.filter((t) => !result.has(t.code));
    if (missing.length === 0) continue;
    const frame = groupFrame(g, result, display);
    if (frame) {
      // Under the tables the area already has.
      let below = frame.y + frame.height - FRAME_PADDING + GAP_Y;
      for (const t of missing) {
        result.set(t.code, { table: t.code, x: frame.x + FRAME_PADDING, y: below });
        below += boxHeight(t, display) + GAP_Y;
      }
    } else {
      // A new area: its fresh block, moved to the right of the stored diagram and level with its top.
      const block = groupFrame(g, fresh, display)!;
      const dx = right + GROUP_GAP + FRAME_PADDING - (block.x + FRAME_PADDING);
      const dy = top - (block.y + FRAME_PADDING + FRAME_TITLE);
      for (const t of missing) {
        const p = fresh.get(t.code)!;
        result.set(t.code, { table: t.code, x: p.x + dx, y: p.y + dy });
      }
      right += GROUP_GAP + block.width;
    }
  }
  return result;
}
