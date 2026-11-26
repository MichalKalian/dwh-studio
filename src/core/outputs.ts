import { foreignKeyDdl, loadSql, modelDdl, orderMappings, tableScript, type DdlOptions } from './sqlgen.ts';
import type { Model, SqlDialect } from './types.ts';
import { fileNameFor, type FileMap, type ModelStorage } from './yamlio.ts';

/**
 * Generated SQL written next to the model, so that DDL and load scripts are versioned and
 * reviewed in git together with the model: one file per table and per mapping.
 *
 *   generated/<dialect>/ddl/<TABLE>.sql
 *   generated/<dialect>/ddl/_schemas.sql, _foreign_keys.sql   (by the options)
 *   generated/<dialect>/load/<NN>_<MAPPING>.sql               (NN = load order)
 */

export const GENERATED_DIR = 'generated';

export const generatedRoot = (dialect: SqlDialect) => `${GENERATED_DIR}/${dialect}`;

/** Files of the generated SQL for a dialect. The texts carry no dates, so unchanged models give unchanged files. */
export function generatedSqlFiles(model: Model, dialect: SqlDialect, options: DdlOptions = {}): FileMap {
  const root = generatedRoot(dialect);
  const files: FileMap = {};
  for (const t of model.tables) {
    const ddl = tableScript(t, model, dialect, { comments: options.comments });
    if (ddl.sql) files[`${root}/ddl/${fileNameFor(t.code, 'sql')}`] = `${ddl.sql}\n`;
  }
  if (options.schemas) {
    // Only the CREATE SCHEMA part of the whole-model DDL.
    const schemas = modelDdl({ ...model, tables: model.tables.map((t) => ({ ...t, columns: [] })) }, dialect, { schemas: true }).sql;
    files[`${root}/ddl/_schemas.sql`] = schemas;
  }
  if (options.foreignKeys) {
    const keys = model.tables.flatMap((t) => foreignKeyDdl(t, model, dialect));
    if (keys.length) files[`${root}/ddl/_foreign_keys.sql`] = `${keys.join('\n\n')}\n`;
  }
  const ordered = orderMappings(model);
  const width = String(ordered.length).length;
  ordered.forEach((m, i) => {
    const generated = loadSql(m, model, { dialect });
    if (generated.sql) files[`${root}/load/${String(i + 1).padStart(Math.max(2, width), '0')}_${fileNameFor(m.id, 'sql')}`] = generated.sql;
  });
  return files;
}

export interface GeneratedSync {
  written: string[];
  removed: string[];
  unchanged: number;
}

/**
 * Makes the generated folder of a dialect match `files`: writes new and changed files, removes
 * SQL files of tables and mappings that no longer exist, and leaves identical files untouched.
 */
export async function syncGeneratedSql(storage: ModelStorage, dialect: SqlDialect, files: FileMap): Promise<GeneratedSync> {
  const root = generatedRoot(dialect);
  const result: GeneratedSync = { written: [], removed: [], unchanged: 0 };
  for (const dir of [`${root}/ddl`, `${root}/load`]) {
    for (const name of await storage.list(dir, /\.sql$/i)) {
      const path = `${dir}/${name}`;
      if (!(path in files)) {
        await storage.remove(path);
        result.removed.push(path);
      }
    }
  }
  for (const [path, content] of Object.entries(files)) {
    if ((await storage.read(path)) === content) result.unchanged++;
    else {
      await storage.write(path, content);
      result.written.push(path);
    }
  }
  return result;
}
