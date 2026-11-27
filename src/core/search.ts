import type { Model } from './types.ts';
import { t } from './i18n.ts';

/** Search across the whole model for the "go to anything" palette. */

export type SearchKind = 'view' | 'table' | 'column' | 'mapping' | 'term' | 'area';

export interface SearchHit {
  kind: SearchKind;
  /** Main text: a code, an id or a name. */
  title: string;
  detail: string;
  /** Code of the table to open (tables and columns). */
  table?: string;
  /** Id of the mapping, area or view to open; the English term for the glossary. */
  target?: string;
  score: number;
}

const KIND_ORDER: SearchKind[] = ['view', 'table', 'mapping', 'column', 'area', 'term'];

/** Lower case without diacritics, so that "ucty" finds "Účty". */
export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** How well `query` matches one field: the whole field, its start, the start of a word, anywhere. */
function fieldScore(field: string, query: string): number {
  if (!field) return 0;
  if (field === query) return 100;
  if (field.startsWith(query)) return 80;
  const at = field.indexOf(query);
  if (at === -1) return 0;
  return /[\s_.\-/]/.test(field[at - 1]) ? 60 : 40;
}

/**
 * Hits for a query, best first. Every word of the query has to occur somewhere in the item;
 * the rank comes from how the query matches the item's code or name (`primary` fields count more).
 */
export function searchModel(model: Model, query: string, views: { id: string; label: string }[] = [], limit = 50): SearchHit[] {
  const q = normalizeText(query).trim();
  if (!q) return views.map((v) => ({ kind: 'view', title: t(v.label), detail: t('Přejít na záložku'), target: v.id, score: 0 }));
  const words = q.split(/\s+/);
  const hits: SearchHit[] = [];
  const consider = (hit: Omit<SearchHit, 'score'>, primary: string[], secondary: string[] = [], penalty = 0) => {
    const p = primary.map(normalizeText);
    const s = secondary.map(normalizeText);
    const all = [...p, ...s].join(' \u0000 ');
    if (!words.every((w) => all.includes(w))) return;
    const score = Math.max(...p.map((f) => fieldScore(f, q) + 5), ...s.map((f) => fieldScore(f, q) - 15), 1);
    hits.push({ ...hit, score: score - penalty });
  };

  for (const v of views) consider({ kind: 'view', title: t(v.label), detail: t('Přejít na záložku'), target: v.id }, [t(v.label)]);
  for (const t of model.tables) {
    consider({ kind: 'table', title: t.code, detail: t.name, table: t.code }, [t.code, t.name], [t.descriptionEn ?? '', t.descriptionCz ?? '']);
    for (const c of t.columns) {
      if (c.origin === 'standard' && !c.pk) continue; // audit columns exist in every table and would flood the results
      consider({ kind: 'column', title: `${t.code}.${c.code}`, detail: `${c.name} · ${c.type}`, table: t.code }, [c.code, c.name], [c.descriptionEn ?? '', c.descriptionCz ?? '']);
    }
  }
  for (const m of model.mappings) consider({ kind: 'mapping', title: m.id, detail: `→ ${m.target}`, target: m.id }, [m.id], [m.target, m.description ?? '']);
  for (const a of model.areas) consider({ kind: 'area', title: a.name, detail: 'Oblast', target: a.id }, [a.name, a.id], [a.description ?? '']);
  // Glossary terms rank below the objects of the model: an abbreviation equals many table codes.
  for (const term of model.glossary.terms) consider({ kind: 'term', title: term.en, detail: t('Glosář · {abbr}', { abbr: term.abbr }), target: term.en }, [term.en, term.abbr], [term.description ?? ''], 30);

  return hits
    .sort((a, b) => b.score - a.score || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.title.length - b.title.length || a.title.localeCompare(b.title))
    .slice(0, limit);
}
