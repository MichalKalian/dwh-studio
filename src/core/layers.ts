import { findTableType } from './tables.ts';
import type { LayerScheme, Model, Table } from './types.ts';

/**
 * Layer schemes: the same table types can be shown as STG/REF/CORE/HIST/MART, as L0/L1/L2
 * or as bronze/silver/gold. A scheme only groups and labels; schemas of the tables do not change.
 */

export const DEFAULT_LAYER_SCHEME = 'dwh';

/** Schemes given to models that have none (saved before format 5 or with the section deleted). */
export const DEFAULT_LAYER_SCHEMES: LayerScheme[] = [
  {
    id: 'dwh',
    name: 'STG / REF / CORE / HIST / MART',
    layers: [
      { code: 'STG', name: 'Staging', includes: ['STG'] },
      { code: 'REF', name: 'Číselníky', includes: ['REF'] },
      { code: 'CORE', name: 'Core', includes: ['CORE'] },
      { code: 'HIST', name: 'Historie', includes: ['HIST'] },
      { code: 'MART', name: 'Datamart', includes: ['MART'] },
    ],
  },
  {
    id: 'levels',
    name: 'L0 / L1 / L2',
    layers: [
      { code: 'L0', name: 'Zdrojová data', includes: ['STG'] },
      { code: 'L1', name: 'Integrovaná data', includes: ['REF', 'CORE', 'HIST'] },
      { code: 'L2', name: 'Datamarty', includes: ['MART'] },
    ],
  },
  {
    id: 'medallion',
    name: 'Bronze / Silver / Gold',
    layers: [
      { code: 'BRONZE', name: 'Bronze', includes: ['STG'] },
      { code: 'SILVER', name: 'Silver', includes: ['REF', 'CORE', 'HIST'] },
      { code: 'GOLD', name: 'Gold', includes: ['MART'] },
    ],
  },
];

export interface LayerInfo {
  code: string;
  name: string;
}

type LayerModel = Pick<Model, 'manifest' | 'standards'>;

export function activeScheme(model: LayerModel): LayerScheme | undefined {
  const schemes = model.standards.layerSchemes ?? [];
  return schemes.find((s) => s.id === model.manifest.layerScheme) ?? schemes[0];
}

/** Layer of a table type's own `layer` in the active scheme; a layer no scheme covers stands for itself. */
function schemeLayer(base: string, model: LayerModel): LayerInfo {
  const hit = activeScheme(model)?.layers.find((l) => (l.includes ?? []).includes(base));
  return hit ? { code: hit.code, name: hit.name } : { code: base || '?', name: base || 'Bez vrstvy' };
}

/** Layer of the table in the active scheme. */
export function tableLayer(table: Table | undefined, model: LayerModel): LayerInfo {
  return schemeLayer((table && findTableType(model.standards, table.type)?.layer) ?? '', model);
}

/** All layers in display order: those of the active scheme, then layers of table types it does not cover. */
export function modelLayers(model: LayerModel): LayerInfo[] {
  const result: LayerInfo[] = (activeScheme(model)?.layers ?? []).map((l) => ({ code: l.code, name: l.name }));
  for (const t of model.standards.tableTypes) {
    const layer = schemeLayer(t.layer, model);
    if (!result.some((l) => l.code === layer.code)) result.push(layer);
  }
  return result;
}

/** Groups items by the layer of their table, in the display order of the layers. */
export function groupByLayer<T>(items: T[], tableOf: (item: T) => Table | undefined, model: LayerModel): { layer: LayerInfo; items: T[] }[] {
  const order = modelLayers(model).map((l) => l.code);
  const groups = new Map<string, { layer: LayerInfo; items: T[] }>();
  for (const item of items) {
    const layer = tableLayer(tableOf(item), model);
    const group = groups.get(layer.code) ?? { layer, items: [] };
    group.items.push(item);
    groups.set(layer.code, group);
  }
  const rank = (code: string) => (order.indexOf(code) === -1 ? order.length : order.indexOf(code));
  return [...groups.values()].sort((a, b) => rank(a.layer.code) - rank(b.layer.code));
}
