import { airflowDag, loadPlan, loadPlanJson, withoutSteps } from './loadplan.ts';
import { qualityScript, qualitySummarySql, tableQualityChecks } from './quality.ts';
import { foreignKeyDdl, loadSql, modelDdl, tableScript, type DdlOptions } from './sqlgen.ts';
import { SQL_DIALECTS, type Model, type SqlDialect } from './types.ts';
import { fileNameFor, type FileMap, type ModelStorage } from './yamlio.ts';

/**
 * Generated SQL written next to the model, so that DDL and load scripts are versioned and
 * reviewed in git together with the model: one file per table and per mapping.
 *
 *   generated/<dialect>/ddl/<TABLE>.sql
 *   generated/<dialect>/ddl/_schemas.sql, _foreign_keys.sql   (by the options)
 *   generated/<dialect>/load/<NN>_<MAPPING>.sql               (NN = load order)
 *   generated/<dialect>/tests/<TABLE>.sql, _summary.sql       (data quality checks)
 *   generated/<dialect>/orchestration/load_plan.json, airflow_dag.py
 */

export const GENERATED_DIR = 'generated';

/** Folder of a dialect. The dialect may come straight from a YAML file, so anything but a known one gets a harmless name. */
export const generatedRoot = (dialect: SqlDialect) => `${GENERATED_DIR}/${SQL_DIALECTS.some((d) => d.id === dialect) ? dialect : 'unknown'}`;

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
  const plan = loadPlan(model);
  const missing = new Set<string>();
  for (const step of plan.steps) {
    const generated = loadSql(model.mappings.find((m) => m.id === step.mapping)!, model, { dialect });
    if (generated.sql) files[`${root}/load/${step.file}`] = generated.sql;
    else missing.add(step.mapping);
  }
  // The job definitions run only what was written.
  const runnable = withoutSteps(plan, (s) => missing.has(s.mapping));
  if (runnable.steps.length) {
    files[`${root}/orchestration/load_plan.json`] = loadPlanJson(runnable, model, dialect);
    files[`${root}/orchestration/airflow_dag.py`] = airflowDag(runnable, model, dialect);
  }
  const checks = model.tables.map((t) => tableQualityChecks(t, model, dialect));
  model.tables.forEach((t, i) => {
    if (checks[i].length) files[`${root}/tests/${fileNameFor(t.code, 'sql')}`] = qualityScript(checks[i]);
  });
  if (checks.some((c) => c.length)) files[`${root}/tests/_summary.sql`] = qualitySummarySql(checks.flat());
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
  for (const dir of [`${root}/ddl`, `${root}/load`, `${root}/tests`, `${root}/orchestration`]) {
    for (const name of await storage.list(dir, /\.(sql|json|py)$/i)) {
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
