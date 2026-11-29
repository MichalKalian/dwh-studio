import { t } from './i18n.ts';
import { dataFlow, lineageChain, lineageEdges, tableColumnLineage } from './lineage.ts';
import { pendingSqlChanges } from './sqlrewrite.ts';
import type { Model, Table } from './types.ts';

/**
 * What depends on a table or on one of its columns: relations, mappings, tables further down the
 * flow of data, test data. Shown before a delete, and in the table editor before a rename, so
 * that the change is not made blind.
 */

export interface ImpactItem {
  kind: 'relation' | 'history' | 'target' | 'source' | 'expression' | 'derived' | 'flow' | 'key' | 'data';
  /** Table or mapping the item is about, to open it from the list. */
  table?: string;
  mapping?: string;
  text: string;
}

const csvRows = (csv: string) => Math.max(0, csv.split('\n').filter((l) => l.trim()).length - 1);

/** Everything in the model that depends on the table. */
export function tableImpact(model: Model, table: Table): ImpactItem[] {
  const items: ImpactItem[] = [];
  const code = table.code;
  for (const other of model.tables) {
    if (other.uid === table.uid) continue;
    for (const r of other.relations) {
      if (r.to === code) items.push({ kind: 'relation', table: other.code, text: t('Vazba z tabulky {table} ({columns})', { table: other.code, columns: r.columns.map((c) => `${c.from} → ${c.to}`).join(', ') }) });
    }
  }
  if (table.historizedTable) items.push({ kind: 'history', table: table.historizedTable, text: t('Historizovaná tabulka {table} se z ní synchronizuje', { table: table.historizedTable }) });
  const edges = lineageEdges(model);
  for (const m of model.mappings) {
    if (m.target === code) items.push({ kind: 'target', mapping: m.id, text: t('Mapping {id} tuto tabulku plní', { id: m.id }) });
  }
  const readers = new Set<string>();
  for (const e of edges) {
    if (e.from === code && !readers.has(e.mapping.id)) {
      readers.add(e.mapping.id);
      items.push({ kind: 'source', mapping: e.mapping.id, table: e.to, text: t('Mapping {id} z ní čte a plní tabulku {target}', { id: e.mapping.id, target: e.to }) });
    }
  }
  const direct = new Set(edges.filter((e) => e.from === code).map((e) => e.to));
  const further = [...lineageChain(code, edges).downstream].filter((c) => !direct.has(c)).sort();
  if (further.length) items.push({ kind: 'flow', text: t('Dál po toku dat ovlivní: {tables}', { tables: further.join(', ') }) });
  const data = model.testData.find((d) => d.table === code);
  if (data?.csv.trim()) items.push({ kind: 'data', text: t('Testovací data ({n} řádků)', { n: csvRows(data.csv) }) });
  const expected = model.expected.find((d) => d.table === code);
  if (expected?.csv.trim()) items.push({ kind: 'data', text: t('Očekávaný výsledek testu ({n} řádků)', { n: csvRows(expected.csv) }) });
  return items;
}

/** Everything in the model that depends on one column of the table. */
export function columnImpact(model: Model, table: Table, column: string): ImpactItem[] {
  const items: ImpactItem[] = [];
  const own = table.columns.find((c) => c.code === column);
  if (own?.pk) items.push({ kind: 'key', text: t('Je primární klíč tabulky') });
  if (own?.bk) items.push({ kind: 'key', text: t('Je business klíč: merge a SCD2 podle něj párují řádky') });
  for (const r of table.relations) {
    for (const rc of r.columns) if (rc.from === column) items.push({ kind: 'relation', table: r.to, text: t('Vazba na tabulku {table} ({from} → {to})', { table: r.to, from: rc.from, to: rc.to }) });
  }
  for (const other of model.tables) {
    if (other.uid === table.uid) continue;
    for (const r of other.relations) {
      if (r.to !== table.code) continue;
      for (const rc of r.columns) if (rc.to === column) items.push({ kind: 'relation', table: other.code, text: t('Vazba z {table}.{from}', { table: other.code, from: rc.from }) });
    }
  }
  for (const m of model.mappings) {
    if (m.target === table.code && m.columns.some((c) => c.target === column && c.expression.trim())) {
      items.push({ kind: 'expression', mapping: m.id, text: t('Mapping {id} má pro sloupec výraz', { id: m.id }) });
    }
  }
  // Columns computed from it, as far as the expressions and the Source SQL tell.
  const flow = tableColumnLineage(table, model).find((f) => f.column === column);
  const traced = new Set<string>();
  for (const to of flow?.to ?? []) {
    traced.add(to.mapping);
    items.push({ kind: 'derived', table: to.table, mapping: to.mapping, text: t('Počítá se z něj {table}.{column} (mapping {id})', { table: to.table, column: to.column, id: to.mapping }) });
  }
  // The column in a JOIN or WHERE of a Source SQL: no output is computed from it, but the query reads it.
  for (const change of pendingSqlChanges(model, [{ kind: 'column', table: table.code, from: column, to: `${column}__` }])) {
    if (!traced.has(change.mapping.id) && change.mapping.target !== table.code) {
      items.push({ kind: 'source', mapping: change.mapping.id, text: t('Source SQL mappingu {id} sloupec čte', { id: change.mapping.id }) });
    }
  }
  const direct = new Set((flow?.to ?? []).map((x) => `${x.table}.${x.column}`));
  const further = dataFlow(model, table.code, column)
    .nodes.filter((n) => n.level > 0 && !direct.has(n.key))
    .map((n) => n.key)
    .sort();
  if (further.length) items.push({ kind: 'flow', text: t('Dál po toku dat ovlivní: {tables}', { tables: further.join(', ') }) });
  const copy = table.historizedTable ? model.tables.find((x) => x.code === table.historizedTable) : undefined;
  if (copy?.columns.some((c) => c.code === column && c.origin === 'historized')) {
    items.push({ kind: 'history', table: copy.code, text: t('Sloupec je i v historizované tabulce {table}; změna se do ní propíše', { table: copy.code }) });
  }
  const header = (csv: string | undefined) => (csv ?? '').split('\n')[0].split(/[;,]/).map((c) => c.trim().replace(/^"|"$/g, ''));
  if (header(model.testData.find((d) => d.table === table.code)?.csv).includes(column)) items.push({ kind: 'data', text: t('Testovací data tabulky mají tento sloupec') });
  if (header(model.expected.find((d) => d.table === table.code)?.csv).includes(column)) items.push({ kind: 'data', text: t('Očekávaný výsledek testu má tento sloupec') });
  return items;
}

/** Items that break or lose something when the table or column is deleted (a key or a place in the flow alone is no reason to ask). */
export const blocking = (items: ImpactItem[]): ImpactItem[] => items.filter((i) => i.kind !== 'key');

/** The items as lines of a message, the first `limit` of them. */
export function impactLines(items: ImpactItem[], limit = 10): string {
  const lines = items.slice(0, limit).map((i) => `• ${i.text}`);
  if (items.length > limit) lines.push(t('…a dalších {n}', { n: items.length - limit }));
  return lines.join('\n');
}
