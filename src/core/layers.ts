import { findTableType } from './tables.ts';
import type { LayerScheme, Model, Table } from './types.ts';

/**
 * Layers are the physical side of the model: a layer is a schema in the database. A layer scheme
 * says into which schemas the table types go: STG/REF/CORE/HIST/MART, L0/L1/L2 or
 * bronze/silver/gold. (Areas, in contrast, are purely logical groups of related tables.)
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

/** Database schema of the table: the code of its layer; undefined for a table of an unknown type. */
export function schemaOf(table: Table | undefined, model: LayerModel): string | undefined {
  const base = table && findTableType(model.standards, table.type)?.layer;
  return base ? schemeLayer(base, model).code : undefined;
}

/** Every schema any layer scheme of the model can put tables into (to clean a test database). */
export function allSchemas(model: LayerModel): string[] {
  const codes = (model.standards.layerSchemes ?? []).flatMap((s) => s.layers.map((l) => l.code));
  return [...new Set([...codes, ...model.standards.tableTypes.map((t) => t.layer).filter(Boolean)])];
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
