import { findTableType } from './tables.ts';
import type { LayerScheme, Model, Table } from './types.ts';
import { t } from './i18n.ts';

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

/** Layers of the table types (STG, REF, CORE…) in the order of the types; a scheme has to place each of them. */
export function baseLayers(standards: Model['standards']): string[] {
  return [...new Set(standards.tableTypes.map((t) => t.layer).filter(Boolean))];
}

/** Moves a table-type layer into the scheme layer at `index` (a type layer belongs to exactly one schema). */
export function assignBaseLayer(scheme: LayerScheme, base: string, index: number): LayerScheme {
  return {
    ...scheme,
    layers: scheme.layers.map((l, i) => {
      const rest = (l.includes ?? []).filter((b) => b !== base);
      return { ...l, includes: i === index ? [...rest, base] : rest };
    }),
  };
}

/** Id for a new scheme made from its name: lower-case ASCII, unique among `taken`. */
export function schemeIdFor(name: string, taken: string[]): string {
  const base =
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'scheme';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}_${n}`;
  return id;
}

/** What stops a scheme from being used (Czech, for the editor and the model checks); empty = the scheme is fine. */
export function schemeProblems(scheme: LayerScheme, standards: Model['standards']): string[] {
  const problems: string[] = [];
  if (!scheme.name.trim()) problems.push(t('Členění nemá název.'));
  if (scheme.layers.length === 0) problems.push(t('Členění nemá žádnou vrstvu.'));
  const seen = new Set<string>();
  for (const l of scheme.layers) {
    const code = l.code.trim();
    if (!code) problems.push(t('Vrstva nemá kód (název schématu).'));
    else if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(code)) problems.push(t('Kód vrstvy „{code}“ není platný název schématu (písmena, číslice a podtržítko, nezačíná číslicí).', { code }));
    if (code && seen.has(code.toUpperCase())) problems.push(t('Kód vrstvy {code} je použit vícekrát.', { code }));
    seen.add(code.toUpperCase());
  }
  const placed = scheme.layers.flatMap((l) => l.includes ?? []);
  const missing = baseLayers(standards).filter((b) => !placed.includes(b));
  if (missing.length) problems.push(t('Vrstvy typů tabulek bez schématu: {p0}.', { p0: missing.join(', ') }));
  const twice = [...new Set(placed.filter((b, i) => placed.indexOf(b) !== i))];
  if (twice.length) problems.push(t('Vrstvy typů tabulek ve více schématech: {p0}.', { p0: twice.join(', ') }));
  return [...new Set(problems)];
}
