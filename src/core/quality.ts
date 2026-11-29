import { oneLine } from './safe.ts';
import { PARAM_PLACEHOLDERS, qualifiedName, roleValue, unsafeNames } from './sqlgen.ts';
import { columnRoles } from './tables.ts';
import type { Model, SqlDialect, Table } from './types.ts';

/**
 * Data quality checks that follow from the model itself: a primary key and a business key are
 * unique, a foreign key has its parent row. A data warehouse usually does not enforce these in the
 * database (and Snowflake or Databricks would not even if asked), so they are checked by queries.
 *
 * Every check is a query returning the rows that break the rule; an empty result means it holds.
 */

export type QualityKind = 'pk' | 'bk' | 'fk';

export interface QualityCheck {
  /** Unique within the model, usable as a name of a test: `CUST_pk`, `ACC_fk_CUST`. */
  id: string;
  kind: QualityKind;
  /** Code of the checked table. */
  table: string;
  /** What has to hold (Czech, shown in the test run). */
  title: string;
  /** Query returning the offending keys with the number of rows (`ROW_CNT`). */
  sql: string;
}

/** Checks of one table, in the order primary key, business key, foreign keys. */
export function tableQualityChecks(table: Table, model: Model, dialect: SqlDialect): QualityCheck[] {
  const checks: QualityCheck[] = [];
  // Codes go into the queries as they are; a table whose codes are not identifiers gets none.
  if (unsafeNames(table, model).length) return checks;
  const name = qualifiedName(table, model);
  const roles = columnRoles(table, model);
  const byRole = (role: string) => table.columns.find((c) => roles.get(c.code) === role);
  const duplicates = (columns: string[], where?: string) =>
    `SELECT ${columns.join(', ')}, COUNT(*) AS ROW_CNT\nFROM ${name}\n${where ? `WHERE ${where}\n` : ''}GROUP BY ${columns.join(', ')}\nHAVING COUNT(*) > 1`;

  const pk = table.columns.filter((c) => c.pk).map((c) => c.code);
  if (pk.length) checks.push({ id: `${table.code}_pk`, kind: 'pk', table: table.code, title: `Primární klíč (${pk.join(', ')}) je unikátní`, sql: duplicates(pk) });

  const bk = table.columns.filter((c) => c.bk || roles.get(c.code) === 'business_key').map((c) => c.code);
  if (bk.length && bk.join() !== pk.join()) {
    const current = byRole('current_flag');
    const validFrom = byRole('valid_from');
    if (current) {
      // Versioned rows: one current version per business key.
      const yes = roleValue(dialect, current, 'current_flag', PARAM_PLACEHOLDERS)!;
      checks.push({ id: `${table.code}_bk`, kind: 'bk', table: table.code, title: `Business klíč (${bk.join(', ')}) má jen jednu aktuální verzi`, sql: duplicates(bk, `${current.code} = ${yes}`) });
    } else if (validFrom && !bk.includes(validFrom.code)) {
      checks.push({ id: `${table.code}_bk`, kind: 'bk', table: table.code, title: `Business klíč (${bk.join(', ')}) je unikátní v rámci platnosti od`, sql: duplicates([...bk, validFrom.code]) });
    } else {
      checks.push({ id: `${table.code}_bk`, kind: 'bk', table: table.code, title: `Business klíč (${bk.join(', ')}) je unikátní`, sql: duplicates(bk) });
    }
  }

  const used = new Set<string>();
  for (const r of table.relations) {
    const parent = model.tables.find((t) => t.code === r.to);
    const pairs = r.columns.filter((c) => table.columns.some((x) => x.code === c.from) && parent?.columns.some((x) => x.code === c.to));
    if (!parent || pairs.length === 0 || pairs.length !== r.columns.length) continue;
    // Two relations to the same parent (e.g. two roles of a dimension) are told apart by their columns.
    let id = `${table.code}_fk_${parent.code}`;
    if (used.has(id)) id = `${id}_${pairs.map((c) => c.from).join('_')}`;
    used.add(id);
    const from = pairs.map((c) => `C.${c.from}`);
    checks.push({
      id,
      kind: 'fk',
      table: table.code,
      title: `Vazba (${pairs.map((c) => c.from).join(', ')}) má řádek v ${parent.code}`,
      sql:
        `SELECT ${from.join(', ')}, COUNT(*) AS ROW_CNT\nFROM ${name} C\nLEFT JOIN ${qualifiedName(parent, model)} P ON ${pairs.map((c) => `P.${c.to} = C.${c.from}`).join(' AND ')}\n` +
        `WHERE ${from.map((c) => `${c} IS NOT NULL`).join(' AND ')} AND P.${pairs[0].to} IS NULL\nGROUP BY ${from.join(', ')}`,
    });
  }
  return checks;
}

export function qualityChecks(model: Model, dialect: SqlDialect): QualityCheck[] {
  return model.tables.flatMap((t) => tableQualityChecks(t, model, dialect));
}

/** Script with the checks of one table (or of any list of checks), each query described by a comment. */
export function qualityScript(checks: QualityCheck[]): string {
  if (checks.length === 0) return '';
  return (
    '-- Kontroly kvality dat: každý dotaz vrací řádky, které pravidlo porušují. Prázdný výsledek = v pořádku.\n\n' +
    checks.map((c) => `-- ${oneLine(c.id)}: ${oneLine(c.table)} – ${oneLine(c.title)}\n${c.sql};`).join('\n\n') +
    '\n'
  );
}

/** One query for a scheduler: a row per check with the number of offending keys; the load is fine when all are 0. */
export function qualitySummarySql(checks: QualityCheck[]): string {
  if (checks.length === 0) return '';
  const indent = (sql: string) =>
    sql
      .split('\n')
      .map((l) => `  ${l}`)
      .join('\n');
  return (
    '-- Souhrn kontrol kvality dat: řádek za každou kontrolu, FAILED_CNT = počet klíčů, které pravidlo porušují (0 = v pořádku).\n' +
    checks.map((c) => `SELECT '${c.id}' AS CHECK_ID, '${c.table}' AS TABLE_CD, COUNT(*) AS FAILED_CNT FROM (\n${indent(c.sql)}\n) Q`).join('\nUNION ALL\n') +
    ';\n'
  );
}
