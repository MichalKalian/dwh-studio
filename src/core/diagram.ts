import { findTableType } from './tables.ts';
import type { Area, Diagram, DiagramNode, Model, Table } from './types.ts';

export const ALL_DIAGRAM = 'all';
/** The whole model laid out and framed by areas. An area id is a slug, so it never starts with `_`. */
export const AREAS_DIAGRAM = '_areas';

export const BOX_WIDTH = 250;
export const HEADER_HEIGHT = 30;
export const ROW_HEIGHT = 18;
const BOX_PADDING = 8;
export const GAP_X = 110;
export const GAP_Y = 40;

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

  const byLayer = new Map<number, Table[]>();
  for (const t of missing) byLayer.set(layerOf(t), [...(byLayer.get(layerOf(t)) ?? []), t]);
  // A layer with many tables takes several columns, so that the diagram keeps the shape of a screen
  // instead of growing into one endless column.
  const limit = columnLimit(missing, display);
  const placed = new Map<string, number>();
  let col = 0;
  for (const key of [...byLayer.keys()].sort((a, b) => a - b)) {
    for (const column of splitColumns(relatedOrder(byLayer.get(key)!, placed), display, limit)) {
      let y = 0;
      for (const t of column) {
        result.set(t.code, { table: t.code, x: offsetX + col * (BOX_WIDTH + GAP_X), y });
        placed.set(t.code, y);
        y += boxHeight(t, display) + GAP_Y;
      }
      col += 1;
    }
  }
  return result;
}

/** Height of a column that gives a set of tables roughly the shape of a wide screen. */
function columnLimit(tables: Table[], display: ColumnDisplay | BoxDisplay): number {
  const total = tables.reduce((n, t) => n + boxHeight(t, display) + GAP_Y, 0);
  return Math.max(1100, Math.sqrt((total * (BOX_WIDTH + GAP_X)) / 1.6));
}

/** Splits an ordered list of tables into columns of similar height, none (much) higher than the limit. */
function splitColumns(tables: Table[], display: ColumnDisplay | BoxDisplay, limit: number): Table[][] {
  const height = (t: Table) => boxHeight(t, display) + GAP_Y;
  const total = tables.reduce((n, t) => n + height(t), 0);
  const count = Math.max(1, Math.ceil(total / limit));
  const target = total / count;
  const columns: Table[][] = [[]];
  let used = 0;
  for (const t of tables) {
    // A column is closed when the next table would take it further from the target than leaving it out.
    if (columns.at(-1)!.length > 0 && columns.length < count && used + height(t) / 2 > target) {
      columns.push([]);
      used = 0;
    }
    columns.at(-1)!.push(t);
    used += height(t);
  }
  return columns;
}

/** Codes of the tables a table is tied to: by its relations and by historization. */
const tiesOf = (t: Table): string[] => [...t.relations.map((r) => r.to), t.historizes, t.historizedTable].filter((c): c is string => !!c);

/**
 * Tables in an order that keeps related ones together: groups tied by relations stay in one run
 * (walked from table to table), and the groups follow the tables they are related to among those
 * already placed (`placed`: code → y), so that the lines to the previous columns stay short.
 */
function relatedOrder(tables: Table[], placed: Map<string, number>): Table[] {
  const byCode = new Map(tables.map((t) => [t.code, t]));
  const ties = new Map<string, Set<string>>(tables.map((t) => [t.code, new Set()]));
  for (const t of tables) {
    for (const other of tiesOf(t)) {
      if (other !== t.code && byCode.has(other)) {
        ties.get(t.code)!.add(other);
        ties.get(other)!.add(t.code);
      }
    }
  }
  /** Where the table would like to be: the middle of the placed tables it is related to. */
  const anchors = new Map<string, number[]>();
  for (const t of tables) anchors.set(t.code, tiesOf(t).map((c) => placed.get(c)).filter((y): y is number => y !== undefined));
  const seen = new Set<string>();
  const groups: { tables: Table[]; anchor: number }[] = [];
  for (const start of [...tables].sort((a, b) => a.code.localeCompare(b.code))) {
    if (seen.has(start.code)) continue;
    const group: Table[] = [];
    const stack = [start.code];
    while (stack.length) {
      const code = stack.pop()!;
      if (seen.has(code)) continue;
      seen.add(code);
      group.push(byCode.get(code)!);
      stack.push(...[...ties.get(code)!].sort((a, b) => b.localeCompare(a)));
    }
    const ys = group.flatMap((t) => anchors.get(t.code)!);
    groups.push({ tables: group, anchor: ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : Number.POSITIVE_INFINITY });
  }
  // Groups without a tie to anything placed keep the order of their codes, after the anchored ones.
  return groups.sort((a, b) => a.anchor - b.anchor).flatMap((g) => g.tables);
}

/**
 * Layout by relations, whatever the layers: every group of tables tied by relations is one block,
 * referenced tables on the left and the tables that refer to them to the right; the blocks are
 * packed into rows. Tables without any relation come last, in a grid. Good for models that are not
 * built layer by layer.
 */
export function layoutByRelations(tables: Table[], display: ColumnDisplay | BoxDisplay): Map<string, DiagramNode> {
  const byCode = new Map(tables.map((t) => [t.code, t]));
  const parents = new Map<string, string[]>(tables.map((t) => [t.code, [...new Set(tiesOfParents(t))].filter((c) => c !== t.code && byCode.has(c))]));
  const ties = new Map<string, Set<string>>(tables.map((t) => [t.code, new Set()]));
  for (const [code, list] of parents) {
    for (const p of list) {
      ties.get(code)!.add(p);
      ties.get(p)!.add(code);
    }
  }
  // Depth of a table: how far it is from a table that refers to nothing (those go to the left).
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const depthOf = (code: string): number => {
    const known = depth.get(code);
    if (known !== undefined) return known;
    if (visiting.has(code)) return 0; // relations in a circle: break it here
    visiting.add(code);
    const value = Math.max(-1, ...parents.get(code)!.map(depthOf)) + 1;
    visiting.delete(code);
    depth.set(code, value);
    return value;
  };
  const seen = new Set<string>();
  const blocks: Table[][] = [];
  const alone: Table[] = [];
  for (const start of [...tables].sort((a, b) => a.code.localeCompare(b.code))) {
    if (seen.has(start.code)) continue;
    const block: Table[] = [];
    const stack = [start.code];
    while (stack.length) {
      const code = stack.pop()!;
      if (seen.has(code)) continue;
      seen.add(code);
      block.push(byCode.get(code)!);
      stack.push(...ties.get(code)!);
    }
    if (block.length === 1) alone.push(block[0]);
    else blocks.push(block);
  }
  const result = new Map<string, DiagramNode>();
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  // Blocks are laid out first and packed into rows afterwards, when the size of the whole is known.
  const laid: { local: Map<string, DiagramNode>; width: number; height: number }[] = [];
  const put = (local: Map<string, DiagramNode>, size: { width: number; height: number }) => laid.push({ local, ...size });
  for (const block of blocks.sort((a, b) => b.length - a.length || a[0].code.localeCompare(b[0].code))) {
    const local = new Map<string, DiagramNode>();
    const placed = new Map<string, number>();
    const limit = columnLimit(block, display);
    let col = 0;
    let height = 0;
    for (const level of [...new Set(block.map((t) => depthOf(t.code)))].sort((a, b) => a - b)) {
      for (const column of splitColumns(relatedOrder(block.filter((t) => depthOf(t.code) === level), placed), display, limit)) {
        let top = 0;
        for (const t of column) {
          local.set(t.code, { table: t.code, x: col * (BOX_WIDTH + GAP_X), y: top });
          placed.set(t.code, top);
          top += boxHeight(t, display) + GAP_Y;
        }
        height = Math.max(height, top - GAP_Y);
        col += 1;
      }
    }
    put(local, { width: col * (BOX_WIDTH + GAP_X) - GAP_X, height });
  }
  if (alone.length) {
    const local = layoutGrid(alone, display);
    const nodes = [...local.values()];
    put(local, { width: Math.max(...nodes.map((n) => n.x)) + BOX_WIDTH, height: Math.max(...nodes.map((n) => n.y + boxHeight(byCode.get(n.table)!, display))) });
  }
  // Rows as wide as it takes for the whole to have the shape of a wide screen.
  const area = laid.reduce((n, b) => n + (b.width + GROUP_GAP) * (b.height + GROUP_GAP), 0);
  const rowWidth = Math.max(ROW_WIDTH, Math.sqrt(area * 1.8), ...laid.map((b) => b.width));
  for (const block of laid) {
    if (x > 0 && x + block.width > rowWidth) {
      x = 0;
      y += rowHeight + GROUP_GAP;
      rowHeight = 0;
    }
    for (const n of block.local.values()) result.set(n.table, { ...n, x: n.x + x, y: n.y + y });
    x += block.width + GROUP_GAP + GAP_X / 2;
    rowHeight = Math.max(rowHeight, block.height);
  }
  return result;
}

/** Tables a table refers to (the "one" side of its relations, the table it historizes). */
const tiesOfParents = (t: Table): string[] => [...t.relations.map((r) => r.to), t.historizes].filter((c): c is string => !!c);

/** Replaces the stored nodes of one diagram. */
export function setDiagramNodes(diagrams: Diagram[], id: string, nodes: DiagramNode[]): Diagram[] {
  const rounded = nodes
    .map((n) => ({ table: n.table, ...(n.area ? { area: n.area } : {}), x: Math.round(n.x), y: Math.round(n.y) }))
    .sort((a, b) => a.table.localeCompare(b.table) || (a.area ?? '').localeCompare(b.area ?? ''));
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
  /** Codes of the tables that are here only as shortcuts (this is not their main area). */
  shortcuts?: Set<string>;
}

/**
 * Identity of a box in a diagram. A table is normally drawn once and its code is the key; in the
 * diagram by areas it may also be drawn as a shortcut in another area, which adds the area id.
 */
export function boxKey(table: string, area?: string): string {
  return area ? `${table}@${area}` : table;
}

export const nodeKey = (node: DiagramNode) => boxKey(node.table, node.area);

/** Key of a table's box inside the given group. */
export function keyIn(group: AreaGroup, table: Table): string {
  return boxKey(table.code, group.shortcuts?.has(table.code) ? group.id : undefined);
}

/** A table as drawn in a diagram; `area` is set for a shortcut. */
export interface DiagramBox {
  key: string;
  table: Table;
  /** Id of the area group the box is drawn in (diagram by areas). */
  group?: string;
  area?: string;
}

/** All boxes of a diagram by areas, group by group. */
export function groupBoxes(groups: AreaGroup[]): DiagramBox[] {
  return groups.flatMap((g) => g.tables.map((table) => ({ key: keyIn(g, table), table, group: g.id, area: g.shortcuts?.has(table.code) ? g.id : undefined })));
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
  const main = mainArea(after, model)?.id;
  const mainChanged = mainArea(before, model)?.id !== main;
  // The main box stays while the main area does; a shortcut stays while the table is in that (non-main) area.
  const keep = (n: DiagramNode) => n.table !== after.code || (n.area ? after.areas.includes(n.area) && n.area !== main : !mainChanged);
  const next = diagrams.map((d) => (d.id === AREAS_DIAGRAM && !d.nodes.every(keep) ? { ...d, nodes: d.nodes.filter(keep) } : d));
  return next.some((d, i) => d !== diagrams[i]) ? next : diagrams;
}

/** Keeps shortcuts in the diagram by areas in sync with a renamed (or deleted, when `to` is undefined) area. */
export function renameDiagramArea(diagrams: Diagram[], from: string, to: string | undefined): Diagram[] {
  return diagrams.map((d) => {
    if (!d.nodes.some((n) => n.area === from)) return d;
    return { ...d, nodes: to === undefined ? d.nodes.filter((n) => n.area !== from) : d.nodes.map((n) => (n.area === from ? { ...n, area: to } : n)) };
  });
}

/**
 * Tables grouped by their main area, in the order of the model's areas; tables without an area come last.
 * With `everyArea` a table is also put, as a shortcut, into every other area it belongs to.
 */
export function areaGroups(model: Pick<Model, 'areas'>, tables: Table[], everyArea = false): AreaGroup[] {
  const groups: AreaGroup[] = model.areas.map((area) => ({ id: area.id, area, tables: [], shortcuts: new Set<string>() }));
  const none: AreaGroup = { id: '', tables: [] };
  for (const t of tables) {
    const area = mainArea(t, model);
    (area ? groups.find((g) => g.id === area.id)! : none).tables.push(t);
  }
  if (everyArea) {
    // Shortcuts come after the area's own tables.
    for (const t of tables) {
      const main = mainArea(t, model)?.id;
      for (const g of groups) {
        if (g.id !== main && t.areas.includes(g.id) && !g.shortcuts!.has(t.code)) {
          g.tables.push(t);
          g.shortcuts!.add(t.code);
        }
      }
    }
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
    const p = positions.get(keyIn(group, t));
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
 * Positions for the diagram by areas, keyed by box (see `boxKey`). Every area is a block of its
 * tables (inside laid out by layer), blocks stand next to each other in rows. Stored positions win;
 * a box without one goes under the boxes of its area, a whole new area to the right of everything.
 * With `everyArea` tables are also drawn as shortcuts in their other areas.
 */
export function layoutByAreas(
  model: Model,
  tables: Table[],
  stored: DiagramNode[] | undefined,
  display: ColumnDisplay | BoxDisplay,
  everyArea = false,
  /** Layout of the tables inside one area; by layer unless given. */
  inside: (tables: Table[]) => Map<string, DiagramNode> = (group) => layoutDiagram(model, group, [], display),
): Map<string, DiagramNode> {
  const groups = areaGroups(model, tables, everyArea);
  const node = (g: AreaGroup, t: Table, x: number, y: number): DiagramNode =>
    g.shortcuts?.has(t.code) ? { table: t.code, area: g.id, x, y } : { table: t.code, x, y };

  // Fresh layout of everything: each group by layer, groups packed into rows.
  const fresh = new Map<string, DiagramNode>();
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const g of groups) {
    // Inside one group a table occurs once, so the layout by table code can be reused.
    const inner = inside(g.tables);
    const frame = groupFrame({ ...g, shortcuts: undefined }, inner, display)!;
    if (x > 0 && x + frame.width > ROW_WIDTH) {
      x = 0;
      y += rowHeight + GROUP_GAP;
      rowHeight = 0;
    }
    for (const t of g.tables) {
      const n = inner.get(t.code)!;
      fresh.set(keyIn(g, t), node(g, t, n.x - frame.x + x, n.y - frame.y + y));
    }
    x += frame.width + GROUP_GAP;
    rowHeight = Math.max(rowHeight, frame.height);
  }

  const result = new Map<string, DiagramNode>();
  for (const n of stored ?? []) {
    if (fresh.has(nodeKey(n))) result.set(nodeKey(n), n);
  }
  if (result.size === 0) return fresh;

  let right = -Infinity;
  let top = Infinity;
  for (const g of groups) {
    for (const t of g.tables) {
      const p = result.get(keyIn(g, t));
      if (!p) continue;
      right = Math.max(right, p.x + BOX_WIDTH);
      top = Math.min(top, p.y);
    }
  }
  for (const g of groups) {
    const missing = g.tables.filter((t) => !result.has(keyIn(g, t)));
    if (missing.length === 0) continue;
    const frame = groupFrame(g, result, display);
    if (frame) {
      // Under the boxes the area already has.
      let below = frame.y + frame.height - FRAME_PADDING + GAP_Y;
      for (const t of missing) {
        result.set(keyIn(g, t), node(g, t, frame.x + FRAME_PADDING, below));
        below += boxHeight(t, display) + GAP_Y;
      }
    } else {
      // A new area: its fresh block, moved to the right of the stored diagram and level with its top.
      const block = groupFrame(g, fresh, display)!;
      const dx = right + GROUP_GAP + FRAME_PADDING - (block.x + FRAME_PADDING);
      const dy = top - (block.y + FRAME_PADDING + FRAME_TITLE);
      for (const t of missing) {
        const p = fresh.get(keyIn(g, t))!;
        result.set(keyIn(g, t), node(g, t, p.x + dx, p.y + dy));
      }
      right += GROUP_GAP + block.width;
    }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Geometry shared by the interactive diagram and the diagram drawn into the documentation

/** Vertical offset (from the box top) of a column row, or the header middle if the column is hidden. */
export function rowY(table: Table, column: string | undefined, display: ColumnDisplay | BoxDisplay): number {
  const cols = visibleColumns(table, display);
  const i = column ? cols.findIndex((c) => c.code === column) : -1;
  return i === -1 ? HEADER_HEIGHT / 2 : HEADER_HEIGHT + 4 + i * ROW_HEIGHT + ROW_HEIGHT / 2;
}

/** Bezier connector between two boxes, leaving/entering on the facing sides. */
export function connector(a: DiagramNode, _ta: Table, ay: number, b: DiagramNode, _tb: Table, by: number) {
  const acx = a.x + BOX_WIDTH / 2;
  const bcx = b.x + BOX_WIDTH / 2;
  let x1: number, x2: number, d1: number, d2: number;
  if (Math.abs(acx - bcx) < BOX_WIDTH * 0.8) {
    // Boxes above each other: loop out on the right side.
    x1 = a.x + BOX_WIDTH;
    x2 = b.x + BOX_WIDTH;
    d1 = 1;
    d2 = 1;
  } else if (acx < bcx) {
    x1 = a.x + BOX_WIDTH;
    x2 = b.x;
    d1 = 1;
    d2 = -1;
  } else {
    x1 = a.x;
    x2 = b.x + BOX_WIDTH;
    d1 = -1;
    d2 = 1;
  }
  const y1 = a.y + ay;
  const y2 = b.y + by;
  const c = Math.max(50, Math.abs(x2 - x1) / 2);
  const d = `M ${x1} ${y1} C ${x1 + d1 * c} ${y1}, ${x2 + d2 * c} ${y2}, ${x2} ${y2}`;
  return { d, x1, y1, x2, y2, d1, d2, mx: (x1 + x2) / 2 + (d1 === d2 ? d1 * c * 0.75 : 0), my: (y1 + y2) / 2 };
}

/** Shortens a text to `n` characters. */
export function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/** Automatic layout of tables that have nothing to order them by (one layer): columns of similar height. */
export function layoutGrid(tables: Table[], display: ColumnDisplay | BoxDisplay): Map<string, DiagramNode> {
  const result = new Map<string, DiagramNode>();
  // As many columns as it takes for the grid to have the shape of a wide screen, however many tables there are.
  const total = tables.reduce((n, t) => n + boxHeight(t, display) + GAP_Y, 0);
  const heights = new Array<number>(Math.max(1, Math.min(tables.length, Math.round(Math.sqrt((1.6 * total) / (BOX_WIDTH + GAP_X)))))).fill(0);
  for (const t of [...tables].sort((a, b) => a.code.localeCompare(b.code))) {
    const col = heights.indexOf(Math.min(...heights));
    result.set(t.code, { table: t.code, x: col * (BOX_WIDTH + GAP_X), y: heights[col] });
    heights[col] += boxHeight(t, display) + GAP_Y;
  }
  return result;
}

/**
 * Tables tied to the given ones by relations and historization. Directly: the tables they refer to
 * and the tables that refer to them. Indirectly as well (`indirect`): everything they refer to
 * through any number of steps, and everything that refers to them through any number of steps
 * (the two directions are not mixed, otherwise a shared reference table would pull in the whole model).
 */
export function relatedTables(tables: Table[], codes: Iterable<string>, indirect: boolean): Set<string> {
  const parents = new Map<string, string[]>(tables.map((t) => [t.code, tiesOfParents(t).filter((c) => c !== t.code)]));
  const children = new Map<string, string[]>();
  for (const [code, list] of parents) for (const p of list) children.set(p, [...(children.get(p) ?? []), code]);
  const start = [...codes];
  const result = new Set(start);
  for (const next of [parents, children]) {
    const seen = new Set(start);
    let front = start;
    while (front.length) {
      const reached = front.flatMap((c) => next.get(c) ?? []).filter((c) => !seen.has(c));
      for (const c of reached) {
        seen.add(c);
        result.add(c);
      }
      front = indirect ? [...new Set(reached)] : [];
    }
  }
  return result;
}
