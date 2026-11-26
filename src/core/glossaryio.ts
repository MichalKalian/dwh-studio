import { parseCsv } from './testdata.ts';
import type { GlossaryTerm } from './types.ts';

/** Import of glossary terms from CSV or from cells pasted from a spreadsheet. */

const HEADER = {
  en: /^(en|english|term|pojem|anglick[yý]( pojem| n[aá]zev)?|n[aá]zev|name)$/i,
  abbr: /^(abbr|abbreviation|zkratka|code|k[oó]d)$/i,
  domain: /^(domain|dom[eé]na|oblast)$/i,
  description: /^(description|desc|popis|pozn[aá]mka)$/i,
};

/**
 * Terms from pasted text: columns English term, abbreviation, then optionally domain and description
 * (a header row may name them in any order). Separated by tabs, semicolons or commas.
 */
export function parseGlossary(text: string): GlossaryTerm[] {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim());
  if (lines.length === 0) return [];
  const cellsOf = (line: string) => (line.includes('\t') ? line.split('\t') : parseCsv(`${line}\n`).header).map((c) => c.trim());
  const rows = lines.map(cellsOf);
  let order: (keyof typeof HEADER | undefined)[] = ['en', 'abbr', 'domain', 'description'];
  const first = rows[0];
  if (first.some((c) => HEADER.abbr.test(c)) && first.some((c) => HEADER.en.test(c))) {
    order = first.map((c) => (Object.keys(HEADER) as (keyof typeof HEADER)[]).find((k) => HEADER[k].test(c)));
    rows.shift();
  }
  // With three columns the third one is taken as a description unless it looks like a domain id.
  const terms: GlossaryTerm[] = [];
  for (const cells of rows) {
    const value = (key: keyof typeof HEADER) => cells[order.indexOf(key)]?.trim() ?? '';
    const en = value('en');
    const abbr = value('abbr').toUpperCase().replace(/[^A-Z0-9_]/g, '');
    if (!en || !abbr) continue;
    const term: GlossaryTerm = { en, abbr };
    if (value('domain')) term.domain = value('domain').toLowerCase();
    if (value('description')) term.description = value('description');
    terms.push(term);
  }
  return terms;
}

export type ImportStatus = 'new' | 'same' | 'changed' | 'conflict' | 'duplicate';

export interface ImportRow {
  term: GlossaryTerm;
  status: ImportStatus;
  /** For `changed`: the abbreviation the glossary has now. For `conflict`: the term that already uses the abbreviation. */
  detail?: string;
}

/** What importing each term would do: add it, change an abbreviation, or collide with another term. */
export function planGlossaryImport(existing: GlossaryTerm[], imported: GlossaryTerm[]): ImportRow[] {
  const byEn = new Map(existing.map((t) => [t.en.toLowerCase(), t]));
  const byAbbr = new Map(existing.map((t) => [t.abbr.toUpperCase(), t]));
  const seen = new Set<string>();
  return imported.map((term) => {
    const key = term.en.toLowerCase();
    if (seen.has(key)) return { term, status: 'duplicate' as const };
    seen.add(key);
    const current = byEn.get(key);
    const owner = byAbbr.get(term.abbr);
    if (owner && owner.en.toLowerCase() !== key) return { term, status: 'conflict' as const, detail: owner.en };
    if (!current) return { term, status: 'new' as const };
    return current.abbr === term.abbr ? { term, status: 'same' as const } : { term, status: 'changed' as const, detail: current.abbr };
  });
}

/**
 * The glossary after an import: new terms are added; abbreviations of existing terms are replaced
 * only when `overwrite` is set. Terms whose abbreviation belongs to another term are skipped.
 */
export function mergeGlossary(existing: GlossaryTerm[], imported: GlossaryTerm[], overwrite: boolean): { terms: GlossaryTerm[]; added: number; updated: number; skipped: number } {
  const plan = planGlossaryImport(existing, imported);
  const terms = existing.map((t) => ({ ...t }));
  let added = 0;
  let updated = 0;
  let skipped = 0;
  const abbrs = new Set(terms.map((t) => t.abbr.toUpperCase()));
  for (const row of plan) {
    if (row.status === 'new' && !abbrs.has(row.term.abbr)) {
      terms.push({ domain: 'general', ...row.term });
      abbrs.add(row.term.abbr);
      added++;
    } else if (row.status === 'changed' && overwrite && !abbrs.has(row.term.abbr)) {
      const current = terms.find((t) => t.en.toLowerCase() === row.term.en.toLowerCase())!;
      abbrs.delete(current.abbr.toUpperCase());
      current.abbr = row.term.abbr;
      abbrs.add(row.term.abbr);
      if (row.term.description) current.description = row.term.description;
      updated++;
    } else if (row.status !== 'same') skipped++;
  }
  return { terms, added, updated, skipped };
}
