import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from 'react';
import {
  ALL_DIAGRAM,
  BOX_WIDTH,
  HEADER_HEIGHT,
  ROW_HEIGHT,
  boxHeight,
  diagramTables,
  foreignKeyColumns,
  layoutDiagram,
  visibleColumns,
  type BoxDisplay,
  type ColumnDisplay,
} from '../core/diagram.ts';
import { modelLayers, tableLayer } from '../core/layers.ts';
import { findTableType } from '../core/tables.ts';
import type { DiagramNode, Model, Table } from '../core/types.ts';
import { useFlag, withLightTheme } from './prefs.ts';
import type { ModelStore } from './useModelStore.ts';

const FALLBACK_COLOR = '#475569';

interface View {
  x: number;
  y: number;
  k: number;
}

interface Props {
  model: Model;
  store: ModelStore;
  onOpenTable: (uid?: string) => void;
}

type Drag =
  | { kind: 'pan'; startX: number; startY: number; view: View }
  | { kind: 'node'; code: string; startX: number; startY: number; node: DiagramNode; moved: boolean };

export function DiagramView({ model, store, onOpenTable }: Props) {
  const [diagramId, setDiagramId] = useState<string>(ALL_DIAGRAM);
  const [columnDisplay, setColumnDisplay] = useState<ColumnDisplay>('all');
  const [hideStandard, setHideStandard] = useFlag('hideStandardColumns');
  const display = useMemo<BoxDisplay>(() => ({ columns: columnDisplay, hideStandard }), [columnDisplay, hideStandard]);
  /** Code of the layer shown; empty = all layers. */
  const [layer, setLayer] = useState('');
  const [includeRelated, setIncludeRelated] = useState(true);
  const [view, setView] = useState<View>({ x: 40, y: 40, k: 1 });
  const [selected, setSelected] = useState<string>();
  const [dragPos, setDragPos] = useState<DiagramNode>();
  const drag = useRef<Drag>(undefined);
  const container = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const { tables, external } = useMemo(() => {
    const all = diagramTables(model, diagramId, includeRelated);
    return layer ? { ...all, tables: all.tables.filter((t) => tableLayer(t, model).code === layer) } : all;
  }, [model, diagramId, includeRelated, layer]);
  const stored = model.diagrams.find((d) => d.id === diagramId)?.nodes;
  const positions = useMemo(() => {
    const p = layoutDiagram(model, tables, stored, display);
    if (dragPos) p.set(dragPos.table, dragPos);
    return p;
  }, [model, tables, stored, display, dragPos]);
  const byCode = useMemo(() => new Map(tables.map((t) => [t.code, t])), [tables]);

  const fit = useCallback(() => {
    const el = container.current;
    if (!el || positions.size === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const t of tables) {
      const p = positions.get(t.code);
      if (!p) continue;
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + BOX_WIDTH);
      maxY = Math.max(maxY, p.y + boxHeight(t, display));
    }
    const pad = 40;
    const k = Math.max(0.2, Math.min(1.2, (el.clientWidth - pad * 2) / (maxX - minX), (el.clientHeight - pad * 2) / (maxY - minY)));
    setView({ k, x: pad - minX * k + (el.clientWidth - pad * 2 - (maxX - minX) * k) / 2, y: pad - minY * k });
  }, [positions, tables, display]);

  // Track the canvas size; fitting before the canvas is laid out gives a wrong zoom.
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fit the diagram when it is first shown and when switching diagrams or column display.
  const fitKey = `${diagramId}|${columnDisplay}|${hideStandard}|${includeRelated}|${layer}|${model.manifest.layerScheme}`;
  const lastFit = useRef('');
  useEffect(() => {
    if (size.w > 0 && size.h > 0 && lastFit.current !== fitKey) {
      lastFit.current = fitKey;
      fit();
    }
  }, [fitKey, fit, size]);

  /** Stored positions of tables the layer filter hides; saving the diagram must not lose them. */
  const hiddenNodes = () => (stored ?? []).filter((n) => !tables.some((t) => t.code === n.table));

  const persist = (override?: DiagramNode) => {
    const nodes = tables.map((t) => (override && override.table === t.code ? override : positions.get(t.code)!)).filter(Boolean);
    store.actions.setDiagramNodes(diagramId, [...nodes, ...hiddenNodes()]);
  };

  const onPointerDown = (e: RPointerEvent, code?: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    if (code) {
      setSelected(code);
      drag.current = { kind: 'node', code, startX: e.clientX, startY: e.clientY, node: positions.get(code)!, moved: false };
    } else {
      setSelected(undefined);
      drag.current = { kind: 'pan', startX: e.clientX, startY: e.clientY, view };
    }
  };

  const onPointerMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (d.kind === 'pan') {
      setView({ ...d.view, x: d.view.x + dx, y: d.view.y + dy });
    } else {
      if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
      setDragPos({ table: d.code, x: d.node.x + dx / view.k, y: d.node.y + dy / view.k });
    }
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = undefined;
    if (d?.kind === 'node' && d.moved && dragPos) persist(dragPos);
    setDragPos(undefined);
  };

  const onWheel = (e: RWheelEvent) => {
    const rect = container.current!.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const k = Math.max(0.15, Math.min(2.5, view.k * Math.exp(-e.deltaY * 0.0015)));
    setView({ k, x: mx - ((mx - view.x) * k) / view.k, y: my - ((my - view.y) * k) / view.k });
  };

  const zoomBy = (f: number) => {
    const el = container.current!;
    const cx = el.clientWidth / 2;
    const cy = el.clientHeight / 2;
    const k = Math.max(0.15, Math.min(2.5, view.k * f));
    setView({ k, x: cx - ((cx - view.x) * k) / view.k, y: cy - ((cy - view.y) * k) / view.k });
  };

  const autoLayout = () => {
    if (stored?.length && !confirm('Zahodit ruční rozmístění zobrazených tabulek a rozložit je automaticky?')) return;
    const fresh = layoutDiagram(model, tables, [], display);
    store.actions.setDiagramNodes(diagramId, [...fresh.values(), ...hiddenNodes()]);
    lastFit.current = '';
  };

  const exportSvg = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    // Colours come from the stylesheet (theme); a standalone file needs them as attributes. Always the light theme.
    withLightTheme(() => {
      const originals = svg.querySelectorAll<SVGElement>('*');
      clone.querySelectorAll<SVGElement>('*').forEach((el, i) => {
        const style = getComputedStyle(originals[i]);
        el.setAttribute('fill', style.fill);
        el.setAttribute('stroke', style.stroke);
        el.removeAttribute('class');
      });
    });
    clone.querySelector('g')?.removeAttribute('transform');
    clone.querySelector('rect')?.remove(); // the dotted canvas background
    let maxX = 0;
    let maxY = 0;
    for (const t of tables) {
      const p = positions.get(t.code)!;
      maxX = Math.max(maxX, p.x + BOX_WIDTH + 40);
      maxY = Math.max(maxY, p.y + boxHeight(t, display) + 40);
    }
    clone.setAttribute('viewBox', `-40 -40 ${maxX + 40} ${maxY + 40}`);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const blob = new Blob([clone.outerHTML], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${model.manifest.name}-${diagramId}.svg`.replace(/[^\w.-]+/g, '_');
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const colorOf = (t: Table) => findTableType(model.standards, t.type)?.color ?? FALLBACK_COLOR;
  const usedTypes = model.standards.tableTypes.filter((tt) => tables.some((t) => t.type === tt.id));

  return (
    <div className="diagram">
      <div className="diagram-toolbar">
        <select value={diagramId} onChange={(e) => setDiagramId(e.target.value)} title="Diagram">
          <option value={ALL_DIAGRAM}>Celý model</option>
          {model.areas.map((a) => (
            <option key={a.id} value={a.id}>
              Oblast: {a.name}
            </option>
          ))}
        </select>
        <select value={layer} onChange={(e) => setLayer(e.target.value)} title="Vrstva (podle členění vrstev v nastavení modelu)">
          <option value="">Všechny vrstvy</option>
          {modelLayers(model).map((l) => (
            <option key={l.code} value={l.code}>
              {l.code}
              {l.name !== l.code ? ` – ${l.name}` : ''}
            </option>
          ))}
        </select>
        <select value={columnDisplay} onChange={(e) => setColumnDisplay(e.target.value as ColumnDisplay)} title="Zobrazení sloupců">
          <option value="all">Všechny sloupce</option>
          <option value="keys">Jen klíče (PK, BK, FK)</option>
          <option value="none">Jen tabulky</option>
        </select>
        {columnDisplay !== 'none' && (
          <label className="check" title="Skryje sloupce dané typem tabulky (auditní sloupce); klíče zůstanou">
            <input type="checkbox" checked={hideStandard} onChange={(e) => setHideStandard(e.target.checked)} />
            skrýt standardní sloupce
          </label>
        )}
        {diagramId !== ALL_DIAGRAM && (
          <label className="check">
            <input type="checkbox" checked={includeRelated} onChange={(e) => setIncludeRelated(e.target.checked)} />
            navázané tabulky z jiných oblastí
          </label>
        )}
        <div className="spacer" />
        <button onClick={() => zoomBy(1 / 1.2)} title="Oddálit">
          −
        </button>
        <span className="small muted zoom">{Math.round(view.k * 100)} %</span>
        <button onClick={() => zoomBy(1.2)} title="Přiblížit">
          +
        </button>
        <button onClick={fit}>Přizpůsobit</button>
        <button onClick={autoLayout}>Automaticky rozložit</button>
        <button onClick={exportSvg} title="Stáhnout diagram jako obrázek SVG">
          Export SVG
        </button>
      </div>
      <div className="diagram-canvas" ref={container} onWheel={onWheel}>
        {tables.length === 0 && <div className="empty">V tomto diagramu nejsou žádné tabulky.</div>}
        <svg
          ref={svgRef}
          width="100%"
          height="100%"
          onPointerDown={(e) => onPointerDown(e)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          style={{ fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif' }}
        >
          <defs>
            <pattern id="grid" width={20 * view.k} height={20 * view.k} patternUnits="userSpaceOnUse" x={view.x} y={view.y}>
              <circle cx={1} cy={1} r={0.8} className="d-dot" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#grid)" className="grid-bg" />
          <g className="viewport" transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
            {/* Historization links */}
            {tables
              .filter((t) => t.historizes && byCode.has(t.historizes))
              .map((t) => {
                const a = positions.get(t.historizes!)!;
                const b = positions.get(t.code)!;
                const p = connector(a, byCode.get(t.historizes!)!, HEADER_HEIGHT / 2, b, t, HEADER_HEIGHT / 2);
                return (
                  <g key={`h-${t.code}`}>
                    <path d={p.d} fill="none" stroke="#7c3aed" strokeWidth={1.5} strokeDasharray="6 4" />
                    <text x={p.mx} y={p.my - 6} fontSize={11} fill="#7c3aed" textAnchor="middle">
                      historie
                    </text>
                  </g>
                );
              })}
            {/* Relations: child (N) → parent (1) */}
            {tables.flatMap((child) =>
              child.relations
                .filter((r) => byCode.has(r.to) && !(child.historizes === r.to))
                .map((r, i) => {
                  const parent = byCode.get(r.to)!;
                  const cp = positions.get(child.code)!;
                  const pp = positions.get(parent.code)!;
                  const fromCol = r.columns[0]?.from;
                  const toCol = r.columns[0]?.to;
                  const p = connector(cp, child, rowY(child, fromCol, display), pp, parent, rowY(parent, toCol, display));
                  const active = selected === child.code || selected === parent.code;
                  const cls = active ? 'd-rel active' : 'd-rel';
                  return (
                    <g key={`r-${child.code}-${i}`}>
                      <title>{`${r.name ?? ''} ${child.code} → ${parent.code} (${r.cardinality})\n${r.columns.map((c) => `${c.from} → ${c.to}`).join('\n')}`}</title>
                      <path d={p.d} fill="none" className={cls} strokeWidth={active ? 2 : 1.3} />
                      {endMarker(p.x1, p.y1, p.d1, r.cardinality === '1:1' ? 'one' : 'many', cls)}
                      {endMarker(p.x2, p.y2, p.d2, 'one', cls)}
                    </g>
                  );
                }),
            )}
            {/* Tables */}
            {tables.map((t) => {
              const p = positions.get(t.code)!;
              return (
                <TableBox
                  key={t.code}
                  table={t}
                  x={p.x}
                  y={p.y}
                  color={colorOf(t)}
                  layer={tableLayer(t, model).code}
                  display={display}
                  external={external.has(t.code)}
                  selected={selected === t.code}
                  onPointerDown={(e) => onPointerDown(e, t.code)}
                  onOpen={() => onOpenTable(t.uid)}
                />
              );
            })}
          </g>
        </svg>
        <div className="legend">
          {usedTypes.map((tt) => (
            <div key={tt.id}>
              <span className="swatch" style={{ background: tt.color ?? FALLBACK_COLOR }} />
              {tt.name}
            </div>
          ))}
          <div>
            <svg width="26" height="10">
              <line x1="0" y1="5" x2="26" y2="5" stroke="#7c3aed" strokeWidth="1.5" strokeDasharray="5 3" />
            </svg>
            historizace
          </div>
          <div className="muted small">Dvojklik otevře tabulku</div>
        </div>
      </div>
    </div>
  );
}

/** Vertical offset (from the box top) of a column row, or the header middle if the column is hidden. */
function rowY(table: Table, column: string | undefined, display: BoxDisplay): number {
  const cols = visibleColumns(table, display);
  const i = column ? cols.findIndex((c) => c.code === column) : -1;
  return i === -1 ? HEADER_HEIGHT / 2 : HEADER_HEIGHT + 4 + i * ROW_HEIGHT + ROW_HEIGHT / 2;
}

/** Bezier connector between two boxes, leaving/entering on the facing sides. */
function connector(a: DiagramNode, _ta: Table, ay: number, b: DiagramNode, _tb: Table, by: number) {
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

/** Crow's foot notation: "many" = three prongs, "one" = two bars. `dir` points away from the box. */
function endMarker(x: number, y: number, dir: number, kind: 'one' | 'many', className: string) {
  if (kind === 'many') {
    return (
      <g className={className} strokeWidth={1.3}>
        <line x1={x + dir * 14} y1={y} x2={x} y2={y - 7} />
        <line x1={x + dir * 14} y1={y} x2={x} y2={y} />
        <line x1={x + dir * 14} y1={y} x2={x} y2={y + 7} />
        <line x1={x + dir * 18} y1={y - 6} x2={x + dir * 18} y2={y + 6} />
      </g>
    );
  }
  return (
    <g className={className} strokeWidth={1.3}>
      <line x1={x + dir * 8} y1={y - 6} x2={x + dir * 8} y2={y + 6} />
      <line x1={x + dir * 13} y1={y - 6} x2={x + dir * 13} y2={y + 6} />
    </g>
  );
}

function TableBox(props: {
  table: Table;
  x: number;
  y: number;
  color: string;
  layer: string;
  display: BoxDisplay;
  external: boolean;
  selected: boolean;
  onPointerDown: (e: RPointerEvent) => void;
  onOpen: () => void;
}) {
  const { table: t, x, y, color, layer, display, external, selected } = props;
  const cols = visibleColumns(t, display);
  const hidden = t.columns.length - cols.length;
  const fk = foreignKeyColumns(t);
  const h = boxHeight(t, display);
  return (
    <g
      transform={`translate(${x},${y})`}
      onPointerDown={props.onPointerDown}
      onDoubleClick={props.onOpen}
      style={{ cursor: 'move' }}
      opacity={external ? 0.75 : 1}
    >
      <title>{[`${t.name} (${t.code})`, t.descriptionEn, t.descriptionCz, external ? 'Tabulka z jiné oblasti' : ''].filter(Boolean).join('\n')}</title>
      <rect
        width={BOX_WIDTH}
        height={h}
        rx={6}
        className={selected ? 'd-box selected' : 'd-box'}
        style={external && !selected ? { stroke: color } : undefined}
        strokeWidth={selected ? 2.5 : 1}
        strokeDasharray={external ? '5 3' : undefined}
        filter="drop-shadow(0 1px 2px rgba(15,23,42,0.12))"
      />
      <path d={`M0 6 a6 6 0 0 1 6 -6 h${BOX_WIDTH - 12} a6 6 0 0 1 6 6 v${HEADER_HEIGHT - 6} h-${BOX_WIDTH} z`} fill={color} />
      <text x={10} y={19} fontSize={13} fontWeight={700} fill="#fff">
        {clip(t.code, 24)}
      </text>
      <text x={BOX_WIDTH - 10} y={19} fontSize={10} fill="#fff" textAnchor="end" opacity={0.9}>
        {external ? `↗ ${layer}` : layer}
      </text>
      {cols.map((c, i) => {
        const ry = HEADER_HEIGHT + 4 + i * ROW_HEIGHT;
        const isFk = fk.has(c.code);
        const tag = c.pk ? 'PK' : isFk ? 'FK' : c.bk ? 'BK' : '';
        const muted = c.origin === 'standard' && !c.pk;
        return (
          <g key={i} transform={`translate(0,${ry})`}>
            {tag && (
              <text x={10} y={13} fontSize={9} fontWeight={700} className={c.pk ? 'd-pk' : isFk ? 'd-fk' : 'd-bk'}>
                {tag}
              </text>
            )}
            <text x={32} y={13} fontSize={11.5} className={muted ? 'd-muted' : 'd-text'} fontWeight={c.pk ? 600 : 400}>
              {clip(c.code, 22)}
            </text>
            <text x={BOX_WIDTH - 10} y={13} fontSize={10} className="d-muted" textAnchor="end">
              {clip(c.type, 14)}
              {c.nullable === false && !c.pk ? ' *' : ''}
            </text>
          </g>
        );
      })}
      {hidden > 0 && display.columns !== 'none' && (
        <text x={32} y={HEADER_HEIGHT + 4 + cols.length * ROW_HEIGHT + 13} fontSize={11} className="d-muted">
          … +{hidden} {hidden === 1 ? 'sloupec' : hidden < 5 ? 'sloupce' : 'sloupců'}
        </text>
      )}
    </g>
  );
}

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
