import {
  BOX_WIDTH,
  HEADER_HEIGHT,
  ROW_HEIGHT,
  boxHeight,
  clip,
  connector,
  foreignKeyColumns,
  groupFrame,
  rowY,
  visibleColumns,
  type AreaGroup,
  type BoxDisplay,
  type DiagramBox,
} from './diagram.ts';
import { tableLayer } from './layers.ts';
import { FALLBACK_COLOR, HISTORY_COLOR } from './palette.ts';
import { safeColor } from './safe.ts';
import { findTableType } from './tables.ts';
import type { DiagramNode, Model, Table } from './types.ts';

/**
 * A diagram as a standalone SVG text, drawn without a browser: the same boxes, relations and area
 * frames as the interactive diagram, in the light colours and with plain attributes instead of
 * CSS classes, so it can be embedded in the documentation.
 */

export interface SvgDiagram {
  boxes: DiagramBox[];
  positions: Map<string, DiagramNode>;
  /** Area frames (diagram by areas); empty otherwise. */
  groups: AreaGroup[];
  /** Codes of tables drawn only because the shown ones refer to them. */
  external: Set<string>;
  display: BoxDisplay;
}

export interface SvgOptions {
  /** Link target of a table's box, e.g. its chapter in the documentation. */
  href?: (table: Table) => string | undefined;
}

const C = { surface: '#ffffff', border: '#c4cad3', text: '#1c2430', muted: '#8a929e', line: '#64748b', pk: '#8a5a1c', fk: '#2a528a', bk: '#4a7c6f', hist: HISTORY_COLOR };
const PAD = 24;

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plural = (n: number, one: string, few: string, many: string) => (n === 1 ? one : n < 5 ? few : many);

/** Crow's foot notation: "many" = three prongs, "one" = two bars. `dir` points away from the box. */
function endMarker(x: number, y: number, dir: number, kind: 'one' | 'many'): string {
  const line = (x1: number, y1: number, x2: number, y2: number) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
  const lines =
    kind === 'many'
      ? [line(x + dir * 14, y, x, y - 7), line(x + dir * 14, y, x, y), line(x + dir * 14, y, x, y + 7), line(x + dir * 18, y - 6, x + dir * 18, y + 6)]
      : [line(x + dir * 8, y - 6, x + dir * 8, y + 6), line(x + dir * 13, y - 6, x + dir * 13, y + 6)];
  return `<g stroke="${C.line}" stroke-width="1.3">${lines.join('')}</g>`;
}

function tableBox(box: DiagramBox, p: DiagramNode, model: Model, d: SvgDiagram, options: SvgOptions): string {
  const t = box.table;
  const external = d.external.has(t.code) || !!box.area;
  const color = safeColor(findTableType(model.standards, t.type)?.color, FALLBACK_COLOR);
  const layer = t.type ? tableLayer(t, model).code : '';
  const cols = visibleColumns(t, d.display);
  const hidden = t.columns.length - cols.length;
  const fk = foreignKeyColumns(t);
  const h = boxHeight(t, d.display);
  const rows = cols
    .map((c, i) => {
      const y = HEADER_HEIGHT + 4 + i * ROW_HEIGHT + 13;
      const isFk = fk.has(c.code);
      const tag = c.pk ? 'PK' : isFk ? 'FK' : c.bk ? 'BK' : '';
      const muted = c.origin === 'standard' && !c.pk;
      return (
        (tag ? `<text x="10" y="${y}" font-size="9" font-weight="700" fill="${c.pk ? C.pk : isFk ? C.fk : C.bk}">${tag}</text>` : '') +
        `<text x="32" y="${y}" font-size="11.5" fill="${muted ? C.muted : C.text}"${c.pk ? ' font-weight="600"' : ''}>${esc(clip(c.code, 22))}</text>` +
        `<text x="${BOX_WIDTH - 10}" y="${y}" font-size="10" fill="${C.muted}" text-anchor="end">${esc(clip(c.type, 14))}${c.nullable === false && !c.pk ? ' *' : ''}</text>`
      );
    })
    .join('');
  const more =
    hidden > 0 && d.display.columns !== 'none'
      ? `<text x="32" y="${HEADER_HEIGHT + 4 + cols.length * ROW_HEIGHT + 13}" font-size="11" fill="${C.muted}">… +${hidden} ${plural(hidden, 'sloupec', 'sloupce', 'sloupců')}</text>`
      : '';
  const body =
    `<title>${esc([`${t.name} (${t.code})`, t.descriptionEn, t.descriptionCz].filter(Boolean).join('\n'))}</title>` +
    `<rect width="${BOX_WIDTH}" height="${h}" rx="6" fill="${C.surface}" stroke="${external ? esc(color) : C.border}"${external ? ' stroke-dasharray="5 3"' : ''}/>` +
    `<path d="M0 6 a6 6 0 0 1 6 -6 h${BOX_WIDTH - 12} a6 6 0 0 1 6 6 v${HEADER_HEIGHT - 6} h-${BOX_WIDTH} z" fill="${esc(color)}"/>` +
    `<text x="10" y="19" font-size="13" font-weight="700" fill="#fff">${esc(clip(t.code, 24))}</text>` +
    `<text x="${BOX_WIDTH - 10}" y="19" font-size="10" fill="#fff" text-anchor="end" opacity="0.9">${esc(external ? `↗ ${layer}` : layer)}</text>` +
    rows +
    more;
  const href = options.href?.(t);
  const group = `<g transform="translate(${p.x},${p.y})"${external ? ' opacity="0.75"' : ''}>${body}</g>`;
  return href ? `<a href="${esc(href)}">${group}</a>` : group;
}

/** The diagram as an `<svg>` element sized by its content; empty text when there is nothing to draw. */
export function diagramSvg(model: Model, d: SvgDiagram, options: SvgOptions = {}): string {
  const placed = d.boxes.filter((b) => d.positions.has(b.key));
  if (placed.length === 0) return '';
  const at = (b: DiagramBox) => d.positions.get(b.key)!;
  const frames = d.groups.map((g) => ({ g, f: groupFrame(g, d.positions, d.display) })).filter((x) => !!x.f);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x: number, y: number, w: number, h: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  };
  for (const b of placed) grow(at(b).x, at(b).y, BOX_WIDTH, boxHeight(b.table, d.display));
  for (const { f } of frames) grow(f!.x, f!.y, f!.width, f!.height);

  // The box a relation leads to: the one in the same area, otherwise the table's main box.
  const main = new Map(placed.filter((b) => !b.area).map((b) => [b.table.code, b]));
  const inGroup = new Map(placed.filter((b) => b.group !== undefined).map((b) => [`${b.group}|${b.table.code}`, b]));
  const parentBox = (child: DiagramBox, code: string) => inGroup.get(`${child.group}|${code}`) ?? (child.area ? undefined : main.get(code));

  const parts: string[] = [];
  for (const { g, f } of frames) {
    const color = safeColor(g.area?.color, C.line);
    const n = g.tables.length;
    parts.push(
      `<g><rect x="${f!.x}" y="${f!.y}" width="${f!.width}" height="${f!.height}" rx="12" fill="${color}" fill-opacity="0.07" stroke="${color}" stroke-opacity="0.55" stroke-width="1.5"${g.area ? '' : ' stroke-dasharray="6 4"'}/>` +
        `<rect x="${f!.x}" y="${f!.y}" width="${f!.width}" height="30" rx="12" fill="${color}" fill-opacity="0.14"/>` +
        `<text x="${f!.x + 14}" y="${f!.y + 20}" font-size="14" font-weight="700" fill="${color}">${esc(g.area?.name ?? 'Bez oblasti')}<tspan font-weight="400" font-size="11" dx="8">${n} ${plural(n, 'tabulka', 'tabulky', 'tabulek')}</tspan></text></g>`,
    );
  }
  for (const box of placed) {
    const t = box.table;
    const source = t.historizes ? parentBox(box, t.historizes) : undefined;
    if (!source) continue;
    const p = connector(at(source), source.table, HEADER_HEIGHT / 2, at(box), t, HEADER_HEIGHT / 2);
    // The loop on the right side of stacked boxes reaches outside them.
    grow(Math.min(p.mx, p.x1) - 30, Math.min(p.y1, p.y2), Math.abs(p.mx - p.x1) + 60, Math.abs(p.y2 - p.y1));
    parts.push(
      `<g><path d="${p.d}" fill="none" stroke="${C.hist}" stroke-width="1.5" stroke-dasharray="6 4"/><text x="${p.mx}" y="${p.my - 6}" font-size="11" fill="${C.hist}" text-anchor="middle">historie</text></g>`,
    );
  }
  for (const box of placed) {
    const child = box.table;
    for (const r of child.relations) {
      const target = child.historizes === r.to ? undefined : parentBox(box, r.to);
      if (!target) continue;
      const parent = target.table;
      const p = connector(at(box), child, rowY(child, r.columns[0]?.from, d.display), at(target), parent, rowY(parent, r.columns[0]?.to, d.display));
      grow(Math.min(p.mx, p.x1, p.x2) - 20, Math.min(p.y1, p.y2), Math.abs(p.mx - p.x1) + 40, Math.abs(p.y2 - p.y1));
      parts.push(
        `<g><title>${esc(`${child.code} → ${parent.code} (${r.cardinality})\n${r.columns.map((c) => `${c.from} → ${c.to}`).join('\n')}`)}</title>` +
          `<path d="${p.d}" fill="none" stroke="${C.line}" stroke-width="1.3"/>${endMarker(p.x1, p.y1, p.d1, r.cardinality === '1:1' ? 'one' : 'many')}${endMarker(p.x2, p.y2, p.d2, 'one')}</g>`,
      );
    }
  }
  for (const box of placed) parts.push(tableBox(box, at(box), model, d, options));

  const round = Math.round;
  const [x, y, w, h] = [round(minX - PAD), round(minY - PAD), round(maxX - minX + 2 * PAD), round(maxY - minY + 2 * PAD)];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif">\n${parts.join('\n')}\n</svg>`;
}
