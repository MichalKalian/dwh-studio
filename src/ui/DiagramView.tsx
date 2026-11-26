import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from 'react';
import {
  ALL_DIAGRAM,
  AREAS_DIAGRAM,
  BOX_WIDTH,
  HEADER_HEIGHT,
  ROW_HEIGHT,
  areaGroups,
  boxHeight,
  diagramTables,
  foreignKeyColumns,
  groupBoxes,
  groupFrame,
  keyIn,
  layoutByAreas,
  layoutDiagram,
  mainArea,
  nodeKey,
  visibleColumns,
  type BoxDisplay,
  type DiagramBox,
  type ColumnDisplay,
} from '../core/diagram.ts';
import { modelLayers, tableLayer } from '../core/layers.ts';
import { EXTERNAL_UID, LINEAGE_DIAGRAM, layoutLineage, lineageChain, lineageEdges, lineageTables } from '../core/lineage.ts';
import { findTableType } from '../core/tables.ts';
import type { Area, DiagramNode, Model, Table } from '../core/types.ts';
import type { Issue } from '../core/validate.ts';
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
  onOpenMapping: (uid?: string) => void;
  /** Findings of the model checks; tables with errors or warnings are marked. */
  issues: Issue[];
}

type Drag =
  | { kind: 'pan'; startX: number; startY: number; view: View }
  | { kind: 'node'; startX: number; startY: number; node: DiagramNode; moved: boolean }
  | { kind: 'group'; keys: string[]; startX: number; startY: number; moved: boolean }
  | { kind: 'marquee'; startX: number; startY: number };

export function DiagramView({ model, store, onOpenTable, onOpenMapping, issues }: Props) {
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
  /** Boxes selected together (Shift+click, Shift+drag); dragging one of them moves them all. */
  const [multi, setMulti] = useState<Set<string>>(new Set());
  /** Selection rectangle being drawn, in canvas pixels. */
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number }>();
  const [find, setFind] = useState('');
  /** A whole area being dragged by its title: its tables and the offset so far. */
  const [groupDrag, setGroupDrag] = useState<{ keys: string[]; dx: number; dy: number }>();
  const byAreas = diagramId === AREAS_DIAGRAM;
  /** Data lineage: tables connected by the mappings that load them, instead of by relations. */
  const lineage = diagramId === LINEAGE_DIAGRAM;
  const [everyArea, setEveryArea] = useFlag('diagramEveryArea');
  /** In the diagram by areas: draw a table in each of its areas (as a shortcut outside its main one). */
  const shortcuts = byAreas && everyArea;
  const drag = useRef<Drag>(undefined);
  const container = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const { tables, external } = useMemo(() => {
    const all = lineage ? lineageTables(model) : diagramTables(model, diagramId, includeRelated);
    return layer ? { ...all, tables: all.tables.filter((t) => tableLayer(t, model).code === layer) } : all;
  }, [model, diagramId, includeRelated, layer, lineage]);
  const stored = model.diagrams.find((d) => d.id === diagramId)?.nodes;
  const groups = useMemo(() => (byAreas ? areaGroups(model, tables, shortcuts) : []), [byAreas, model, tables, shortcuts]);
  /** What is drawn: one box per table, plus its shortcuts in the diagram by areas. */
  const boxes = useMemo<DiagramBox[]>(() => (byAreas ? groupBoxes(groups) : tables.map((table) => ({ key: table.code, table }))), [byAreas, groups, tables]);
  const positions = useMemo(() => {
    const p = lineage ? layoutLineage(model, tables, stored, display) : byAreas ? layoutByAreas(model, tables, stored, display, shortcuts) : layoutDiagram(model, tables, stored, display);
    if (dragPos) p.set(nodeKey(dragPos), dragPos);
    for (const key of groupDrag?.keys ?? []) {
      const n = p.get(key);
      if (n) p.set(key, { ...n, x: n.x + groupDrag!.dx, y: n.y + groupDrag!.dy });
    }
    return p;
  }, [model, tables, stored, display, dragPos, groupDrag, byAreas, shortcuts, lineage]);
  /** Worst finding of the checks per table (errors and warnings only), for the marker on its box. */
  const markers = useMemo(() => {
    const result = new Map<string, { level: 'error' | 'warning'; text: string }>();
    for (const i of issues) {
      if (!i.table || i.level === 'info') continue;
      const m = result.get(i.table);
      result.set(i.table, { level: m?.level === 'error' ? 'error' : i.level, text: `${m ? `${m.text}\n` : ''}${i.message}` });
    }
    return result;
  }, [issues]);
  /** Lineage edges between the shown tables, and the tables on the flow through the selected one. */
  const flow = useMemo(() => {
    if (!lineage) return { edges: [], focus: undefined };
    const shown = new Set(tables.map((t) => t.code));
    const edges = lineageEdges(model).filter((e) => shown.has(e.from) && shown.has(e.to));
    if (!selected || !shown.has(selected)) return { edges, focus: undefined };
    const chain = lineageChain(selected, edges);
    return { edges, focus: new Set([selected, ...chain.upstream, ...chain.downstream]) };
  }, [lineage, model, tables, selected]);
  /**
   * The box a relation from `child` to the table `code` leads to: the one in the same area if there
   * is one, otherwise the table's main box. A shortcut only shows relations inside its own area.
   */
  const parentBox = useMemo(() => {
    const main = new Map(boxes.filter((b) => !b.area).map((b) => [b.table.code, b]));
    const inGroup = new Map(boxes.filter((b) => b.group !== undefined).map((b) => [`${b.group}|${b.table.code}`, b]));
    return (child: DiagramBox, code: string) => inGroup.get(`${child.group}|${code}`) ?? (child.area ? undefined : main.get(code));
  }, [boxes]);

  const fit = useCallback(() => {
    const el = container.current;
    if (!el || positions.size === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const b of boxes) {
      const p = positions.get(b.key);
      if (!p) continue;
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + BOX_WIDTH);
      maxY = Math.max(maxY, p.y + boxHeight(b.table, display));
    }
    const pad = 40;
    const k = Math.max(0.2, Math.min(1.2, (el.clientWidth - pad * 2) / (maxX - minX), (el.clientHeight - pad * 2) / (maxY - minY)));
    setView({ k, x: pad - minX * k + (el.clientWidth - pad * 2 - (maxX - minX) * k) / 2, y: pad - minY * k });
  }, [positions, boxes, display]);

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
  const fitKey = `${diagramId}|${columnDisplay}|${hideStandard}|${includeRelated}|${layer}|${model.manifest.layerScheme}|${shortcuts}`;
  const lastFit = useRef('');
  useEffect(() => {
    if (size.w > 0 && size.h > 0 && lastFit.current !== fitKey) {
      lastFit.current = fitKey;
      fit();
    }
  }, [fitKey, fit, size]);

  /** Stored positions of tables the layer filter hides; saving the diagram must not lose them. */
  const hiddenNodes = () => (stored ?? []).filter((n) => !boxes.some((b) => b.key === nodeKey(n)));

  const persist = (override?: DiagramNode) => {
    const nodes = boxes.map((b) => (override && nodeKey(override) === b.key ? override : positions.get(b.key)!)).filter(Boolean);
    store.actions.setDiagramNodes(diagramId, [...nodes, ...hiddenNodes()]);
  };

  const onPointerDown = (e: RPointerEvent, key?: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    if (key && e.shiftKey) {
      // Shift+click adds the box to the selection or takes it out.
      const next = new Set(multi.size ? multi : selected ? [selected] : []);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      setMulti(next);
      setSelected(key);
    } else if (key && multi.size > 1 && multi.has(key)) {
      drag.current = { kind: 'group', keys: [...multi], startX: e.clientX, startY: e.clientY, moved: false };
    } else if (key) {
      setMulti(new Set());
      setSelected(key);
      drag.current = { kind: 'node', startX: e.clientX, startY: e.clientY, node: positions.get(key)!, moved: false };
    } else if (e.shiftKey) {
      drag.current = { kind: 'marquee', startX: e.clientX, startY: e.clientY };
    } else {
      setMulti(new Set());
      setSelected(undefined);
      drag.current = { kind: 'pan', startX: e.clientX, startY: e.clientY, view };
    }
  };

  /** Centres the view on a table and selects it. */
  const focusOn = (code: string) => {
    const box = boxes.find((b) => b.table.code.toUpperCase() === code.trim().toUpperCase());
    const p = box && positions.get(box.key);
    const el = container.current;
    if (!box || !p || !el) return false;
    const k = Math.max(view.k, 0.9);
    setView({ k, x: el.clientWidth / 2 - (p.x + BOX_WIDTH / 2) * k, y: el.clientHeight / 2 - (p.y + boxHeight(box.table, display) / 2) * k });
    setMulti(new Set());
    setSelected(box.key);
    return true;
  };

  /** Dragging an area by its title moves all its tables. */
  const onGroupPointerDown = (e: RPointerEvent, keys: string[]) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    setSelected(undefined);
    drag.current = { kind: 'group', keys, startX: e.clientX, startY: e.clientY, moved: false };
  };

  const onPointerMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (d.kind === 'marquee') {
      const rect = container.current!.getBoundingClientRect();
      setMarquee({ x1: d.startX - rect.left, y1: d.startY - rect.top, x2: e.clientX - rect.left, y2: e.clientY - rect.top });
    } else if (d.kind === 'pan') {
      setView({ ...d.view, x: d.view.x + dx, y: d.view.y + dy });
    } else if (d.kind === 'group') {
      if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
      setGroupDrag({ keys: d.keys, dx: dx / view.k, dy: dy / view.k });
    } else {
      if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
      setDragPos({ ...d.node, x: d.node.x + dx / view.k, y: d.node.y + dy / view.k });
    }
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = undefined;
    if (d?.kind === 'node' && d.moved && dragPos) persist(dragPos);
    // `positions` already contain the offset of the dragged area.
    if (d?.kind === 'group' && d.moved && groupDrag) persist();
    if (d?.kind === 'marquee' && marquee) {
      // Boxes touched by the rectangle, compared in canvas pixels.
      const [left, right] = [Math.min(marquee.x1, marquee.x2), Math.max(marquee.x1, marquee.x2)];
      const [top, bottom] = [Math.min(marquee.y1, marquee.y2), Math.max(marquee.y1, marquee.y2)];
      const hit = boxes.filter((b) => {
        const p = positions.get(b.key)!;
        const x = p.x * view.k + view.x;
        const y = p.y * view.k + view.y;
        return x < right && x + BOX_WIDTH * view.k > left && y < bottom && y + boxHeight(b.table, display) * view.k > top;
      });
      setMulti(new Set(hit.map((b) => b.key)));
      setSelected(hit[0]?.key);
    }
    setMarquee(undefined);
    setDragPos(undefined);
    setGroupDrag(undefined);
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
    const fresh = lineage ? layoutLineage(model, tables, [], display) : byAreas ? layoutByAreas(model, tables, [], display, shortcuts) : layoutDiagram(model, tables, [], display);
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
        for (const property of ['fill', 'stroke', 'fill-opacity', 'stroke-opacity', 'stroke-width', 'stroke-dasharray']) {
          el.setAttribute(property, style.getPropertyValue(property));
        }
        el.removeAttribute('class');
        el.removeAttribute('style');
      });
    });
    clone.querySelector('g')?.removeAttribute('transform');
    clone.querySelector('rect')?.remove(); // the dotted canvas background
    let maxX = 0;
    let maxY = 0;
    for (const b of boxes) {
      const p = positions.get(b.key)!;
      maxX = Math.max(maxX, p.x + BOX_WIDTH + 40);
      maxY = Math.max(maxY, p.y + boxHeight(b.table, display) + 40);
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
          <option value={AREAS_DIAGRAM}>Celý model podle oblastí</option>
          <option value={LINEAGE_DIAGRAM}>Datová linie (mappingy)</option>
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
        {byAreas && (
          <label className="check" title="Tabulka ve více oblastech se zakreslí v každé z nich; mimo svou hlavní oblast jako zástupce (čárkovaný rámeček).">
            <input type="checkbox" checked={everyArea} onChange={(e) => setEveryArea(e.target.checked)} />
            tabulku v každé její oblasti
          </label>
        )}
        {diagramId !== ALL_DIAGRAM && !byAreas && !lineage && (
          <label className="check">
            <input type="checkbox" checked={includeRelated} onChange={(e) => setIncludeRelated(e.target.checked)} />
            navázané tabulky z jiných oblastí
          </label>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (focusOn(find)) setFind('');
          }}
        >
          <input
            className="find-table"
            list="diagram-tables"
            placeholder="Najít tabulku…"
            title="Vyberte nebo napište kód tabulky; diagram se na ni vystředí"
            value={find}
            onChange={(e) => {
              setFind(e.target.value);
              // Picking from the list jumps right away.
              if (boxes.some((b) => b.table.code === e.target.value) && focusOn(e.target.value)) setFind('');
            }}
          />
          <datalist id="diagram-tables">
            {[...new Set(boxes.map((b) => b.table.code))].sort().map((code) => (
              <option key={code} value={code} />
            ))}
          </datalist>
        </form>
        {multi.size > 1 && <span className="small muted">vybráno {multi.size}</span>}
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
        {tables.length === 0 && <div className="empty">{lineage ? 'Model nemá žádné mappingy, datovou linii není z čeho sestavit.' : 'V tomto diagramu nejsou žádné tabulky.'}</div>}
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
            {/* Areas: a frame around the tables of each area, moved as a whole by its title */}
            {groups.map((g) => {
              const f = groupFrame(g, positions, display);
              if (!f) return null;
              const color = g.area?.color ?? undefined;
              return (
                <g key={`area-${g.id}`} className={g.area ? 'd-area' : 'd-area none'} style={color ? { color } : undefined}>
                  <rect x={f.x} y={f.y} width={f.width} height={f.height} rx={12} className="d-area-frame" pointerEvents="none" />
                  <rect
                    x={f.x}
                    y={f.y}
                    width={f.width}
                    height={30}
                    rx={12}
                    className="d-area-title"
                    style={{ cursor: 'move' }}
                    onPointerDown={(e) => onGroupPointerDown(e, g.tables.map((t) => keyIn(g, t)))}
                  >
                    <title>{[g.area?.name ?? 'Bez oblasti', g.area?.description, 'Tažením za název přesunete celou oblast'].filter(Boolean).join('\n')}</title>
                  </rect>
                  <text x={f.x + 14} y={f.y + 20} fontSize={14} fontWeight={700} className="d-area-name" pointerEvents="none">
                    {g.area?.name ?? 'Bez oblasti'}
                    <tspan fontWeight={400} fontSize={11} dx={8}>
                      {g.tables.length} {g.tables.length === 1 ? 'tabulka' : g.tables.length < 5 ? 'tabulky' : 'tabulek'}
                    </tspan>
                  </text>
                </g>
              );
            })}
            {/* Data lineage: source → target of every mapping */}
            {flow.edges.map((e, i) => {
              const a = positions.get(e.from);
              const b = positions.get(e.to);
              const source = boxes.find((x) => x.key === e.from);
              const target = boxes.find((x) => x.key === e.to);
              if (!a || !b || !source || !target) return null;
              const p = connector(a, source.table, HEADER_HEIGHT / 2, b, target.table, HEADER_HEIGHT / 2);
              const dim = flow.focus && !(flow.focus.has(e.from) && flow.focus.has(e.to));
              return (
                <g key={`f-${i}`} className={dim ? 'd-flow dim' : 'd-flow'}>
                  <path d={p.d} fill="none" className="d-flow-line" strokeWidth={1.6} />
                  <path d={`M ${p.x2} ${p.y2} l ${p.d2 * 10} -5 v 10 z`} className="d-flow-arrow" />
                  <text
                    x={p.mx}
                    y={p.my - 5}
                    fontSize={10}
                    textAnchor="middle"
                    className="d-flow-label"
                    style={{ cursor: 'pointer' }}
                    onPointerDown={(ev) => ev.stopPropagation()}
                    onClick={() => onOpenMapping(e.mapping.uid)}
                  >
                    <title>{`Mapping ${e.mapping.id}: ${e.from} → ${e.to}\nKliknutím otevřete mapping`}</title>
                    {e.mapping.id}
                  </text>
                </g>
              );
            })}
            {/* Historization links */}
            {(lineage ? [] : boxes).map((box) => {
              const t = box.table;
              const source = t.historizes ? parentBox(box, t.historizes) : undefined;
              if (!source) return null;
              const p = connector(positions.get(source.key)!, source.table, HEADER_HEIGHT / 2, positions.get(box.key)!, t, HEADER_HEIGHT / 2);
              return (
                <g key={`h-${box.key}`}>
                  <path d={p.d} fill="none" stroke="#7c3aed" strokeWidth={1.5} strokeDasharray="6 4" />
                  <text x={p.mx} y={p.my - 6} fontSize={11} fill="#7c3aed" textAnchor="middle">
                    historie
                  </text>
                </g>
              );
            })}
            {/* Relations: child (N) → parent (1) */}
            {(lineage ? [] : boxes).flatMap((box) => {
              const child = box.table;
              return child.relations.map((r, i) => {
                const target = child.historizes === r.to ? undefined : parentBox(box, r.to);
                if (!target) return null;
                const parent = target.table;
                const fromCol = r.columns[0]?.from;
                const toCol = r.columns[0]?.to;
                const p = connector(positions.get(box.key)!, child, rowY(child, fromCol, display), positions.get(target.key)!, parent, rowY(parent, toCol, display));
                const active = selected === box.key || selected === target.key;
                const cls = active ? 'd-rel active' : 'd-rel';
                return (
                  <g key={`r-${box.key}-${i}`}>
                    <title>{`${r.name ?? ''} ${child.code} → ${parent.code} (${r.cardinality})\n${r.columns.map((c) => `${c.from} → ${c.to}`).join('\n')}`}</title>
                    <path d={p.d} fill="none" className={cls} strokeWidth={active ? 2 : 1.3} />
                    {endMarker(p.x1, p.y1, p.d1, r.cardinality === '1:1' ? 'one' : 'many', cls)}
                    {endMarker(p.x2, p.y2, p.d2, 'one', cls)}
                  </g>
                );
              });
            })}
            {/* Tables */}
            {boxes.map((box) => {
              const t = box.table;
              const p = positions.get(box.key)!;
              return (
                <TableBox
                  key={box.key}
                  table={t}
                  x={p.x}
                  y={p.y}
                  color={colorOf(t)}
                  layer={t.type ? tableLayer(t, model).code : ''}
                  display={display}
                  external={external.has(t.code) || !!box.area}
                  dim={!!flow.focus && !flow.focus.has(t.code)}
                  note={box.area ? `Zástupce; hlavní oblast: ${mainArea(t, model)?.name ?? ''}` : !external.has(t.code) ? undefined : lineage ? 'Zdroj mimo model' : 'Tabulka z jiné oblasti'}
                  otherAreas={byAreas && !shortcuts ? otherAreas(t, model) : undefined}
                  selected={selected === box.key || multi.has(box.key)}
                  marker={markers.get(t.code)}
                  onPointerDown={(e) => onPointerDown(e, box.key)}
                  onOpen={() => !t.uid?.startsWith(EXTERNAL_UID) && onOpenTable(t.uid)}
                />
              );
            })}
          </g>
          {marquee && (
            <rect
              className="d-marquee"
              x={Math.min(marquee.x1, marquee.x2)}
              y={Math.min(marquee.y1, marquee.y2)}
              width={Math.abs(marquee.x2 - marquee.x1)}
              height={Math.abs(marquee.y2 - marquee.y1)}
              pointerEvents="none"
            />
          )}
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
          {lineage && <div className="muted small">Šipka = mapping (zdroj → cíl). Klik na tabulku zvýrazní její tok.</div>}
          <div className="muted small">Dvojklik otevře tabulku · Shift+klik nebo Shift+tažení vybere více</div>
        </div>
      </div>
    </div>
  );
}

/** Areas of the table other than its main one (the one whose frame it is drawn in). */
function otherAreas(table: Table, model: Model): Area[] {
  const main = mainArea(table, model);
  return model.areas.filter((a) => table.areas.includes(a.id) && a.id !== main?.id);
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
  /** Fades the box out (it is not on the highlighted flow). */
  dim?: boolean;
  /** Errors or warnings of the model checks for this table. */
  marker?: { level: 'error' | 'warning'; text: string };
  /** Why the box is drawn as external (shown in its tooltip). */
  note?: string;
  /** Areas the table also belongs to besides the one it is drawn in (diagram by areas). */
  otherAreas?: Area[];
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
      opacity={props.dim ? 0.25 : external ? 0.75 : 1}
    >
      <title>{[`${t.name} (${t.code})`, t.descriptionEn, t.descriptionCz, props.note].filter(Boolean).join('\n')}</title>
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
      {props.marker && (
        <g className={`d-marker ${props.marker.level}`}>
          <title>{props.marker.text}</title>
          <circle cx={0} cy={0} r={9} />
          <text x={0} y={4} fontSize={12} fontWeight={700} textAnchor="middle">
            !
          </text>
        </g>
      )}
      {(props.otherAreas ?? []).map((a, i) => (
        <circle key={a.id} cx={BOX_WIDTH - 9 - i * 13} cy={-8} r={4.5} fill={a.color ?? '#64748b'} className="d-area-dot">
          <title>{`Patří také do oblasti ${a.name}`}</title>
        </circle>
      ))}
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
