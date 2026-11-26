import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { draftDiffers, draftKey, makeDraft, modelFromDraft, parseDraft, type Draft } from '../core/draft.ts';
import { createContext as createModelContext, ensureIds, renameKeyReferences, generateHistorized, renameTableReferences } from '../core/tables.ts';
import type { Area, DiagramNode, GlossaryTerm, LayerScheme, Mapping, Model, ModelManifest, Table, TableType } from '../core/types.ts';
import { followSchemaChanges, followTableChanges, renameMappings } from '../core/mappings.ts';
import { generatedSqlFiles, syncGeneratedSql } from '../core/outputs.ts';
import { deleteTableType, regenerateModel, saveTableType } from '../core/rebuild.ts';
import { applyRenames, detectRenames, mergeRenames, type Rename } from '../core/sqlrewrite.ts';
import { followTestData, setTestData } from '../core/testdata.ts';
import { releaseFromAreaDiagram, renameDiagramArea, renameDiagramTable, setDiagramNodes } from '../core/diagram.ts';
import { changedFiles, diskState, externalChanges, loadModel, saveModel, type DiskChange, type FileMap, type ModelStorage } from '../core/yamlio.ts';
import { MemoryStorage } from '../storage/memoryStorage.ts';
import { validateModel } from '../core/validate.ts';

/** A state of the model that undo can return to. */
interface HistoryEntry {
  model: Model;
  renames: Rename[];
}

export interface Session {
  storage: ModelStorage;
  model: Model;
  snapshot: FileMap;
  /** The model as it was loaded or last saved: the baseline of change scripts. */
  saved: Model;
  /** Files that changed in the folder behind the app's back (another editor, a git checkout). */
  disk?: DiskChange[];
  /** Unsaved work found in the browser from an earlier session, waiting for the user's decision. */
  recovery?: Draft;
  /** Renamed tables and columns whose references in hand-written Source SQL were not rewritten yet. */
  renames: Rename[];
  past: HistoryEntry[];
  future: HistoryEntry[];
}

const HISTORY_LIMIT = 100;
/** Changes that follow each other faster than this (typing) are undone as one step. */
const COALESCE_MS = 700;

const newSession = (storage: ModelStorage, model: Model, snapshot: FileMap): Session => ({ storage, model, snapshot, saved: model, renames: [], past: [], future: [] });

/** Drafts of unsaved work live in the browser's storage; a blocked or full storage just means no draft. */
const drafts = {
  key: (s: { storage: ModelStorage; saved: Model }) => `dwh-studio.${draftKey(s.storage.label, s.saved.manifest.name)}`,
  read(key: string): Draft | undefined {
    try {
      return parseDraft(localStorage.getItem(key));
    } catch {
      return undefined;
    }
  },
  write(key: string, draft: Draft) {
    try {
      localStorage.setItem(key, JSON.stringify(draft));
    } catch {
      /* no draft this time */
    }
  },
  remove(key: string) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* nothing to remove */
    }
  },
};

/** Keeps the historized companion of `source` in sync after the source changed. */
function syncHistorized(tables: Table[], source: Table, model: Model): Table[] {
  if (!source.historizedTable) return tables;
  const existing = tables.find((t) => t.code === source.historizedTable && t.historizes === source.code);
  if (!existing) return tables;
  const ctx = createModelContext(model);
  try {
    const { source: src, historized } = generateHistorized(source, ctx, existing);
    let next = tables.map((t) => (t.uid === existing.uid ? historized : t.uid === source.uid ? src : t));
    // The historized table's code follows the source's code (CUST → CUST_H).
    if (existing.code !== historized.code) next = renameTableReferences(next, existing.code, historized.code);
    return next;
  } catch {
    return tables;
  }
}

function sortTables(tables: Table[]): Table[] {
  return [...tables].sort((a, b) => a.code.localeCompare(b.code));
}

function sortMappings(mappings: Mapping[]): Mapping[] {
  return [...mappings].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Applies a change of the manifest or the standards that can move tables to other schemas:
 * schema-qualified references in Source SQL follow, mapping ids are renamed by the template.
 */
function withSchemas(m: Model, next: Model): Model {
  return { ...next, mappings: sortMappings(renameMappings(followSchemaChanges(m.mappings, m, next), next)) };
}

/** Regenerates all unlocked table and column codes from the current glossary. */
const regenerateCodes = (m: Model) => regenerateModel(m, m, 'all');

/** Replaces the table with the same uid, keeping references, historization, diagrams and mappings in sync. */
function applyTableUpdate(m: Model, next: Table): Model {
    const old = m.tables.find((t) => t.uid === next.uid);
    if (!old) return m;
    let tables = m.tables.map((t) => (t.uid === next.uid ? next : t));
    // Only follow a rename when no other table already uses the new code.
    if (!m.tables.some((t) => t.uid !== next.uid && t.code === next.code)) {
      tables = renameTableReferences(tables, old.code, next.code);
      // Standard key columns follow the table code (CUST_KEY → CLNT_KEY); fix FKs pointing to them.
      const oldKeys = old.columns.filter((c) => c.pk && c.origin === 'standard');
      const newKeys = next.columns.filter((c) => c.pk && c.origin === 'standard');
      const renames = new Map<string, { code: string; name: string }>();
      oldKeys.forEach((c, i) => {
        const n = newKeys[i];
        if (n && n.code !== c.code) renames.set(c.code, { code: n.code, name: n.name });
      });
      tables = renameKeyReferences(tables, next.code, renames);
    }
    const updated = tables.find((t) => t.uid === next.uid)!;
    tables = syncHistorized(tables, updated, m);
    // Diagram positions follow renamed tables (incl. a renamed historized companion).
    let diagrams = m.diagrams;
    if (old.code !== next.code && !m.tables.some((t) => t.uid !== next.uid && t.code === next.code)) {
      diagrams = renameDiagramTable(diagrams, old.code, next.code);
    }
    for (const before of m.tables) {
      const after = tables.find((t) => t.uid === before.uid);
      if (after && before.uid !== next.uid && after.code !== before.code) diagrams = renameDiagramTable(diagrams, before.code, after.code);
    }
    diagrams = releaseFromAreaDiagram(diagrams, old, tables.find((t) => t.uid === next.uid)!, m);
    // Mappings follow renamed tables and columns (incl. the historized companion).
    const followed = followSchemaChanges(followTableChanges(m.mappings, m.tables, tables), m, { ...m, tables });
    const mappings = sortMappings(renameMappings(followed, { ...m, tables }));
    return { ...m, tables: sortTables(tables), diagrams, mappings, testData: followTestData(m.testData, m.tables, tables), expected: followTestData(m.expected, m.tables, tables) };
}

/** Removes a table; its mappings stay (their SQL is work worth keeping) and are reported by the checks. */
function removeTable(m: Model, uid: string): Model {
    // Mappings of the deleted table stay (their SQL is work worth keeping) and are reported by the checks.
    const code = m.tables.find((t) => t.uid === uid)?.code;
    const duplicate = m.tables.some((t) => t.uid !== uid && t.code === code);
    return {
    ...m,
    testData: code && !duplicate ? setTestData(m.testData, code, '') : m.testData,
    expected: code && !duplicate ? setTestData(m.expected, code, '') : m.expected,
    diagrams: code && !duplicate ? renameDiagramTable(m.diagrams, code, undefined) : m.diagrams,
    tables: m.tables
      .filter((t) => t.uid !== uid)
      .map((t) => {
        if (t.historizedTable !== code && t.historizes !== code) return t;
        const copy = { ...t };
        if (copy.historizedTable === code) delete copy.historizedTable;
        if (copy.historizes === code) delete copy.historizes;
        return copy;
      }),
    };
}

export function useModelStore() {
  const [session, setSession] = useState<Session>();
  const [busy, setBusy] = useState(false);

  const open = useCallback(async (storage: ModelStorage) => {
    setBusy(true);
    try {
      const { model, files } = await loadModel(storage);
      const session = newSession(storage, model, files);
      // Unsaved work of an earlier session (closed tab, crash) is offered, never applied silently.
      const draft = storage instanceof MemoryStorage ? undefined : drafts.read(drafts.key(session));
      setSession(draft && draftDiffers(draft, files) ? { ...session, recovery: draft } : session);
    } finally {
      setBusy(false);
    }
  }, []);

  /** Starts a brand-new model in `storage` and writes it immediately. */
  const create = useCallback(async (storage: ModelStorage, model: Model) => {
    setBusy(true);
    try {
      model.manifest.savedWith = __APP_VERSION__;
      const snapshot = await saveModel(storage, model, {}, __APP_VERSION__);
      setSession(newSession(storage, model, snapshot));
    } finally {
      setBusy(false);
    }
  }, []);

  /** Closing and reloading throw the unsaved changes away on purpose, so their draft goes too. */
  const close = useCallback(() => {
    setSession((s) => {
      if (s) drafts.remove(drafts.key(s));
      return undefined;
    });
  }, []);

  /**
   * Looks whether files of the model changed in the folder since they were loaded or saved.
   * Returns the changes (also kept in the session for the warning in the UI).
   */
  const checkDisk = useCallback(async (): Promise<DiskChange[]> => {
    if (!session || session.storage instanceof MemoryStorage) return [];
    const changes = await externalChanges(session.storage, session.snapshot);
    setSession((s) => (s && s.snapshot === session.snapshot && JSON.stringify(s.disk ?? []) !== JSON.stringify(changes) ? { ...s, disk: changes.length ? changes : undefined } : s));
    return changes;
  }, [session]);

  /**
   * Saves the model. When files changed in the folder meanwhile, nothing is written and the
   * changes are returned, unless `overwrite` says the user has seen them and wants to save anyway.
   */
  const save = useCallback(async (overwrite = false): Promise<DiskChange[]> => {
    if (!session) return [];
    setBusy(true);
    try {
      if (!overwrite && !(session.storage instanceof MemoryStorage)) {
        const changes = await externalChanges(session.storage, session.snapshot);
        if (changes.length) {
          setSession({ ...session, disk: changes });
          return changes;
        }
      }
      // Overwriting compares with what is really in the folder, so that files changed there get the model's version back.
      const baseline = overwrite && !(session.storage instanceof MemoryStorage) ? await diskState(session.storage, session.snapshot) : session.snapshot;
      const snapshot = await saveModel(session.storage, session.model, baseline, __APP_VERSION__);
      const model = { ...session.model, manifest: { ...session.model.manifest, savedWith: __APP_VERSION__ } };
      // Generated SQL is kept next to the model when the model asks for it.
      if (model.manifest.autoSaveSql) {
        const dialect = model.manifest.sqlDialect;
        await syncGeneratedSql(session.storage, dialect, generatedSqlFiles(model, dialect, { schemas: true }));
      }
      setSession({ ...session, model, saved: model, snapshot, recovery: undefined, disk: undefined });
      return [];
    } finally {
      setBusy(false);
    }
  }, [session]);

  const reload = useCallback(async () => {
    if (!session) return;
    drafts.remove(drafts.key(session));
    await open(session.storage);
  }, [session, open]);

  const lastChange = useRef(0);
  /**
   * Applies a change to the model. The previous state goes to the undo history (quick successive
   * changes, i.e. typing, share one step) and renames of tables and columns are noted so that
   * the Source SQL of mappings can be rewritten later.
   */
  const mutate = useCallback((fn: (m: Model) => Model) => {
    const now = Date.now();
    const coalesce = now - lastChange.current < COALESCE_MS;
    lastChange.current = now;
    setSession((s) => {
      if (!s) return s;
      const changed = fn(s.model);
      if (changed === s.model) return s;
      // Whatever created the tables and columns (import, templates, a copy), they leave with an id.
      const tables = ensureIds(changed.tables, changed.standards);
      const model = tables === changed.tables ? changed : { ...changed, tables };
      const renames = mergeRenames(s.renames, detectRenames(s.model.tables, model.tables));
      const past = coalesce && s.past.length > 0 ? s.past : [...s.past, { model: s.model, renames: s.renames }].slice(-HISTORY_LIMIT);
      return { ...s, model, renames, past, future: [] };
    });
  }, []);

  const undo = useCallback(() => {
    lastChange.current = 0;
    setSession((s) => {
      const entry = s?.past.at(-1);
      if (!s || !entry) return s;
      return { ...s, ...entry, past: s.past.slice(0, -1), future: [...s.future, { model: s.model, renames: s.renames }] };
    });
  }, []);

  const redo = useCallback(() => {
    lastChange.current = 0;
    setSession((s) => {
      const entry = s?.future.at(-1);
      if (!s || !entry) return s;
      return { ...s, ...entry, future: s.future.slice(0, -1), past: [...s.past, { model: s.model, renames: s.renames }] };
    });
  }, []);

  /** Rewrites the Source SQL of mappings for the pending renames (one undo step), or just forgets them. */
  const resolveRenames = useCallback((apply: boolean) => {
    lastChange.current = 0;
    setSession((s) => {
      if (!s || s.renames.length === 0) return s;
      const model = apply ? applyRenames(s.model, s.renames) : s.model;
      return { ...s, model, renames: [], past: [...s.past, { model: s.model, renames: s.renames }].slice(-HISTORY_LIMIT), future: [] };
    });
  }, []);

  /** Brings back the unsaved work found at opening (as one undoable change), or forgets it. */
  const resolveRecovery = useCallback(
    async (restore: boolean) => {
      const draft = session?.recovery;
      if (!session || !draft) return;
      if (!restore) {
        drafts.remove(drafts.key(session));
        setSession((s) => (s ? { ...s, recovery: undefined } : s));
        return;
      }
      const restored = await modelFromDraft(draft);
      lastChange.current = 0;
      setSession((s) => (s ? { ...s, model: restored, recovery: undefined, past: [...s.past, { model: s.model, renames: s.renames }], future: [] } : s));
    },
    [session],
  );

  const model = session?.model;
  const dirtyFiles = useMemo(() => (session ? changedFiles(session.model, session.snapshot) : []), [session]);
  const issues = useMemo(() => (model ? validateModel(model) : []), [model]);

  // Keep a draft of unsaved work in the browser; it is removed once the model is saved.
  const dirty = dirtyFiles.length > 0;
  useEffect(() => {
    if (!session || session.storage instanceof MemoryStorage || session.recovery) return;
    const key = drafts.key(session);
    if (!dirty) {
      drafts.remove(key);
      return;
    }
    const timer = setTimeout(() => drafts.write(key, makeDraft(session.model, session.snapshot)), 1500);
    return () => clearTimeout(timer);
  }, [session, dirty]);

  const actions = useMemo(
    () => ({
      /** Adds several tables at once, optionally with mappings that load them (import, follow-up table). */
      addTables(tables: Table[], mappings: Mapping[] = []) {
        mutate((m) => ({ ...m, tables: sortTables([...m.tables, ...tables]), mappings: sortMappings([...m.mappings, ...mappings]) }));
      },

      addTable(table: Table) {
        mutate((m) => ({ ...m, tables: sortTables([...m.tables, table]) }));
      },

      /** Replaces the table with the same uid, keeping references and historization in sync. */
      updateTable(next: Table) {
        mutate((m) => applyTableUpdate(m, next));
      },

      /** Changes several tables at once (bulk actions, find and replace); one undoable step. */
      updateTables(tables: Table[], mappings: Mapping[] = [], areas: Area[] = []) {
        mutate((m) => {
          let next = tables.reduce(applyTableUpdate, m);
          if (mappings.length) next = { ...next, mappings: renameMappings(next.mappings.map((x) => mappings.find((y) => y.uid === x.uid) ?? x), next) };
          if (areas.length) next = { ...next, areas: next.areas.map((x) => areas.find((y) => y.id === x.id) ?? x) };
          return next;
        });
      },

      deleteTables(uids: string[]) {
        mutate((m) => uids.reduce(removeTable, m));
      },

      deleteTable(uid: string) {
        mutate((m) => removeTable(m, uid));
      },

      createHistorized(uid: string) {
        mutate((m) => {
          const source = m.tables.find((t) => t.uid === uid);
          if (!source) return m;
          const existing = source.historizedTable ? m.tables.find((t) => t.code === source.historizedTable) : undefined;
          const { source: src, historized } = generateHistorized(source, createModelContext(m), existing);
          // The UI checks for a code conflict up front; never overwrite an unrelated table.
          if (!existing && m.tables.some((t) => t.code === historized.code)) return m;
          const tables = m.tables.filter((t) => t.uid !== uid && t.uid !== existing?.uid);
          return { ...m, tables: sortTables([...tables, src, historized]) };
        });
      },

      /** Sets the test CSV of a table; an empty text removes it. */
      setTestData(table: string, csv: string) {
        mutate((m) => ({ ...m, testData: setTestData(m.testData, table, csv) }));
      },

      /** Sets the expected content of a table after the test run; an empty text removes it. */
      setExpected(table: string, csv: string) {
        mutate((m) => ({ ...m, expected: setTestData(m.expected, table, csv) }));
      },

      addMapping(mapping: Mapping) {
        mutate((m) => ({ ...m, mappings: sortMappings([...m.mappings, mapping]) }));
      },

      /** Replaces the mapping with the same uid. The list is not re-sorted so the id can be edited in place. */
      updateMapping(next: Mapping) {
        // The id follows the naming template (target, pattern) unless the user typed their own.
        mutate((m) => ({ ...m, mappings: renameMappings(m.mappings.map((x) => (x.uid === next.uid ? next : x)), m) }));
      },

      deleteMapping(uid: string) {
        mutate((m) => ({ ...m, mappings: m.mappings.filter((x) => x.uid !== uid) }));
      },

      saveArea(area: Area, oldId?: string) {
        mutate((m) => {
          const id = oldId ?? area.id;
          const exists = m.areas.some((a) => a.id === id);
          const areas = exists ? m.areas.map((a) => (a.id === id ? area : a)) : [...m.areas, area];
          const tables =
            oldId && oldId !== area.id
              ? m.tables.map((t) => (t.areas.includes(oldId) ? { ...t, areas: t.areas.map((a) => (a === oldId ? area.id : a)) } : t))
              : m.tables;
          const diagrams = oldId && oldId !== area.id ? renameDiagramArea(m.diagrams, oldId, area.id) : m.diagrams;
          return { ...m, areas: areas.sort((a, b) => a.name.localeCompare(b.name)), tables, diagrams };
        });
      },

      deleteArea(id: string) {
        mutate((m) => ({
          ...m,
          areas: m.areas.filter((a) => a.id !== id),
          diagrams: renameDiagramArea(m.diagrams, id, undefined),
          tables: m.tables.map((t) => (t.areas.includes(id) ? { ...t, areas: t.areas.filter((a) => a !== id) } : t)),
        }));
      },

      setGlossary(terms: GlossaryTerm[]) {
        mutate((m) => ({ ...m, glossary: { ...m.glossary, terms } }));
      },

      setDiagramNodes(id: string, nodes: DiagramNode[]) {
        mutate((m) => ({ ...m, diagrams: setDiagramNodes(m.diagrams, id, nodes) }));
      },

      /**
       * The layer scheme decides the schemas of the tables: references in Source SQL follow it.
       * Mapping ids depend on the scheme and on the naming template, so they are renamed too.
       */
      setManifest(manifest: ModelManifest) {
        mutate((m) => withSchemas(m, { ...m, manifest }));
      },

      /** Adds a layer scheme or replaces the one with the same id; `activate` also makes it the active one. */
      saveLayerScheme(scheme: LayerScheme, activate = false) {
        mutate((m) => {
          const exists = m.standards.layerSchemes.some((s) => s.id === scheme.id);
          const layerSchemes = exists ? m.standards.layerSchemes.map((s) => (s.id === scheme.id ? scheme : s)) : [...m.standards.layerSchemes, scheme];
          const manifest = activate ? { ...m.manifest, layerScheme: scheme.id } : m.manifest;
          return withSchemas(m, { ...m, manifest, standards: { ...m.standards, layerSchemes } });
        });
      },

      /** Adds or replaces a table type; tables of the type get its new prefix, suffix and standard columns. */
      saveTableType(type: TableType) {
        mutate((m) => saveTableType(m, type));
      },

      /** Removes a table type that no table and no other type uses. */
      deleteTableType(id: string) {
        mutate((m) => deleteTableType(m, id));
      },

      /** Removes a layer scheme (never the last one); an active scheme hands over to the first remaining one. */
      deleteLayerScheme(id: string) {
        mutate((m) => {
          const layerSchemes = m.standards.layerSchemes.filter((s) => s.id !== id);
          if (layerSchemes.length === 0 || layerSchemes.length === m.standards.layerSchemes.length) return m;
          const active = m.standards.layerSchemes.find((s) => s.id === m.manifest.layerScheme) ?? m.standards.layerSchemes[0];
          const manifest = active.id === id ? { ...m.manifest, layerScheme: layerSchemes[0].id } : m.manifest;
          return withSchemas(m, { ...m, manifest, standards: { ...m.standards, layerSchemes } });
        });
      },

      /** Regenerates all unlocked table and column codes from the current glossary. */
      regenerateAllCodes() {
        mutate(regenerateCodes);
      },

      /** Adds a term and regenerates the codes that were waiting for it. */
      addGlossaryTerm(term: GlossaryTerm) {
        mutate((m) => regenerateModel({ ...m, glossary: { ...m.glossary, terms: [...m.glossary.terms, term] } }, m, 'all'));
      },
    }),
    [mutate],
  );

  return { session, model, busy, dirtyFiles, issues, open, create, close, save, checkDisk, reload, undo, redo, resolveRenames, resolveRecovery, actions };
}

export type ModelStore = ReturnType<typeof useModelStore>;
