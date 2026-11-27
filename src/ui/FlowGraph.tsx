import { useMemo } from 'react';
import type { DataFlow, FlowNode } from '../core/lineage.ts';
import { t } from '../core/i18n.ts';

const GAP_X = 64;
const GAP_Y = 8;
const PAD = 6;

interface Props {
  flow: DataFlow;
  onOpenNode: (node: FlowNode) => void;
  /** Called with the id of a mapping. */
  onOpenMapping: (id: string) => void;
}

/** The flow of data through a table or a column: sources on the left, what it feeds on the right. */
export function FlowGraph({ flow, onOpenNode, onOpenMapping }: Props) {
  const byColumn = flow.nodes.some((n) => n.column);
  const width = byColumn ? 210 : 170;
  const height = byColumn ? 38 : 26;
  const layout = useMemo(() => {
    const levels = [...new Set(flow.nodes.map((n) => n.level))].sort((a, b) => a - b);
    const y = new Map<string, number>();
    const neighbours = (key: string) => flow.edges.flatMap((e) => (e.from === key ? [e.to] : e.to === key ? [e.from] : []));
    // From the start outwards: a node sits near the nodes it is connected to, so that lines cross less.
    for (const level of [...levels].sort((a, b) => Math.abs(a) - Math.abs(b))) {
      const nodes = flow.nodes.filter((n) => n.level === level);
      const weight = (n: FlowNode) => {
        const placed = neighbours(n.key).map((k) => y.get(k)).filter((v): v is number => v !== undefined);
        return placed.length ? placed.reduce((a, b) => a + b, 0) / placed.length : 0;
      };
      const sorted = nodes.map((n) => ({ n, w: weight(n) })).sort((a, b) => a.w - b.w || a.n.key.localeCompare(b.n.key));
      const top = -(sorted.length * (height + GAP_Y) - GAP_Y) / 2;
      sorted.forEach(({ n }, i) => y.set(n.key, top + i * (height + GAP_Y)));
    }
    const minY = Math.min(0, ...y.values());
    const x = (level: number) => PAD + (level - levels[0]) * (width + GAP_X);
    const at = new Map(flow.nodes.map((n) => [n.key, { x: x(n.level), y: y.get(n.key)! - minY + PAD }]));
    return { at, width: x(levels.at(-1) ?? 0) + width + PAD, height: Math.max(...y.values()) - minY + height + 2 * PAD };
  }, [flow, width, height]);

  return (
    <div className="flow-graph">
      <svg width={layout.width} height={layout.height}>
        <defs>
          <marker id="flow-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0,0 L8,4 L0,8 z" className="flow-arrow" />
          </marker>
        </defs>
        {flow.edges.map((e) => {
          const a = layout.at.get(e.from)!;
          const b = layout.at.get(e.to)!;
          const [x1, y1, x2, y2] = [a.x + width, a.y + height / 2, b.x - 2, b.y + height / 2];
          const bend = (x2 - x1) / 2;
          const d = `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
          return (
            <g key={`${e.from}>${e.to}`} className="flow-edge" onClick={() => onOpenMapping(e.mappings[0])}>
              <title>{t('{from} → {to}\nmapping {p2} (klik otevře mapping)', { from: e.from, to: e.to, p2: e.mappings.join(', ') })}</title>
              <path d={d} className="hit" />
              <path d={d} markerEnd="url(#flow-arrow)" />
            </g>
          );
        })}
        {flow.nodes.map((n) => {
          const p = layout.at.get(n.key)!;
          return (
            <g
              key={n.key}
              transform={`translate(${p.x},${p.y})`}
              className={`flow-node ${n.key === flow.start ? 'start' : ''} ${n.external ? 'external' : ''}`}
              onClick={() => !n.external && onOpenNode(n)}
            >
              <title>{n.external ? t('{table}: zdroj mimo model', { table: n.table }) : n.key === flow.start ? n.key : t('{key} (klik otevře tabulku)', { key: n.key })}</title>
              <rect width={width} height={height} rx={3} />
              <text x={8} y={byColumn ? 15 : 17} className="table">
                {n.table}
              </text>
              {n.column && (
                <text x={8} y={30} className="column">
                  {n.column}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
