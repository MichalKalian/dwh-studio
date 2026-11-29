import { schemaOf } from './layers.ts';
import { lines as textLines, oneLine } from './safe.ts';
import { columnType, qualifiedName, tableDdl, unsafeNames, type GeneratedSql, type Problem } from './sqlgen.ts';
import type { Rename } from './sqlrewrite.ts';
import { SQL_DIALECTS, type Column, type Model, type SqlDialect, type Table } from './types.ts';

/**
 * Change scripts: what has to be run in a database built from one version of the model to get
 * the structure of another version (CREATE for new tables, ALTER for changed ones).
 */

export interface MigrationOptions {
  /** Renames confirmed by the user; without them a renamed table or column is a drop and an add. */
  renames?: Rename[];
  /** Emit DROP TABLE / DROP COLUMN as statements; otherwise they are written as comments. */
  drops?: boolean;
}

export interface Migration extends GeneratedSql {
  /** One line per change, for the overview in the UI (Czech). */
  summary: string[];
}

const dialectLabel = (d: SqlDialect) => SQL_DIALECTS.find((x) => x.id === d)?.label ?? d;

interface Pair {
  before: Table;
  after: Table;
}

/** Tables of the two versions that are the same table: by uid, by code, then by a confirmed rename. */
function pairTables(before: Model, after: Model, renames: Rename[]): { pairs: Pair[]; created: Table[]; dropped: Table[] } {
  const left = new Set(before.tables);
  const pairs: Pair[] = [];
  const created: Table[] = [];
  const take = (a: Table, pick: (b: Table) => boolean) => {
    const b = [...left].find(pick);
    if (b) {
      left.delete(b);
      pairs.push({ before: b, after: a });
    }
    return !!b;
  };
  const pending: Table[] = [];
  for (const a of after.tables) if (!take(a, (b) => !!a.uid && b.uid === a.uid)) pending.push(a);
  const still: Table[] = [];
  for (const a of pending) if (!take(a, (b) => b.code === a.code)) still.push(a);
  for (const a of still) {
    const from = renames.find((r) => r.kind === 'table' && r.to === a.code)?.from;
    if (!from || !take(a, (b) => b.code === from)) created.push(a);
  }
  return { pairs, created, dropped: [...left] };
}

/**
 * Renames worth confirming: tables that are the same object under another code, and columns of a
 * table that were probably renamed (a column disappeared and one of the same type appeared at its
 * place, or one with the same name). Columns with the same id are the same column for sure; the
 * change script renames them without asking.
 */
export function suggestRenames(before: Model, after: Model): Rename[] {
  const suggestions: Rename[] = [];
  const { pairs, created, dropped } = pairTables(before, after, []);
  for (const p of pairs) if (p.before.code !== p.after.code) suggestions.push({ kind: 'table', from: p.before.code, to: p.after.code });
  // A dropped and a created table sharing most of their columns.
  const free = new Set(dropped);
  for (const a of created) {
    const codes = new Set(a.columns.map((c) => c.code));
    let best: Table | undefined;
    let bestScore = 0.6;
    for (const b of free) {
      const shared = b.columns.filter((c) => codes.has(c.code)).length;
      const score = shared / Math.max(a.columns.length, b.columns.length, 1);
      if (score >= bestScore) {
        best = b;
        bestScore = score;
      }
    }
    if (best) {
      free.delete(best);
      suggestions.push({ kind: 'table', from: best.code, to: a.code });
      pairs.push({ before: best, after: a });
    }
  }
  for (const { before: b, after: a } of pairs) {
    // Columns paired by id are renamed for sure; only the rest is a guess worth confirming.
    const sameId = (x: Column, y: Column) => !!x.id && x.id === y.id;
    const gone = b.columns.filter((c) => !a.columns.some((x) => x.code === c.code || sameId(x, c)));
    const added = a.columns.filter((c) => !b.columns.some((x) => x.code === c.code || sameId(x, c)));
    for (const old of gone) {
      const sameType = (c: Column) => c.type.replace(/\s/g, '') === old.type.replace(/\s/g, '');
      const match = added.find((c) => c.name === old.name) ?? added.find((c) => sameType(c) && a.columns.indexOf(c) === b.columns.indexOf(old));
      if (match) {
        added.splice(added.indexOf(match), 1);
        suggestions.push({ kind: 'column', table: a.code, from: old.code, to: match.code });
      }
    }
  }
  return suggestions;
}

/** SQL bringing a database of the `before` model to the structure of the `after` model. */
export function migrationSql(beforeModel: Model, afterModel: Model, dialect: SqlDialect, options: MigrationOptions = {}): Migration {
  const renames = options.renames ?? [];
  const problems: Problem[] = [];
  // Codes go into the script as they are: a table whose codes are not identifiers (in either version) is left out of it.
  const unsafe = new Set<string | undefined>();
  for (const model of [beforeModel, afterModel]) {
    for (const table of model.tables) {
      if (unsafeNames(table, model).length === 0) continue;
      if (!unsafe.has(table.uid)) problems.push({ level: 'error', message: `${oneLine(table.code).slice(0, 40)}: neplatný identifikátor, tabulka ve skriptu není.` });
      unsafe.add(table.uid);
    }
  }
  const before = unsafe.size ? { ...beforeModel, tables: beforeModel.tables.filter((x) => !unsafe.has(x.uid)) } : beforeModel;
  const after = unsafe.size ? { ...afterModel, tables: afterModel.tables.filter((x) => !unsafe.has(x.uid)) } : afterModel;
  const summary: string[] = [];
  const create: string[] = [];
  const alter: string[] = [];
  const drop: string[] = [];
  const note = (message: string) => problems.push({ level: 'warning', message });
  /** A destructive statement: real only when asked for. */
  const destructive = (sql: string) => drop.push(options.drops ? sql : textLines(sql).map((l) => `-- ${l}`).join('\n'));
  const { pairs, created, dropped } = pairTables(before, after, renames);
  const mssql = dialect === 'mssql';
  const oracle = dialect === 'oracle';

  for (const t of created) {
    const ddl = tableDdl(t, after, dialect);
    problems.push(...ddl.problems.map((p) => ({ ...p, message: `${t.code}: ${p.message}` })));
    create.push(ddl.sql);
    summary.push(`Nová tabulka ${qualifiedName(t, after)}`);
  }

  for (const { before: b, after: a } of pairs) {
    const oldName = qualifiedName(b, before);
    const name = qualifiedName(a, after);
    const out: string[] = [];
    const oldSchema = schemaOf(b, before);
    const newSchema = schemaOf(a, after);
    let current = oldName;
    if (b.code !== a.code) {
      out.push(mssql ? `EXEC sp_rename '${oldName}', '${a.code}';` : `ALTER TABLE ${oldName} RENAME TO ${a.code};`);
      current = oldSchema ? `${oldSchema}.${a.code}` : a.code;
      summary.push(`Přejmenování tabulky ${b.code} → ${a.code}`);
    }
    if (oldSchema !== newSchema && newSchema) {
      summary.push(`Přesun tabulky ${a.code} do schématu ${newSchema}`);
      if (dialect === 'postgres') out.push(`ALTER TABLE ${current} SET SCHEMA ${newSchema};`);
      else if (mssql) out.push(`ALTER SCHEMA ${newSchema} TRANSFER ${current};`);
      else if (dialect === 'snowflake' || dialect === 'databricks') out.push(`ALTER TABLE ${current} RENAME TO ${name};`);
      else {
        out.push(`-- ${dialectLabel(dialect)} neumí přesunout tabulku do jiného schématu: vytvořte ${name} a data převeďte z ${current}.`);
        note(`${a.code}: přesun do schématu ${newSchema} je potřeba udělat ručně.`);
      }
    }

    const columnRenames = new Map(renames.filter((r) => r.kind === 'column' && r.table === a.code).map((r) => [r.from, r.to]));
    // The same column: by id, then by code, then by a confirmed rename.
    const matched = new Map<Column, Column>();
    const paired = new Set<Column>();
    const pair = (pick: (old: Column, c: Column) => boolean) => {
      for (const old of b.columns) {
        if (paired.has(old)) continue;
        const target = a.columns.find((c) => !matched.has(c) && pick(old, c));
        if (target) {
          matched.set(target, old);
          paired.add(old);
        }
      }
    };
    pair((old, c) => !!old.id && c.id === old.id);
    pair((old, c) => c.code === old.code);
    pair((old, c) => c.code === columnRenames.get(old.code));
    const kept = new Set(matched.values());

    for (const [c, old] of matched) {
      if (c.code === old.code) continue;
      out.push(mssql ? `EXEC sp_rename '${name}.${old.code}', '${c.code}', 'COLUMN';` : `ALTER TABLE ${name} RENAME COLUMN ${old.code} TO ${c.code};`);
      summary.push(`${a.code}: přejmenování sloupce ${old.code} → ${c.code}`);
    }
    for (const c of a.columns) {
      if (matched.has(c)) continue;
      const type = columnType(dialect, c);
      out.push(oracle ? `ALTER TABLE ${name} ADD (${c.code} ${type});` : `ALTER TABLE ${name} ADD ${mssql ? '' : 'COLUMN '}${c.code} ${type};`);
      summary.push(`${a.code}: nový sloupec ${c.code} ${c.type}`);
      if (c.nullable === false) {
        // Existing rows have no value yet, so the column cannot be NOT NULL right away.
        out.push(`-- ${c.code} je v modelu NOT NULL: doplňte hodnoty stávajícím řádkům a pak spusťte:\n-- ${setNullable(dialect, name, c, false)}`);
      }
    }
    for (const [c, old] of matched) {
      const type = columnType(dialect, c);
      const typeChanged = type !== columnType(dialect, old);
      const nullChanged = (c.nullable === false) !== (old.nullable === false);
      if (typeChanged) {
        summary.push(`${a.code}: změna typu ${c.code} ${old.type} → ${c.type}`);
        if (oracle) out.push(`ALTER TABLE ${name} MODIFY (${c.code} ${type});`);
        else if (mssql) out.push(`ALTER TABLE ${name} ALTER COLUMN ${c.code} ${type}${c.nullable === false ? ' NOT NULL' : ' NULL'};`);
        else if (dialect === 'snowflake') out.push(`ALTER TABLE ${name} ALTER COLUMN ${c.code} SET DATA TYPE ${type};`);
        else out.push(`ALTER TABLE ${name} ALTER COLUMN ${c.code} TYPE ${type};`);
      }
      if (nullChanged && !(mssql && typeChanged)) {
        summary.push(`${a.code}: ${c.code} je nově ${c.nullable === false ? 'NOT NULL' : 'nepovinný'}`);
        out.push(setNullable(dialect, name, c, c.nullable !== false));
      }
    }
    const pkOf = (t: Table, map: (code: string) => string) => t.columns.filter((c) => c.pk).map((c) => map(c.code)).join(', ');
    // Renamed key columns (by id or confirmed) are still the same key.
    const newCodes = new Map([...matched].map(([c, old]) => [old.code, c.code]));
    const oldPk = pkOf(b, (code) => newCodes.get(code) ?? code);
    const newPk = pkOf(a, (code) => code);
    if (oldPk !== newPk) {
      summary.push(`${a.code}: změna primárního klíče (${oldPk || 'žádný'} → ${newPk || 'žádný'})`);
      if (dialect === 'duckdb') {
        out.push(`-- DuckDB neumí změnit primární klíč existující tabulky (${oldPk || 'žádný'} → ${newPk || 'žádný'}); tabulku je potřeba vytvořit znovu.`);
        note(`${a.code}: změnu primárního klíče je potřeba udělat ručně.`);
      } else {
        if (oldPk) out.push(`ALTER TABLE ${name} DROP CONSTRAINT ${b.code}_PK;`);
        if (newPk) out.push(`ALTER TABLE ${name} ADD CONSTRAINT ${a.code}_PK PRIMARY KEY (${newPk});`);
      }
    }
    if (out.length) alter.push(`-- ${name}\n${out.join('\n')}`);

    const removed = b.columns.filter((c) => !kept.has(c));
    if (removed.length) {
      for (const c of removed) summary.push(`${a.code}: odebraný sloupec ${c.code}`);
      destructive(`-- ${name}: odebrané sloupce\n${removed.map((c) => `ALTER TABLE ${name} DROP COLUMN ${c.code};`).join('\n')}`);
    }
  }
  for (const t of dropped) {
    summary.push(`Odebraná tabulka ${qualifiedName(t, before)}`);
    destructive(`DROP TABLE ${qualifiedName(t, before)};`);
  }

  if (summary.length === 0) return { sql: '', problems, summary };
  const blocks = [`-- Změnový skript modelu „${oneLine(after.manifest.name)}“ · ${dialectLabel(dialect)}`];
  if (create.length) blocks.push('-- Nové tabulky', ...create);
  if (alter.length) blocks.push('-- Změny existujících tabulek', ...alter);
  if (drop.length) blocks.push(options.drops ? '-- Odebrané tabulky a sloupce (maže data!)' : '-- Odebrané tabulky a sloupce: příkazy jsou zakomentované, mazání dat potvrďte ručně', ...drop);
  return { sql: `${blocks.join('\n\n')}\n`, problems, summary };
}

function setNullable(dialect: SqlDialect, table: string, c: Column, nullable: boolean): string {
  if (dialect === 'oracle') return `ALTER TABLE ${table} MODIFY (${c.code} ${nullable ? 'NULL' : 'NOT NULL'});`;
  if (dialect === 'mssql') return `ALTER TABLE ${table} ALTER COLUMN ${c.code} ${columnType(dialect, c)} ${nullable ? 'NULL' : 'NOT NULL'};`;
  return `ALTER TABLE ${table} ALTER COLUMN ${c.code} ${nullable ? 'DROP' : 'SET'} NOT NULL;`;
}
