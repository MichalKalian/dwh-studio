import { parse, stringify } from 'yaml';
import { addLegacyRoles, ensureIds, splitLegacyDescription } from './tables.ts';
import { calmColor } from './palette.ts';
import { MODEL_FORMAT_VERSION } from './types.ts';
import { DEFAULT_LAYER_SCHEME, DEFAULT_LAYER_SCHEMES } from './layers.ts';
import { DEFAULT_MAPPING_TEMPLATE, normalizeMapping, renameMappings } from './mappings.ts';
import type { Area, Diagram, Glossary, Mapping, Model, ModelManifest, Standards, Table, TestData } from './types.ts';
import { t } from './i18n.ts';

/**
 * Model ⇄ YAML files. The model is stored as one file per object so that
 * git diffs and merges stay small and readable:
 *
 *   dwh-model.yaml                 manifest (name, format version, SQL dialect, naming)
 *   standards/table-types.yaml     table types and their mandatory columns
 *   glossary/glossary.yaml         English term → abbreviation
 *   areas/<id>.yaml                one file per area
 *   tables/<CODE>.yaml             one file per table (columns + relations)
 *   diagrams/<id>.yaml             positions of tables in a diagram (`all` or an area id)
 *   testdata/<CODE>.csv            test rows of a table (plain CSV, header = column codes)
 *   testdata/<CODE>.expected.csv   rows the table is expected to hold after the test run
 *   mappings/<id>.yaml             how a target table is loaded (pattern, sources, Source SQL, column expressions)
 */

export const MANIFEST_FILE = 'dwh-model.yaml';
export const TABLE_TYPES_FILE = 'standards/table-types.yaml';
export const GLOSSARY_FILE = 'glossary/glossary.yaml';
export const AREAS_DIR = 'areas';
export const TABLES_DIR = 'tables';
export const DIAGRAMS_DIR = 'diagrams';
export const MAPPINGS_DIR = 'mappings';
export const TESTDATA_DIR = 'testdata';
/** Extension of the files with expected results, next to the test data of the same table. */
const EXPECTED_SUFFIX = 'expected.csv';

/** Minimal file access the model needs; implemented for local folders and in-memory demo models. */
export interface ModelStorage {
  readonly label: string;
  read(path: string): Promise<string | undefined>;
  write(path: string, content: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** File names (not paths) directly inside `dir` matching `pattern`; `.yaml`/`.yml` files by default. */
  list(dir: string, pattern?: RegExp): Promise<string[]>;
}

export type FileMap = Record<string, string>;

const toSnake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const toCamel = (k: string) => k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function mapKeys(value: unknown, fn: (k: string) => string): unknown {
  if (Array.isArray(value)) return value.map((v) => mapKeys(v, fn));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      // A key of a YAML file must never become the prototype of an object of the model.
      if (v === undefined || UNSAFE_KEYS.has(k) || UNSAFE_KEYS.has(fn(k))) continue;
      out[fn(k)] = mapKeys(v, fn);
    }
    return out;
  }
  return value;
}

export function toYaml(value: unknown): string {
  return stringify(mapKeys(value, toSnake), { lineWidth: 0, flowCollectionPadding: true });
}

export function fromYaml<T>(text: string): T {
  return mapKeys(parse(text) ?? {}, toCamel) as T;
}

/** File-name-safe version of a code or id. */
export function fileNameFor(id: string, extension = 'yaml'): string {
  // No separators, no "..", no hidden file: the name stays one plain file in its folder.
  return `${id.replace(/[^A-Za-z0-9_.-]/g, '_').replace(/\.{2,}/g, '_').replace(/^\./, '_') || '_'}.${extension}`;
}

/**
 * YAML of the objects of the model, remembered by the object. The model is never changed in place
 * (an edit replaces the edited table, mapping… by a new object), so an object seen before still has
 * the same text. Used only where the text is not written anywhere: to tell what changed.
 */
const yamlCache = new WeakMap<object, string>();

/** Runs `fn` over the items, a few at a time, and keeps their order. Reading a folder file by file is slow. */
async function mapLimit<T, R>(items: T[], fn: (item: T) => Promise<R>, limit = 16): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * The files of the model. With `cached`, objects that did not change since the last call are not
 * serialized again (see `yamlCache`); saving always serializes afresh.
 */
export function serializeModel(model: Model, appVersion?: string, cached = false): FileMap {
  const files: FileMap = {};
  const yaml = (key: object, value: () => unknown): string => {
    if (!cached) return toYaml(value());
    let text = yamlCache.get(key);
    if (text === undefined) yamlCache.set(key, (text = toYaml(value())));
    return text;
  };
  const m = model.manifest;
  const manifest: ModelManifest = {
    name: m.name,
    description: m.description,
    formatVersion: MODEL_FORMAT_VERSION,
    savedWith: appVersion ?? m.savedWith,
    sqlDialect: m.sqlDialect,
    naming: m.naming,
    layerScheme: m.layerScheme,
    disabledChecks: [...m.disabledChecks].sort(),
    autoSaveSql: m.autoSaveSql || undefined,
  };
  files[MANIFEST_FILE] = toYaml(manifest);
  files[TABLE_TYPES_FILE] = yaml(model.standards, () => model.standards);
  files[GLOSSARY_FILE] = yaml(model.glossary, () => model.glossary);
  for (const a of model.areas) files[`${AREAS_DIR}/${fileNameFor(a.id)}`] = yaml(a, () => a);
  for (const t of model.tables) {
    files[`${TABLES_DIR}/${fileNameFor(t.code)}`] = yaml(t, () => {
      // The ids come first, so that a rename shows in a diff as a change of the lines below them.
      const { uid, ...rest } = t;
      const columns = t.columns.map(({ id, ...column }) => ({ id, ...column }));
      return { id: uid, ...rest, columns };
    });
  }
  for (const d of model.diagrams) {
    if (d.nodes.length) files[`${DIAGRAMS_DIR}/${fileNameFor(d.id)}`] = yaml(d, () => d);
  }
  for (const mp of model.mappings) {
    // Explicit key order: header first, the long SQL text last.
    const persisted = (): Omit<Mapping, 'uid'> => ({
      id: mp.id,
      idLocked: mp.idLocked || undefined,
      target: mp.target,
      pattern: mp.pattern,
      dialect: mp.dialect,
      description: mp.description,
      status: mp.status,
      note: mp.note,
      detectDeletes: mp.detectDeletes || undefined,
      sources: mp.sources,
      columns: mp.columns.filter((c) => c.expression.trim()),
      sourceSql: mp.sourceSql,
    });
    files[`${MAPPINGS_DIR}/${fileNameFor(mp.id)}`] = yaml(mp, persisted);
  }
  for (const d of model.testData) {
    if (d.csv.trim()) files[`${TESTDATA_DIR}/${fileNameFor(d.table, 'csv')}`] = d.csv;
  }
  for (const d of model.expected) {
    if (d.csv.trim()) files[`${TESTDATA_DIR}/${fileNameFor(d.table, EXPECTED_SUFFIX)}`] = d.csv;
  }
  return files;
}

export class ModelFormatError extends Error {}

function normalizeTable(raw: Partial<Table> & { id?: unknown }): Table {
  // Before format 5 tables and columns had a single `description`; it becomes the Czech one.
  const { id, ...table } = splitLegacyDescription(raw);
  return {
    ...table,
    // Before format 9 there were no ids; `ensureIds` derives them from the codes.
    uid: typeof id === 'string' && id ? id : undefined,
    name: table.name ?? '',
    code: table.code ?? '',
    type: table.type ?? '',
    areas: table.areas ?? [],
    columns: (table.columns ?? []).map((c) => ({ ...splitLegacyDescription(c), origin: c.origin ?? 'user' })),
    relations: table.relations ?? [],
  };
}

/**
 * Upgrades a manifest written by an older format version. Throws when the model
 * was written by a newer DWH Studio than this one.
 */
export function migrateManifest(raw: Partial<ModelManifest>): ModelManifest {
  const version = raw.formatVersion ?? 1;
  if (version > MODEL_FORMAT_VERSION) {
    throw new ModelFormatError(
      t('Model byl uložen novější verzí DWH Studio (formát {version}, tato aplikace zná {MODEL_FORMAT_VERSION}). Aktualizujte aplikaci.', { version, MODEL_FORMAT_VERSION }),
    );
  }
  // v9 → v10: the default colours of table types and areas became muted (migrateStandards, loadModel).
  // v8 → v9: tables and columns carry a stable `id` (normalizeTable, ensureIds in loadModel).
  // v1 → v2: the mappings/ directory was added; nothing to convert.
  // v2 → v3: roles of standard columns were added to the standards, see migrateStandards.
  // v3 → v4: the testdata/ directory was added; nothing to convert.
  // v7 → v8: optional additions only (status and note of tables and mappings, delete detection,
  // expected test results, saving generated SQL with the model); nothing to convert.
  // v6 → v7: diagram nodes may carry `area` (shortcuts of a table in its other areas); nothing to convert.
  // v5 → v6: a layer is a database schema; table types lost their own `schema` (migrateStandards).
  // v4 → v5: descriptions in EN/CZ (normalizeTable, migrateStandards), layer schemes, mapping naming
  // (loadModel), checks. The manifest only gets defaults for the new settings.
  // Future migrations go here: if (version < 5) { ... }
  return {
    name: raw.name ?? 'Model',
    description: raw.description,
    formatVersion: MODEL_FORMAT_VERSION,
    savedWith: raw.savedWith,
    sqlDialect: raw.sqlDialect ?? 'snowflake',
    naming: {
      separator: raw.naming?.separator ?? '_',
      maxLength: raw.naming?.maxLength ?? 30,
      mappingTemplate: raw.naming?.mappingTemplate || DEFAULT_MAPPING_TEMPLATE,
    },
    layerScheme: raw.layerScheme || DEFAULT_LAYER_SCHEME,
    disabledChecks: Array.isArray(raw.disabledChecks) ? raw.disabledChecks : [],
    ...(raw.autoSaveSql ? { autoSaveSql: true } : {}),
  };
}

/** Upgrades standards written by an older format version (`fromVersion` is the version found in the manifest). */
export function migrateStandards(standards: Standards, fromVersion: number): Standards {
  let result = fromVersion < 3 ? addLegacyRoles(standards) : standards;
  if (fromVersion < 5) {
    result = { ...result, tableTypes: result.tableTypes.map((t) => ({ ...t, mandatoryColumns: (t.mandatoryColumns ?? []).map(splitLegacyDescription) })) };
  }
  if (fromVersion < 6) {
    // The schema of a table type became the code of its layer in the active layer scheme.
    result = { ...result, tableTypes: result.tableTypes.map((t) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== 'schema')) as typeof t) };
  }
  if (fromVersion < 10) {
    // The former saturated default colours give way to the muted palette.
    result = { ...result, tableTypes: result.tableTypes.map((t) => (t.color ? { ...t, color: calmColor(t.color) } : t)) };
  }
  // Also repairs a standards file whose layer schemes were deleted by hand.
  return result.layerSchemes?.length ? result : { ...result, layerSchemes: DEFAULT_LAYER_SCHEMES };
}

export async function hasModel(storage: ModelStorage): Promise<boolean> {
  return (await storage.read(MANIFEST_FILE)) !== undefined;
}

export async function loadModel(storage: ModelStorage): Promise<{ model: Model; files: FileMap }> {
  const files: FileMap = {};
  const readInto = async (path: string) => {
    const text = await storage.read(path);
    if (text !== undefined) files[path] = text;
    return text;
  };

  const manifestText = await readInto(MANIFEST_FILE);
  if (manifestText === undefined) throw new ModelFormatError(t('Ve složce chybí {MANIFEST_FILE}.', { MANIFEST_FILE }));
  const rawManifest = fromYaml<Partial<ModelManifest>>(manifestText);
  const manifest = migrateManifest(rawManifest);

  const standardsText = await readInto(TABLE_TYPES_FILE);
  const rawStandards: Standards = standardsText ? fromYaml<Standards>(standardsText) : { tableTypes: [], layerSchemes: [] };
  rawStandards.tableTypes ??= [];
  const standards = migrateStandards(rawStandards, rawManifest.formatVersion ?? 1);

  const glossaryText = await readInto(GLOSSARY_FILE);
  const glossary: Glossary = glossaryText ? fromYaml<Glossary>(glossaryText) : { terms: [] };
  glossary.terms ??= [];

  // The files of a directory are read side by side; `files` and the lists keep the order of the names.
  const readDir = async (dir: string, pattern?: RegExp): Promise<[string, string | undefined][]> => {
    const names = await storage.list(dir, pattern);
    const texts = await mapLimit(names, (f) => storage.read(`${dir}/${f}`));
    return names.map((f, i) => {
      if (texts[i] !== undefined) files[`${dir}/${f}`] = texts[i];
      return [f, texts[i]];
    });
  };

  const areas: Area[] = [];
  for (const [, text] of await readDir(AREAS_DIR)) {
    if (!text) continue;
    const area = fromYaml<Area>(text);
    areas.push((rawManifest.formatVersion ?? 1) < 10 && area.color ? { ...area, color: calmColor(area.color) } : area);
  }
  areas.sort((a, b) => a.name.localeCompare(b.name));

  const tables: Table[] = [];
  for (const [, text] of await readDir(TABLES_DIR)) {
    if (text) tables.push(normalizeTable(fromYaml<Partial<Table>>(text)));
  }
  tables.sort((a, b) => a.code.localeCompare(b.code));
  const identified = ensureIds(tables, standards);
  tables.splice(0, tables.length, ...identified);

  const diagrams: Diagram[] = [];
  for (const [, text] of await readDir(DIAGRAMS_DIR)) {
    if (text) {
      const d = fromYaml<Partial<Diagram>>(text);
      if (d.id) diagrams.push({ id: d.id, nodes: d.nodes ?? [] });
    }
  }

  const mappings: Mapping[] = [];
  for (const [f, text] of await readDir(MAPPINGS_DIR)) {
    if (text) mappings.push(normalizeMapping(fromYaml<Partial<Mapping>>(text), f.replace(/\.ya?ml$/, '')));
  }
  const fromVersion = rawManifest.formatVersion ?? 1;
  // Before format 5 a mapping was named after its target; any other id was chosen by the user.
  const named = fromVersion < 5 ? mappings.map((m) => (m.id === m.target ? m : { ...m, idLocked: true })) : mappings;
  const renamed = renameMappings(named, { manifest, standards, tables });
  renamed.sort((a, b) => a.id.localeCompare(b.id));

  const testData: TestData[] = [];
  const expected: TestData[] = [];
  for (const [f, text] of await readDir(TESTDATA_DIR, /\.csv$/i)) {
    if (!text?.trim()) continue;
    if (/\.expected\.csv$/i.test(f)) expected.push({ table: f.replace(/\.expected\.csv$/i, ''), csv: text });
    else testData.push({ table: f.replace(/\.csv$/i, ''), csv: text });
  }
  testData.sort((a, b) => a.table.localeCompare(b.table));
  expected.sort((a, b) => a.table.localeCompare(b.table));

  return { model: { manifest, standards, glossary, areas, tables, diagrams, mappings: renamed, testData, expected }, files };
}

/**
 * Writes only files whose content changed since `previous` and removes files of
 * deleted objects. Returns the new snapshot.
 */
export async function saveModel(
  storage: ModelStorage,
  model: Model,
  previous: FileMap,
  appVersion?: string,
): Promise<FileMap> {
  const next = serializeModel(model, appVersion);
  for (const [path, content] of Object.entries(next)) {
    if (previous[path] !== content) await storage.write(path, content);
  }
  for (const path of Object.keys(previous)) {
    const managed = [AREAS_DIR, TABLES_DIR, DIAGRAMS_DIR, MAPPINGS_DIR, TESTDATA_DIR].some((dir) => path.startsWith(`${dir}/`));
    if (!(path in next) && managed) {
      await storage.remove(path);
    }
  }
  return next;
}

/** Changed paths between the saved snapshot and the current model (manifest's savedWith ignored). */
export function changedFiles(model: Model, previous: FileMap): string[] {
  // Runs after every change of the model (every keystroke), so only what changed is serialized again.
  const next = serializeModel(model, model.manifest.savedWith, true);
  const changed = Object.keys(next).filter((p) => previous[p] !== next[p]);
  const removed = Object.keys(previous).filter((p) => !(p in next));
  return [...changed, ...removed];
}

export interface FileChange {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  before: string;
  after: string;
}

/** What saving would do to the files of the model: new, changed and removed files with their texts. */
export function fileChanges(model: Model, previous: FileMap): FileChange[] {
  const next = serializeModel(model, model.manifest.savedWith);
  const changes: FileChange[] = [];
  for (const [path, after] of Object.entries(next)) {
    const before = previous[path];
    if (before === undefined) changes.push({ path, status: 'added', before: '', after });
    else if (before !== after) changes.push({ path, status: 'modified', before, after });
  }
  for (const [path, before] of Object.entries(previous)) {
    if (!(path in next)) changes.push({ path, status: 'deleted', before, after: '' });
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * What the storage holds right now for the files of a snapshot. Used as the baseline of a save
 * that has to make the folder match the model although files changed there meanwhile: files that
 * differ from the model are rewritten, files of the snapshot the model no longer has are removed.
 * Files somebody added (they are in no snapshot) are left alone.
 */
export async function diskState(storage: ModelStorage, snapshot: FileMap): Promise<FileMap> {
  const state: FileMap = {};
  const paths = Object.keys(snapshot);
  const texts = await mapLimit(paths, (path) => storage.read(path));
  paths.forEach((path, i) => {
    if (texts[i] !== undefined) state[path] = texts[i];
  });
  return state;
}

export interface DiskChange {
  path: string;
  kind: 'changed' | 'removed' | 'added';
}

/**
 * Files of the model that are different in the storage than when the model was loaded or last
 * saved: somebody edited them, switched a git branch or pulled. Saving would overwrite them.
 */
export async function externalChanges(storage: ModelStorage, snapshot: FileMap): Promise<DiskChange[]> {
  const changes: DiskChange[] = [];
  // Runs whenever the window gets the focus back, so the files are read side by side.
  const paths = Object.keys(snapshot);
  const texts = await mapLimit(paths, (path) => storage.read(path));
  paths.forEach((path, i) => {
    if (texts[i] === undefined) changes.push({ path, kind: 'removed' });
    else if (texts[i] !== snapshot[path]) changes.push({ path, kind: 'changed' });
  });
  const dirs: [string, RegExp][] = [
    [AREAS_DIR, /\.ya?ml$/i],
    [TABLES_DIR, /\.ya?ml$/i],
    [DIAGRAMS_DIR, /\.ya?ml$/i],
    [MAPPINGS_DIR, /\.ya?ml$/i],
    [TESTDATA_DIR, /\.csv$/i],
  ];
  const listed = await Promise.all(dirs.map(([dir, pattern]) => storage.list(dir, pattern)));
  dirs.forEach(([dir], i) => {
    for (const name of listed[i]) {
      const path = `${dir}/${name}`;
      if (!(path in snapshot)) changes.push({ path, kind: 'added' });
    }
  });
  return changes.sort((a, b) => a.path.localeCompare(b.path));
}
