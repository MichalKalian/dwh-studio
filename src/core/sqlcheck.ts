import { SOURCE_ALIAS } from './mappings.ts';
import { withParams } from './sqlgen.ts';
import type { QueryResult } from './testrun.ts';
import type { Mapping } from './types.ts';

/** Checking the SQL of a mapping against the tables of the model, by letting DuckDB plan the query. */

export interface SqlCheck {
  ok: boolean;
  /** Where the problem is: in the Source SQL or in the expressions of the target columns. */
  part?: 'sql' | 'expressions';
  /** The database's message, without the echoed statement. */
  message?: string;
  /** Line of the Source SQL the database points at (1-based). */
  line?: number;
}

/** Something that can run a query; only planning (EXPLAIN) is used, no data is read. */
export interface Explainer {
  query(sql: string): Promise<QueryResult>;
}

/** Run parameters get sample values, so that SQL using them can be planned (line numbers do not change). */
const SAMPLE_PARAMS = { batchId: '0', loadTs: "TIMESTAMP '2000-01-01 00:00:00'" };
const strip = (sql: string) => withParams(sql.trim().replace(/;\s*$/, ''), SAMPLE_PARAMS);

/** Message and line from a DuckDB error; the line is shifted by the lines added in front of the user's SQL. */
export function parseSqlError(error: unknown, linesBefore: number): { message: string; line?: number } {
  const text = (error instanceof Error ? error.message : String(error)).trim();
  const line = /\bLINE (\d+):/.exec(text);
  // Keep the explanation (and hints such as "Did you mean…"), drop the echoed line and the caret.
  const message = text
    .split('\n')
    .filter((l) => l.trim() && !/^\s*LINE \d+:/.test(l) && !/^\s*\^\s*$/.test(l))
    .join(' ')
    .replace(/\s+/g, ' ');
  const n = line ? Number(line[1]) - linesBefore : undefined;
  return { message, ...(n && n > 0 ? { line: n } : {}) };
}

/**
 * Plans the Source SQL and then the column expressions over it. The tables of the model have to
 * exist in the database the explainer is connected to (in the DuckDB dialect).
 */
export async function checkMappingSql(explainer: Explainer, mapping: Mapping): Promise<SqlCheck> {
  const sql = strip(mapping.sourceSql);
  if (!sql) return { ok: true };
  try {
    await explainer.query(`EXPLAIN\n${sql}`);
  } catch (e) {
    return { ok: false, part: 'sql', ...parseSqlError(e, 1) };
  }
  const expressions = mapping.columns.filter((c) => c.expression.trim());
  if (expressions.length === 0) return { ok: true };
  try {
    await explainer.query(`EXPLAIN SELECT\n${expressions.map((c) => `  ${withParams(c.expression.trim(), SAMPLE_PARAMS)} AS ${c.target}`).join(',\n')}\nFROM (\n${sql}\n) ${SOURCE_ALIAS}`);
  } catch (e) {
    return { ok: false, part: 'expressions', message: parseSqlError(e, 0).message };
  }
  return { ok: true };
}
