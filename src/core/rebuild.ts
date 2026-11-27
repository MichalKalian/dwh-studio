import { schemeIdFor } from './layers.ts';
import { followSchemaChanges, followTableChanges, renameMappings } from './mappings.ts';
import { physicalType } from './sqlgen.ts';
import {
  applyStandardColumns,
  baseCodeOf,
  createContext,
  findTableType,
  generateHistorized,
  regenerateColumnCodes,
  renameKeyReferences,
  renameTableReferences,
  tableCodeFor,
} from './tables.ts';
import { followTestData } from './testdata.ts';
import type { ColumnTemplate, Mapping, Model, Table, TableType } from './types.ts';
import { t } from './i18n.ts';

/**
 * Rebuilding the model after its standards or glossary changed: codes, standard columns and
 * everything that refers to them (relations, historized tables, diagrams, mappings, test data).
 */

const sortTables = (tables: Table[]) => [...tables].sort((a, b) => a.code.localeCompare(b.code));
const sortMappings = (mappings: Mapping[]) => [...mappings].sort((a, b) => a.id.localeCompare(b.id));

/**
 * Brings the tables of `next` in line with its standards and glossary; `previous` is the model
 * before the change (references are followed from its codes to the new ones).
 *
 * `scope` says which codes are recomputed: `all` regenerates every unlocked table and column code
 * from the glossary; a set of table type ids only re-applies the prefix and suffix of those types
 * (the glossary is not consulted, so unrelated codes never change as a side effect).
 * Standard columns are rebuilt from the type templates in both cases.
 */
export function regenerateModel(next: Model, previous: Model, scope: 'all' | Set<string>): Model {
  const ctx = createContext(next);
  const renames: [string, string][] = [];
  let tables = next.tables.map((t) => {
    const type = findTableType(next.standards, t.type);
    if (!type) return t;
    let out = t;
    if (!t.codeLocked && !t.historizes) {
      let code = t.code;
      if (scope === 'all') code = tableCodeFor(t.name, type, ctx);
      else if (scope.has(t.type)) code = `${type.codePrefix ?? ''}${baseCodeOf(t, findTableType(previous.standards, t.type))}${type.codeSuffix ?? ''}`;
      if (code !== t.code) {
        renames.push([t.code, code]);
        out = { ...t, code };
      }
    }
    return scope === 'all' ? regenerateColumnCodes(out, ctx) : out;
  });
  for (const [from, to] of renames) tables = renameTableReferences(tables, from, to);

  // Standard columns depend on table codes; rebuild them, then historized tables from their sources.
  tables = tables.map((t) => (t.historizes || !findTableType(next.standards, t.type) ? t : applyStandardColumns(t, ctx)));
  for (const source of tables.filter((x) => x.historizedTable)) {
    const src = tables.find((x) => x.uid === source.uid)!;
    const hist = tables.find((x) => x.code === src.historizedTable);
    if (!hist || !findTableType(next.standards, src.type)?.historizedType) continue;
    const { source: updated, historized } = generateHistorized(src, ctx, hist);
    tables = renameTableReferences(
      tables.map((x) => (x.uid === hist.uid ? historized : x.uid === src.uid ? updated : x)),
      hist.code,
      historized.code,
    );
  }

  // Standard key columns may have new codes (CUST_KEY → CLNT_KEY): foreign keys of child tables follow.
  for (const before of previous.tables) {
    const after = tables.find((t) => t.uid === before.uid);
    if (!after) continue;
    const oldKeys = before.columns.filter((c) => c.pk && c.origin === 'standard');
    const newKeys = after.columns.filter((c) => c.pk && c.origin === 'standard');
    const keyRenames = new Map<string, { code: string; name: string }>();
    oldKeys.forEach((c, i) => {
      const n = newKeys[i];
      if (n && n.code !== c.code) keyRenames.set(c.code, { code: n.code, name: n.name });
    });
    tables = renameKeyReferences(tables, after.code, keyRenames);
  }

  // Diagram positions move to the new codes in one pass (old code → new code by uid).
  const codeMap = new Map<string, string>();
  for (const before of previous.tables) {
    const after = tables.find((t) => t.uid === before.uid);
    if (after) codeMap.set(before.code, after.code);
  }
  const diagrams = next.diagrams.map((d) => ({ ...d, nodes: d.nodes.map((n) => ({ ...n, table: codeMap.get(n.table) ?? n.table })) }));

  const result = { ...next, tables: sortTables(tables), diagrams };
  const followed = followSchemaChanges(followTableChanges(next.mappings, previous.tables, tables), previous, result);
  return { ...result, mappings: sortMappings(renameMappings(followed, result)), testData: followTestData(next.testData, previous.tables, tables), expected: followTestData(next.expected, previous.tables, tables) };
}

/** Number of tables of each type, to show what a change of the type touches. */
export function tablesOfType(model: Model, typeId: string): Table[] {
  return model.tables.filter((t) => t.type === typeId);
}

/** Why a table type cannot be deleted (Czech); undefined when it can. */
export function typeDeletionBlock(model: Model, typeId: string): string | undefined {
  const used = tablesOfType(model, typeId);
  if (used.length) return t('Typ používá {n} tabulek ({p1}{p2}).', { n: used.length, p1: used.slice(0, 5).map((t) => t.code).join(', '), p2: used.length > 5 ? '…' : '' });
  const referrer = model.standards.tableTypes.find((t) => t.historizedType === typeId);
  if (referrer) return t('Typ „{name}“ ho používá pro historizaci.', { name: referrer.name });
  if (model.standards.tableTypes.length <= 1) return t('Poslední typ tabulky nelze smazat.');
  return undefined;
}

/** Id for a new table type made from its name, unique among the model's types. */
export function typeIdFor(name: string, model: Model): string {
  return schemeIdFor(name, model.standards.tableTypes.map((t) => t.id)).replace(/^scheme/, 'type');
}

/** A new table type to start editing from: optionally a copy of an existing one. */
export function newTableType(model: Model, copyOf?: TableType): TableType {
  const name = copyOf ? `${copyOf.name} (kopie)` : t('Nový typ');
  const base: TableType = copyOf
    ? { ...copyOf, mandatoryColumns: copyOf.mandatoryColumns.map((c) => ({ ...c })) }
    : { id: '', name, layer: model.standards.tableTypes[0]?.layer ?? 'CORE', color: '#64748b', mandatoryColumns: [] };
  return { ...base, id: typeIdFor(name, model), name };
}

const PLACEHOLDERS = ['code', 'base_code', 'name', 'base_name', 'source_code', 'source_base_code', 'source_name'];

function templateProblems(c: ColumnTemplate, n: number): string[] {
  const where = `Sloupec ${n} (${c.code || c.name || t('bez názvu')})`;
  const problems: string[] = [];
  if (!c.name.trim()) problems.push(t('{where}: chybí název.', { where }));
  if (!c.code.trim()) problems.push(t('{where}: chybí kód.', { where }));
  else if (!/^[A-Za-z0-9_{}]+$/.test(c.code)) problems.push(t('{where}: kód smí obsahovat jen písmena, číslice, podtržítko a zástupné symboly.', { where }));
  for (const text of [c.name, c.code]) {
    for (const m of text.matchAll(/\{(\w*)\}?/g)) {
      if (!PLACEHOLDERS.includes(m[1]) || !m[0].endsWith('}')) problems.push(t('{where}: neznámý zástupný symbol {p1}.', { where, p1: m[0] }));
    }
  }
  if (!physicalType('duckdb', c.type)) problems.push(t('{where}: neznámý datový typ „{type}“.', { where, type: c.type }));
  if (c.pk && c.nullable) problems.push(t('{where}: primární klíč nemůže povolit NULL.', { where }));
  return problems;
}

/** What stops a table type from being saved (Czech); empty = the type is fine. */
export function typeProblems(type: TableType, model: Model): string[] {
  const problems: string[] = [];
  if (!type.name.trim()) problems.push(t('Typ nemá název.'));
  if (!type.id) problems.push(t('Typ nemá ID.'));
  if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(type.layer.trim())) problems.push(t('Vrstva musí být platný identifikátor (písmena, číslice a podtržítko, nezačíná číslicí).'));
  for (const [label, value] of [['Prefix', type.codePrefix], ['Sufix', type.codeSuffix]] as const) {
    if (value && !/^[A-Za-z0-9_]+$/.test(value)) problems.push(t('{label} kódu smí obsahovat jen písmena, číslice a podtržítko.', { label }));
  }
  if (type.historizedType) {
    if (type.historizedType === type.id) problems.push(t('Typ nemůže historizovat sám sebe.'));
    else if (!findTableType(model.standards, type.historizedType)) problems.push(t('Historizovaný typ „{historizedType}“ neexistuje.', { historizedType: type.historizedType }));
  }
  type.mandatoryColumns.forEach((c, i) => problems.push(...templateProblems(c, i + 1)));
  const codes = type.mandatoryColumns.map((c) => c.code.trim().toUpperCase()).filter(Boolean);
  for (const code of new Set(codes.filter((c, i) => codes.indexOf(c) !== i))) problems.push(t('Kód sloupce {code} je v typu vícekrát.', { code }));
  const roles = type.mandatoryColumns.map((c) => c.role).filter(Boolean);
  for (const role of new Set(roles.filter((r, i) => roles.indexOf(r) !== i))) problems.push(t('Role „{role}“ je u více sloupců; každá smí být v typu jen jednou.', { role: role ?? '' }));
  if (roles.includes('surrogate_key') && !type.mandatoryColumns.some((c) => c.role === 'surrogate_key' && c.pk)) {
    problems.push(t('Sloupec s rolí surrogate klíč musí být primární klíč.'));
  }
  return [...new Set(problems)];
}

/** Removes empty optional fields so that the YAML stays as tidy as the default file. */
export function cleanTableType(type: TableType): TableType {
  const tidy = <T extends object>(item: T): T => Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined && v !== '' && v !== false)) as T;
  const columns = type.mandatoryColumns.map((c) => ({
    ...tidy({ ...c, name: c.name.trim(), code: c.code.trim(), type: c.type.trim(), descriptionEn: c.descriptionEn?.trim(), descriptionCz: c.descriptionCz?.trim() }),
    nullable: !!c.nullable,
  }));
  const { mandatoryColumns: _columns, ...head } = type;
  return {
    ...tidy({ ...head, name: type.name.trim(), layer: type.layer.trim(), description: type.description?.trim(), historizedNameSuffix: type.historizedType ? type.historizedNameSuffix?.trim() : undefined }),
    mandatoryColumns: columns,
  } as TableType;
}

/** Adds a table type or replaces the one with the same id, and rebuilds the tables that use it. */
export function saveTableType(model: Model, type: TableType): Model {
  const exists = model.standards.tableTypes.some((t) => t.id === type.id);
  const tableTypes = exists ? model.standards.tableTypes.map((t) => (t.id === type.id ? type : t)) : [...model.standards.tableTypes, type];
  // A historized type gets its key from the types that point to it, so those are rebuilt too.
  const scope = new Set([type.id, ...tableTypes.filter((t) => t.historizedType === type.id).map((t) => t.id)]);
  return regenerateModel({ ...model, standards: { ...model.standards, tableTypes } }, model, scope);
}

export function deleteTableType(model: Model, typeId: string): Model {
  if (typeDeletionBlock(model, typeId)) return model;
  return { ...model, standards: { ...model.standards, tableTypes: model.standards.tableTypes.filter((t) => t.id !== typeId) } };
}
