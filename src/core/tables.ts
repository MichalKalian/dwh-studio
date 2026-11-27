import { GlossaryIndex } from './codegen.ts';
import type { Column, ColumnRole, ColumnTemplate, Model, NamingConvention, Standards, Table, TableType } from './types.ts';
import { t } from './i18n.ts';

/** Everything the table operations need: standards, glossary lookup and naming. */
export interface ModelContext {
  standards: Standards;
  glossary: GlossaryIndex;
  naming: NamingConvention;
}

export function createContext(model: Model): ModelContext {
  return {
    standards: model.standards,
    glossary: new GlossaryIndex(model.glossary),
    naming: model.manifest.naming,
  };
}

/**
 * Identity of a new table, column or mapping. Random, so that two people working in different
 * branches never invent the same one. It starts with a letter, so YAML never reads it as a number.
 */
export function newUid(prefix = 't'): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return prefix + [...bytes].map((b) => (b % 36).toString(36)).join('');
}

/**
 * Identity derived from a text (FNV-1a). Used for objects that have none yet, such as models saved
 * before format 9: everybody who opens such a model gets the same ids, in whichever branch.
 */
export function stableId(prefix: string, text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x811c9dc5) + a;
  }
  return prefix + ((a >>> 0).toString(36) + (b >>> 0).toString(36)).padStart(8, '0').slice(0, 10);
}

/** Id of a standard column: it belongs to the template, so it survives a rename of the table. */
const templateId = (t: ColumnTemplate) => stableId('s', t.code);

export function findTableType(standards: Standards, id: string): TableType | undefined {
  return standards.tableTypes.find((t) => t.id === id);
}

function requireTableType(standards: Standards, id: string): TableType {
  const type = findTableType(standards, id);
  if (!type) throw new Error(t('Neznámý typ tabulky: {id}', { id }));
  return type;
}

/** Glossary code of the table name without the type's prefix/suffix. */
export function baseCodeFor(name: string, ctx: ModelContext): string {
  return ctx.glossary.generate(name, ctx.naming).code;
}

export function tableCodeFor(name: string, type: TableType, ctx: ModelContext): string {
  return `${type.codePrefix ?? ''}${baseCodeFor(name, ctx)}${type.codeSuffix ?? ''}`;
}

/** Strips the type's prefix/suffix from a table code. */
export function baseCodeOf(table: Table, type: TableType | undefined): string {
  let code = table.code;
  if (type?.codePrefix && code.startsWith(type.codePrefix)) code = code.slice(type.codePrefix.length);
  if (type?.codeSuffix && code.endsWith(type.codeSuffix)) code = code.slice(0, -type.codeSuffix.length);
  return code;
}

interface TemplateVars {
  code: string;
  base_code: string;
  name: string;
  base_name: string;
  source_code: string;
  source_base_code: string;
  source_name: string;
}

function fill(text: string, vars: TemplateVars): string {
  return text.replace(/\{(\w+)\}/g, (m, key: string) => (key in vars ? vars[key as keyof TemplateVars] : m));
}

function templateVars(table: Table, type: TableType, standards: Standards, source?: Table): TemplateVars {
  const sourceType = source ? findTableType(standards, source.type) : undefined;
  return {
    code: table.code,
    base_code: baseCodeOf(table, type),
    name: table.name,
    base_name: source?.name ?? table.name,
    source_code: source?.code ?? table.code,
    source_base_code: source ? baseCodeOf(source, sourceType) : baseCodeOf(table, type),
    source_name: source?.name ?? table.name,
  };
}

function columnFromTemplate(t: ColumnTemplate, vars: TemplateVars): Column {
  const col: Column = {
    id: templateId(t),
    name: fill(t.name, vars),
    code: fill(t.code, vars),
    type: t.type,
    nullable: t.nullable ?? false,
    origin: 'standard',
  };
  if (t.pk) col.pk = true;
  if (t.descriptionEn) col.descriptionEn = t.descriptionEn;
  if (t.descriptionCz) col.descriptionCz = t.descriptionCz;
  return col;
}

/**
 * Rebuilds the standard (mandatory) columns of a table from its type's templates.
 * User columns and columns copied into a historized table are kept in between.
 */
export function applyStandardColumns(table: Table, ctx: ModelContext, source?: Table): Table {
  const type = requireTableType(ctx.standards, table.type);
  const vars = templateVars(table, type, ctx.standards, source);
  const start = type.mandatoryColumns.filter((t) => t.position === 'start').map((t) => columnFromTemplate(t, vars));
  const end = type.mandatoryColumns.filter((t) => t.position === 'end').map((t) => columnFromTemplate(t, vars));
  const standardCodes = new Set([...start, ...end].map((c) => c.code));
  const middle = table.columns.filter((c) => c.origin !== 'standard' && !standardCodes.has(c.code));
  return { ...table, columns: [...start, ...middle, ...end] };
}

/**
 * Roles of the table's standard columns (column code → role), resolved from the templates
 * of its type. Roles live only in the standards, so changing them needs no table edits.
 */
export function columnRoles(table: Table, model: Model): Map<string, ColumnRole> {
  const roles = new Map<string, ColumnRole>();
  const type = findTableType(model.standards, table.type);
  if (!type) return roles;
  const source = table.historizes ? model.tables.find((t) => t.code === table.historizes) : undefined;
  const vars = templateVars(table, type, model.standards, source);
  const standard = new Set(table.columns.filter((c) => c.origin === 'standard').map((c) => c.code));
  for (const t of type.mandatoryColumns) {
    const code = fill(t.code, vars);
    if (t.role && standard.has(code)) roles.set(code, t.role);
  }
  return roles;
}

/**
 * Gives an id to every table and column that has none, and a new one to duplicates (a table file
 * copied by hand, for instance). Standard columns take the id of their template, columns copied
 * into a historized table the id of the source column, the rest is derived from the code.
 * Returns the same array when nothing was missing, so it is cheap to call after every change.
 */
export function ensureIds(tables: Table[], standards: Standards): Table[] {
  const tableIds = new Set<string>();
  const done = new Map<Table, Table>();
  const unique = (used: Set<string>, prefix: string, text: string): string => {
    let id = stableId(prefix, text);
    for (let n = 2; used.has(id); n++) id = stableId(prefix, `${text}#${n}`);
    return id;
  };
  const fix = (table: Table): Table => {
    let uid = table.uid;
    if (!uid || tableIds.has(uid)) uid = unique(tableIds, 't', table.code);
    tableIds.add(uid);
    const used = new Set<string>();
    const complete = table.columns.every((c) => c.id && !used.has(c.id) && used.add(c.id));
    if (complete) return uid === table.uid ? table : { ...table, uid };

    const type = findTableType(standards, table.type);
    const sourceBefore = table.historizes ? tables.find((t) => t.code === table.historizes) : undefined;
    const source = sourceBefore && (done.get(sourceBefore) ?? sourceBefore);
    const templates = new Map<string, string>();
    if (type) {
      const vars = templateVars(table, type, standards, source);
      for (const t of type.mandatoryColumns) templates.set(fill(t.code, vars), templateId(t));
    }
    used.clear();
    for (const c of table.columns) if (c.id) used.add(c.id);
    const seen = new Set<string>();
    const columns = table.columns.map((c) => {
      if (c.id && !seen.has(c.id)) {
        seen.add(c.id);
        return c;
      }
      const wanted = (c.origin === 'standard' && templates.get(c.code)) || (c.origin === 'historized' && source?.columns.find((s) => s.code === c.code)?.id) || undefined;
      const id = wanted && !used.has(wanted) && !seen.has(wanted) ? wanted : unique(new Set([...used, ...seen]), 'c', c.code);
      seen.add(id);
      return { ...c, id };
    });
    return { ...table, uid, columns };
  };
  // Sources first: a historized table takes the ids of the columns it copies.
  for (const t of tables) if (!t.historizes) done.set(t, fix(t));
  for (const t of tables) if (t.historizes) done.set(t, fix(t));
  const result = tables.map((t) => done.get(t)!);
  return result.every((t, i) => t === tables[i]) ? tables : result;
}

/** Roles of the default standards by template code, for models saved before roles existed (format < 3). */
const LEGACY_ROLES: Record<string, ColumnRole> = {
  LOAD_TS: 'load_ts',
  INS_TS: 'insert_ts',
  UPD_TS: 'update_ts',
  BATCH_ID: 'batch_id',
  DEL_FLG: 'deleted_flag',
  VALID_FROM_TS: 'valid_from',
  VALID_FROM_DT: 'valid_from',
  VALID_TO_TS: 'valid_to',
  VALID_TO_DT: 'valid_to',
  CURR_FLG: 'current_flag',
  REC_HASH: 'record_hash',
  SRC_SYS_CD: 'source_system',
  '{base_code}_KEY': 'surrogate_key',
  '{base_code}_CD': 'business_key',
};

/** English texts for the Czech descriptions of the default standard columns (models saved before format 5 had one description). */
export const LEGACY_DESCRIPTION_EN: Record<string, string> = {
  "Konec platnosti verze (9999-12-31 pro aktuální).": "End of validity of the version (9999-12-31 for the current one).",
  "Business kód hodnoty.": "Business code of the value.",
  "Hash sledovaných atributů pro detekci změn.": "Hash of the tracked attributes for change detection.",
  "Identifikátor dávky poslední změny.": "Id of the batch that last changed the record.",
  "Identifikátor dávky, která verzi vložila.": "Id of the batch that inserted the version.",
  "Identifikátor dávky, která záznam načetla.": "Id of the batch that loaded the record.",
  "Identifikátor dávky.": "Batch id.",
  "Klíč historizované entity.": "Key of the historized entity.",
  "Konec platnosti verze.": "End of validity of the version.",
  "Kód zdrojového systému.": "Source system code.",
  "Název hodnoty.": "Name of the value.",
  "Platnost hodnoty do.": "Value valid to.",
  "Platnost hodnoty od.": "Value valid from.",
  "Příznak aktuální verze.": "Current version flag.",
  "Příznak smazání ve zdroji (soft delete).": "Deleted in the source (soft delete).",
  "Surrogate klíč dimenze.": "Surrogate key of the dimension.",
  "Surrogate klíč.": "Surrogate key.",
  "Začátek platnosti verze záznamu.": "Start of validity of the record version.",
  "Začátek platnosti verze.": "Start of validity of the version.",
  "Čas načtení záznamu do DWH.": "Time the record was loaded into the DWH.",
  "Čas poslední změny záznamu.": "Time of the last change of the record.",
  "Čas vložení verze.": "Time the version was inserted.",
  "Čas vložení záznamu.": "Time the record was inserted.",
};

/**
 * Splits the single `description` of older models into Czech (the text itself) and English
 * (known for the default standard columns). Works for tables, columns and column templates.
 */
export function splitLegacyDescription<T extends object>(item: T): T {
  if (!('description' in item)) return item;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(item)) {
    if (k !== 'description') out[k] = v;
    else if (typeof v === 'string' && v) {
      // The old defaults ended with a period; descriptions no longer do.
      const en = LEGACY_DESCRIPTION_EN[v] ?? LEGACY_DESCRIPTION_EN[`${v}.`];
      if (en) out.descriptionEn = v.endsWith('.') ? en : en.replace(/\.$/, '');
      out.descriptionCz = v;
    }
  }
  return out as T;
}

export function addLegacyRoles(standards: Standards): Standards {
  return {
    ...standards,
    tableTypes: standards.tableTypes.map((t) => ({
      ...t,
      mandatoryColumns: (t.mandatoryColumns ?? []).map((c) => {
        const role = LEGACY_ROLES[c.code];
        if (c.role || !role || (role === 'surrogate_key' && !c.pk)) return c;
        // Same key order as in the default file: role goes right before position.
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(c)) {
          if (k === 'position') out.role = role;
          out[k] = v;
        }
        return out as unknown as ColumnTemplate;
      }),
    })),
  };
}

/** Recomputes codes of user columns whose code is not locked. */
export function regenerateColumnCodes(table: Table, ctx: ModelContext): Table {
  return {
    ...table,
    columns: table.columns.map((c) =>
      c.origin === 'standard' || c.origin === 'historized' || c.codeLocked
        ? c
        : { ...c, code: ctx.glossary.generate(c.name, ctx.naming).code },
    ),
  };
}

export function createTable(name: string, typeId: string, ctx: ModelContext, areas: string[] = []): Table {
  const type = requireTableType(ctx.standards, typeId);
  const table: Table = {
    uid: newUid(),
    name,
    code: tableCodeFor(name, type, ctx),
    type: typeId,
    areas,
    columns: [],
    relations: [],
  };
  return applyStandardColumns(table, ctx);
}

/** Applies a change of name and/or type, regenerating codes and standard columns. */
export function updateTableHeader(
  table: Table,
  changes: { name?: string; type?: string; code?: string },
  ctx: ModelContext,
  /** For a historized table: the table it historizes (needed by its column templates). */
  source?: Table,
): Table {
  const next: Table = { ...table, ...('name' in changes ? { name: changes.name! } : {}) };
  if (changes.type) next.type = changes.type;
  const type = requireTableType(ctx.standards, next.type);
  if (changes.code !== undefined) {
    next.code = changes.code;
    next.codeLocked = true;
  } else if (!next.codeLocked) {
    next.code = tableCodeFor(next.name, type, ctx);
  }
  return applyStandardColumns(next, ctx, source);
}

export function newUserColumn(name: string, ctx: ModelContext): Column {
  return {
    id: newUid('c'),
    name,
    code: ctx.glossary.generate(name, ctx.naming).code,
    type: 'string(100)',
    nullable: true,
    origin: 'user',
  };
}

/** Name of the historized companion table, e.g. "Customer" → "Customer History". */
export function historizedName(source: Table, sourceType: TableType): string {
  return `${source.name} ${sourceType.historizedNameSuffix ?? 'History'}`;
}

function copiedColumns(source: Table): Column[] {
  return source.columns
    .filter((c) => c.origin !== 'standard')
    .map((c) => {
      const copy: Column = { ...c, origin: 'historized', codeLocked: true };
      delete copy.pk;
      return copy;
    });
}

/**
 * Creates (or refreshes) the historized table of a domain table.
 * Returns the updated source table and the historized table.
 */
export function generateHistorized(
  source: Table,
  ctx: ModelContext,
  existing?: Table,
): { source: Table; historized: Table } {
  const sourceType = requireTableType(ctx.standards, source.type);
  if (!sourceType.historizedType) {
    throw new Error(`Typ tabulky ${sourceType.name} nepodporuje historizaci.`);
  }
  const histType = requireTableType(ctx.standards, sourceType.historizedType);
  const name = historizedName(source, sourceType);
  const code = `${histType.codePrefix ?? ''}${baseCodeOf(source, sourceType)}${histType.codeSuffix ?? ''}`;

  const base: Table = existing
    ? { ...existing }
    : { uid: newUid(), name, code, type: histType.id, areas: [...source.areas], columns: [], relations: [] };
  if (!existing?.codeLocked) {
    base.code = code;
    base.name = name;
  }
  base.historizes = source.code;

  // Keep columns the user added directly to the historized table; replace the copied ones.
  const ownColumns = base.columns.filter((c) => c.origin === 'user');
  base.columns = [...copiedColumns(source), ...ownColumns];

  const historized = applyStandardColumns(base, ctx, source);
  // The history table refers to its source by its own key column, whatever the two types call their keys.
  const sourceKey = source.columns.find((c) => c.pk && c.origin === 'standard');
  const ownKey = historized.columns.find((c) => c.pk && c.origin === 'standard');
  const relations = base.relations.filter((r) => r.to !== source.code);
  if (sourceKey && ownKey) {
    relations.unshift({
      name: `${base.code}_${source.code}_FK`,
      to: source.code,
      columns: [{ from: ownKey.code, to: sourceKey.code }],
      cardinality: 'N:1',
    });
  }
  historized.relations = relations;
  return { source: { ...source, historizedTable: historized.code }, historized };
}

/**
 * After a parent table's key columns were renamed (e.g. CUST_KEY → CLNT_KEY because the table was
 * renamed), updates relations pointing to it and the matching foreign key columns in child tables.
 */
export function renameKeyReferences(tables: Table[], parentCode: string, renames: Map<string, { code: string; name: string }>): Table[] {
  if (renames.size === 0) return tables;
  return tables.map((t) => {
    if (t.code === parentCode || !t.relations.some((r) => r.to === parentCode)) return t;
    const childRenames = new Map<string, { code: string; name: string }>();
    const relations = t.relations.map((r) => {
      if (r.to !== parentCode) return r;
      return {
        ...r,
        columns: r.columns.map((rc) => {
          const to = renames.get(rc.to);
          if (!to) return rc;
          if (rc.from === rc.to) childRenames.set(rc.from, to);
          return { from: rc.from === rc.to ? to.code : rc.from, to: to.code };
        }),
      };
    });
    const columns = t.columns.map((c) => {
      const to = childRenames.get(c.code);
      return to && c.origin !== 'standard' ? { ...c, code: to.code, name: to.name } : c;
    });
    return { ...t, relations, columns };
  });
}

/** Renames all references to a table code across the model (relations, historization links). */
export function renameTableReferences(tables: Table[], oldCode: string, newCode: string): Table[] {
  if (oldCode === newCode) return tables;
  return tables.map((t) => {
    let changed = false;
    const relations = t.relations.map((r) => {
      if (r.to !== oldCode) return r;
      changed = true;
      return { ...r, to: newCode };
    });
    const next: Table = { ...t, relations };
    if (t.historizes === oldCode) {
      next.historizes = newCode;
      changed = true;
    }
    if (t.historizedTable === oldCode) {
      next.historizedTable = newCode;
      changed = true;
    }
    return changed ? next : t;
  });
}

/**
 * Moves the columns at `indices` (kept in their order) so that they start before the column that
 * is now at index `before` (the length of the list = to the end).
 */
export function moveColumns<T>(columns: T[], indices: number[], before: number): T[] {
  const picked = new Set(indices.filter((i) => i >= 0 && i < columns.length));
  if (picked.size === 0) return columns;
  const moved = columns.filter((_, i) => picked.has(i));
  const head = columns.slice(0, before).filter((_, i) => !picked.has(i));
  const tail = columns.slice(before).filter((_, i) => !picked.has(i + before));
  const result = [...head, ...moved, ...tail];
  return result.every((c, i) => c === columns[i]) ? columns : result;
}

/**
 * A copy of a table under a new name: its own columns and relations, no historization link and
 * no mapping. The code is generated from the new name, so the copy never collides with the original
 * unless the name is the same.
 */
export function duplicateTable(table: Table, name: string, ctx: ModelContext): Table {
  const { historizedTable: _h, historizes: _s, codeLocked: _l, ...rest } = table;
  const copy: Table = { ...rest, uid: newUid(), name, columns: table.columns.map((c) => ({ ...c })), relations: table.relations.map((r) => ({ ...r, columns: r.columns.map((c) => ({ ...c })) })) };
  const type = requireTableType(ctx.standards, copy.type);
  const renamed = applyStandardColumns({ ...copy, code: tableCodeFor(name, type, ctx) }, ctx);
  // Relations are named after the table; a self-made name is kept.
  return { ...renamed, relations: renamed.relations.map((r) => (r.name === `${table.code}_${r.to}_FK` ? { ...r, name: `${renamed.code}_${r.to}_FK` } : r)) };
}

/** A description is a label, not a sentence: it does not end with a period ("…" and "etc." aside). */
export function endsWithPeriod(text: string | undefined): boolean {
  return !!text && /[^.]\.\s*$/.test(text) && !/\b(etc|apod|atd|aj)\.\s*$/i.test(text);
}

const noPeriod = (text: string | undefined) => (endsWithPeriod(text) ? text!.replace(/\.\s*$/, '') : text);

function trimDescriptions<T extends { descriptionEn?: string; descriptionCz?: string }>(item: T): T {
  if (!endsWithPeriod(item.descriptionEn) && !endsWithPeriod(item.descriptionCz)) return item;
  return { ...item, ...(item.descriptionEn ? { descriptionEn: noPeriod(item.descriptionEn) } : {}), ...(item.descriptionCz ? { descriptionCz: noPeriod(item.descriptionCz) } : {}) };
}

/** Removes the period at the end of the EN/CZ descriptions of tables, columns and column templates; untouched objects keep their identity. */
export function stripDescriptionPeriods<M extends Pick<Model, 'tables' | 'standards'>>(model: M): M {
  const each = <T,>(items: T[], change: (item: T) => T): T[] => {
    const next = items.map(change);
    return next.some((x, i) => x !== items[i]) ? next : items;
  };
  const tables = each(model.tables, (t) => {
    const columns = each(t.columns, trimDescriptions);
    const table = trimDescriptions(t);
    return columns === t.columns ? table : { ...table, columns };
  });
  const tableTypes = each(model.standards.tableTypes, (type) => {
    const mandatoryColumns = each(type.mandatoryColumns, trimDescriptions);
    return mandatoryColumns === type.mandatoryColumns ? type : { ...type, mandatoryColumns };
  });
  if (tables === model.tables && tableTypes === model.standards.tableTypes) return model;
  return { ...model, tables, standards: { ...model.standards, tableTypes } };
}
