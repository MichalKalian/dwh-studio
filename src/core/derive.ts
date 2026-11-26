import { schemaOf } from './layers.ts';
import { SOURCE_ALIAS, createMapping } from './mappings.ts';
import { applyStandardColumns, columnRoles, createContext, createTable, findTableType } from './tables.ts';
import type { Column, Mapping, Model, Table } from './types.ts';

/** Creating the next table of the flow from an existing one: staging → core → mart, with its mapping. */

/** The table type a follow-up table of `source` most likely has: staging → domain, anything else → dimension. */
export function suggestedNextType(source: Table, model: Model): string | undefined {
  const types = model.standards.tableTypes;
  const isStage = !!findTableType(model.standards, source.type)?.mandatoryColumns.some((c) => c.role === 'load_ts');
  const wanted = isStage ? 'domain' : 'dimension';
  return (types.find((t) => t.id === wanted && t.id !== source.type) ?? types.find((t) => t.id !== source.type) ?? types[0])?.id;
}

export interface Derived {
  table: Table;
  mapping: Mapping;
}

/**
 * A new table of type `typeId` with the business columns of `source`, and a mapping that loads it
 * from `source`: Source SQL selecting those columns and an expression for each of them.
 * Column codes are generated from the names through the glossary, as for any new column.
 */
export function deriveTable(source: Table, typeId: string, name: string, model: Model): Derived {
  const ctx = createContext(model);
  let table = createTable(name.trim(), typeId, ctx, [...source.areas]);
  const taken = new Set(table.columns.map((c) => c.code));
  /** Target column code → source column code. */
  const from = new Map<string, string>();
  const columns: Column[] = [];
  for (const c of source.columns) {
    if (c.origin === 'standard') continue;
    const code = c.codeLocked ? ctx.glossary.generate(c.name, ctx.naming).code : c.code;
    if (!code || taken.has(code)) continue;
    taken.add(code);
    from.set(code, c.code);
    const copy: Column = { name: c.name, code, type: c.type, nullable: c.nullable, origin: 'user' };
    if (c.bk) copy.bk = true;
    if (c.descriptionEn) copy.descriptionEn = c.descriptionEn;
    if (c.descriptionCz) copy.descriptionCz = c.descriptionCz;
    columns.push(copy);
  }
  table = applyStandardColumns({ ...table, columns: [...table.columns, ...columns], descriptionEn: source.descriptionEn, descriptionCz: source.descriptionCz }, ctx);

  const next = { ...model, tables: [...model.tables, table] };
  // The source system travels with the row when both tables have such a column.
  const roleColumn = (t: Table, m: Model) => [...columnRoles(t, m)].find(([, role]) => role === 'source_system')?.[0];
  const sourceSystem = roleColumn(source, model);
  const targetSystem = roleColumn(table, next);
  if (sourceSystem && targetSystem) from.set(targetSystem, sourceSystem);

  const alias = 'S';
  const select = [...from].map(([target, src]) => `  ${alias}.${src}${src === target ? '' : ` AS ${target}`}`);
  const schema = schemaOf(source, model);
  const mapping: Mapping = {
    ...createMapping(table, next),
    sources: [{ table: source.code, alias }],
    columns: [...from.keys()].map((target) => ({ target, expression: `${SOURCE_ALIAS}.${target}` })),
    sourceSql: select.length ? `SELECT\n${select.join(',\n')}\nFROM ${schema ? `${schema}.` : ''}${source.code} ${alias}\n` : '',
  };
  return { table, mapping };
}
