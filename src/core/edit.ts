import { releaseFromAreaDiagram, renameDiagramTable } from './diagram.ts';
import { followSchemaChanges, followTableChanges, renameMappings } from './mappings.ts';
import { createContext, generateHistorized, renameKeyReferences, renameTableReferences } from './tables.ts';
import { followTestData } from './testdata.ts';
import type { Mapping, Model, Table } from './types.ts';

/**
 * Editing a table inside a model: what else has to follow (references, the historized companion,
 * diagrams, mappings, test data). Used by the store of the app and by the large example.
 */

/** Keeps the historized companion of `source` in sync after the source changed. */
function syncHistorized(tables: Table[], source: Table, model: Model): Table[] {
  if (!source.historizedTable) return tables;
  const existing = tables.find((t) => t.code === source.historizedTable && t.historizes === source.code);
  if (!existing) return tables;
  const ctx = createContext(model);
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

export function sortTables(tables: Table[]): Table[] {
  return [...tables].sort((a, b) => a.code.localeCompare(b.code));
}

export function sortMappings(mappings: Mapping[]): Mapping[] {
  return [...mappings].sort((a, b) => a.id.localeCompare(b.id));
}

/** Replaces the table with the same uid, keeping references, historization, diagrams and mappings in sync. */
export function applyTableUpdate(m: Model, next: Table): Model {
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
    // Tables whose foreign keys were renamed above hand the new names over to their history as well.
    for (const before of m.tables) {
      if (before.uid === next.uid || !before.historizedTable) continue;
      const after = tables.find((t) => t.uid === before.uid);
      if (after && after !== before) tables = syncHistorized(tables, after, m);
    }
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
