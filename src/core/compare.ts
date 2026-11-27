import { migrationSql } from './migration.ts';
import type { Rename } from './sqlrewrite.ts';
import type { Model, Table } from './types.ts';
import { t } from './i18n.ts';

/** What changed between two versions of a model, in terms of its objects (not lines of YAML). */

export interface ModelChange {
  group: 'Tabulky' | 'Mappingy' | 'Oblasti' | 'Glosář' | 'Nastavení';
  /** Code or id of the object the change belongs to. */
  object: string;
  text: string;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function pairByRename(before: Table[], after: Table[], renames: Rename[]): [Table, Table][] {
  const pairs: [Table, Table][] = [];
  for (const a of after) {
    const from = renames.find((r) => r.kind === 'table' && r.to === a.code)?.from;
    const b = before.find((t) => (a.uid && t.uid === a.uid) || t.code === a.code) ?? before.find((t) => t.code === from);
    if (b) pairs.push([b, a]);
  }
  return pairs;
}

/**
 * Changes of the model: structure of tables (as in the change script), their descriptions,
 * areas and relations, mappings, areas, glossary and settings.
 */
export function modelChanges(before: Model, after: Model, renames: Rename[] = []): ModelChange[] {
  const changes: ModelChange[] = [];
  const add = (group: ModelChange['group'], object: string, text: string) => changes.push({ group, object, text });

  // Structure: reuse what the change script says, it already knows renames and types.
  for (const line of migrationSql(before, after, 'duckdb', { renames }).summary) {
    const m = /^([A-Z0-9_]+): (.*)$/.exec(line);
    // Lines about a whole table name it in the sentence; show its code as the object instead.
    const whole = /^(Nová tabulka|Odebraná tabulka) (?:\S+\.)?(\S+)$/.exec(line) ?? /^(Přesun tabulky) (\S+) (.*)$/.exec(line);
    if (m) add('Tabulky', m[1], m[2]);
    else if (whole) add('Tabulky', whole[2], `${whole[1].toLowerCase()}${whole[3] ? ` ${whole[3]}` : ''}`.replace(' tabulky', ''));
    else add('Tabulky', line.split(' ').pop() ?? '', line.replace(/^Přejmenování tabulky/, t('přejmenování')));
  }
  for (const [b, a] of pairByRename(before.tables, after.tables, renames)) {
    if (b.name !== a.name) add('Tabulky', a.code, t('název „{name}“ → „{name1}“', { name: b.name, name1: a.name }));
    if (b.type !== a.type) add('Tabulky', a.code, `typ ${b.type} → ${a.type}`);
    if ((b.descriptionEn ?? '') !== (a.descriptionEn ?? '') || (b.descriptionCz ?? '') !== (a.descriptionCz ?? '')) add('Tabulky', a.code, t('změněný popis tabulky'));
    if (!same([...b.areas].sort(), [...a.areas].sort())) add('Tabulky', a.code, `oblasti ${b.areas.join(', ') || '–'} → ${a.areas.join(', ') || '–'}`);
    if ((b.status ?? '') !== (a.status ?? '')) add('Tabulky', a.code, `stav ${b.status ?? '–'} → ${a.status ?? '–'}`);
    const described = a.columns.filter((c) => {
      const old = b.columns.find((x) => x.code === c.code);
      return old && ((old.descriptionEn ?? '') !== (c.descriptionEn ?? '') || (old.descriptionCz ?? '') !== (c.descriptionCz ?? ''));
    });
    if (described.length) add('Tabulky', a.code, t('změněný popis sloupců: {p0}', { p0: described.map((c) => c.code).join(', ') }));
    const rel = (t: Table) => t.relations.map((r) => `${r.to}(${r.columns.map((c) => `${c.from}→${c.to}`).join(',')}) ${r.cardinality}`).sort();
    const [oldRel, newRel] = [rel(b), rel(a)];
    for (const r of newRel.filter((x) => !oldRel.includes(x))) add('Tabulky', a.code, t('nová vazba na {r}', { r }));
    for (const r of oldRel.filter((x) => !newRel.includes(x))) add('Tabulky', a.code, t('odebraná vazba na {r}', { r }));
  }

  // Mappings are matched by their target and pattern first (ids follow the naming standard), then by id.
  const leftOver = new Set(before.mappings);
  for (const a of after.mappings) {
    const b = [...leftOver].find((m) => m.id === a.id) ?? [...leftOver].find((m) => m.target === a.target && m.pattern === a.pattern);
    if (!b) {
      add('Mappingy', a.id, t('nový mapping do {target}', { target: a.target }));
      continue;
    }
    leftOver.delete(b);
    if (b.id !== a.id) add('Mappingy', a.id, t('přejmenování {id} → {id1}', { id: b.id, id1: a.id }));
    if (b.target !== a.target) add('Mappingy', a.id, t('cíl {target} → {target1}', { target: b.target, target1: a.target }));
    if (b.pattern !== a.pattern) add('Mappingy', a.id, t('vzor plnění {pattern} → {pattern1}', { pattern: b.pattern, pattern1: a.pattern }));
    if ((b.dialect ?? '') !== (a.dialect ?? '')) add('Mappingy', a.id, `dialekt ${b.dialect ?? 'podle modelu'} → ${a.dialect ?? 'podle modelu'}`);
    if (!!b.detectDeletes !== !!a.detectDeletes) add('Mappingy', a.id, a.detectDeletes ? t('zapnutá detekce smazání') : t('vypnutá detekce smazání'));
    if (b.sourceSql.trim() !== a.sourceSql.trim()) add('Mappingy', a.id, t('změněné Source SQL'));
    if (!same(b.sources, a.sources)) add('Mappingy', a.id, `zdroje ${b.sources.map((s) => s.table).join(', ') || '–'} → ${a.sources.map((s) => s.table).join(', ') || '–'}`);
    const expr = (m: typeof a) => new Map(m.columns.map((c) => [c.target, c.expression.trim()]));
    const [oldExpr, newExpr] = [expr(b), expr(a)];
    const touched = [...new Set([...oldExpr.keys(), ...newExpr.keys()])].filter((k) => oldExpr.get(k) !== newExpr.get(k));
    if (touched.length) add('Mappingy', a.id, t('změněné výrazy sloupců: {p0}', { p0: touched.join(', ') }));
    if ((b.status ?? '') !== (a.status ?? '')) add('Mappingy', a.id, `stav ${b.status ?? '–'} → ${a.status ?? '–'}`);
  }
  for (const b of leftOver) add('Mappingy', b.id, t('odebraný mapping'));

  for (const a of after.areas) {
    const b = before.areas.find((x) => x.id === a.id);
    if (!b) add('Oblasti', a.id, t('nová oblast „{name}“', { name: a.name }));
    else if (!same(b, a)) add('Oblasti', a.id, t('změněná oblast'));
  }
  for (const b of before.areas) if (!after.areas.some((x) => x.id === b.id)) add('Oblasti', b.id, t('odebraná oblast „{name}“', { name: b.name }));

  const terms = (m: Model) => new Map(m.glossary.terms.map((t) => [t.en.toLowerCase(), t]));
  const [oldTerms, newTerms] = [terms(before), terms(after)];
  for (const [key, it] of newTerms) {
    const old = oldTerms.get(key);
    if (!old) add('Glosář', it.en, t('nový pojem {en} = {abbr}', { en: it.en, abbr: it.abbr }));
    else if (old.abbr !== it.abbr) add('Glosář', it.en, `zkratka ${old.abbr} → ${it.abbr}`);
  }
  for (const [key, it] of oldTerms) if (!newTerms.has(key)) add('Glosář', it.en, t('odebraný pojem {en}', { en: it.en }));

  const [m1, m2] = [before.manifest, after.manifest];
  if (m1.name !== m2.name) add('Nastavení', 'model', t('název „{name}“ → „{name1}“', { name: m1.name, name1: m2.name }));
  if (m1.sqlDialect !== m2.sqlDialect) add('Nastavení', 'model', `SQL dialekt ${m1.sqlDialect} → ${m2.sqlDialect}`);
  if (m1.layerScheme !== m2.layerScheme) add('Nastavení', 'model', t('členění vrstev {layerScheme} → {layerScheme1}', { layerScheme: m1.layerScheme, layerScheme1: m2.layerScheme }));
  if (!same(m1.naming, m2.naming)) add('Nastavení', 'model', t('změněné konvence pojmenování'));
  if (!same(before.standards, after.standards)) add('Nastavení', 'standardy', t('změněné typy tabulek nebo členění vrstev'));
  return changes;
}
