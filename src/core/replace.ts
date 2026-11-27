import { createContext, updateTableHeader } from './tables.ts';
import { rewriteSqlCode } from './sqlrewrite.ts';
import type { Area, Mapping, Model, Table } from './types.ts';
import { t } from './i18n.ts';

/** Find and replace across the model, with a list of what would change before anything does. */

export type ReplaceScope = 'names' | 'descriptions' | 'sql';

export interface ReplaceOptions {
  find: string;
  replace: string;
  scopes: ReplaceScope[];
  matchCase?: boolean;
  /** Only whole words (a word = letters, digits and underscore). */
  wholeWord?: boolean;
}

export interface ReplaceHit {
  /** Where the text is, e.g. `CUST.EMAIL – popis CZ`, `CORE_CUST_MERGE – Source SQL`. */
  where: string;
  before: string;
  after: string;
}

export interface ReplacePlan {
  hits: ReplaceHit[];
  /** Tables, mappings and areas with the replacement applied (only the changed ones). */
  tables: Table[];
  mappings: Mapping[];
  areas: Area[];
}

const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What a replacement would change. Names are the English names of tables and columns; their codes
 * are regenerated from the glossary unless they were typed by hand. In SQL only the code is
 * searched, not string literals and comments.
 */
export function planReplace(model: Model, options: ReplaceOptions): ReplacePlan {
  const plan: ReplacePlan = { hits: [], tables: [], mappings: [], areas: [] };
  if (!options.find) return plan;
  const re = new RegExp(options.wholeWord ? `(?<![\\w$])${esc(options.find)}(?![\\w$])` : esc(options.find), options.matchCase ? 'g' : 'gi');
  const has = (scope: ReplaceScope) => options.scopes.includes(scope);
  /** Replaced text, recording the hit; undefined values stay undefined. */
  const swap = <T extends string | undefined>(text: T, where: string, sql = false): T => {
    if (!text) return text;
    const after = sql ? rewriteSqlCode(text, (code) => code.replace(re, options.replace)) : text.replace(re, options.replace);
    if (after !== text) plan.hits.push({ where, before: text, after });
    return (after || undefined) as T;
  };
  const ctx = createContext(model);

  for (const it of model.tables) {
    let next = it;
    if (has('names')) {
      const name = swap(it.name, t('{code} – název tabulky', { code: it.code }));
      if (name !== it.name && name) next = updateTableHeader(next, { name }, ctx, it.historizes ? model.tables.find((x) => x.code === it.historizes) : undefined);
      const columns = next.columns.map((c) => {
        if (c.origin === 'standard' || c.origin === 'historized') return c;
        const columnName = swap(c.name, t('{code}.{code1} – název sloupce', { code: it.code, code1: c.code }));
        if (columnName === c.name || !columnName) return c;
        return { ...c, name: columnName, code: c.codeLocked ? c.code : ctx.glossary.generate(columnName, ctx.naming).code };
      });
      if (columns.some((c, i) => c !== next.columns[i])) next = { ...next, columns };
    }
    if (has('descriptions')) {
      const descriptionEn = swap(next.descriptionEn, `${it.code} – popis EN`);
      const descriptionCz = swap(next.descriptionCz, `${it.code} – popis CZ`);
      const note = swap(next.note, t('{code} – poznámka', { code: it.code }));
      if (descriptionEn !== next.descriptionEn || descriptionCz !== next.descriptionCz || note !== next.note) next = { ...next, descriptionEn, descriptionCz, note };
      const columns = next.columns.map((c) => {
        if (c.origin === 'standard' || c.origin === 'historized') return c;
        const en = swap(c.descriptionEn, `${it.code}.${c.code} – popis EN`);
        const cz = swap(c.descriptionCz, `${it.code}.${c.code} – popis CZ`);
        return en !== c.descriptionEn || cz !== c.descriptionCz ? { ...c, descriptionEn: en, descriptionCz: cz } : c;
      });
      if (columns.some((c, i) => c !== next.columns[i])) next = { ...next, columns };
    }
    if (next !== it) plan.tables.push(next);
  }

  for (const m of model.mappings) {
    let next = m;
    if (has('descriptions')) {
      const description = swap(m.description, `${m.id} – popis mappingu`);
      const note = swap(m.note, t('{id} – poznámka', { id: m.id }));
      if (description !== m.description || note !== m.note) next = { ...next, description, note };
    }
    if (has('sql')) {
      const sourceSql = swap(m.sourceSql, `${m.id} – Source SQL`, true) ?? '';
      const columns = next.columns.map((c) => {
        const expression = swap(c.expression, t('{id} – výraz {target}', { id: m.id, target: c.target }), true);
        return expression !== c.expression && expression ? { ...c, expression } : c;
      });
      if (sourceSql !== m.sourceSql || columns.some((c, i) => c !== next.columns[i])) next = { ...next, sourceSql, columns };
    }
    if (next !== m) plan.mappings.push(next);
  }

  if (has('descriptions')) {
    for (const a of model.areas) {
      const description = swap(a.description, `Oblast ${a.name} – popis`);
      if (description !== a.description) plan.areas.push({ ...a, description });
    }
  }
  return plan;
}
