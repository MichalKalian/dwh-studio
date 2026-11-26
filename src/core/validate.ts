import { GlossaryIndex } from './codegen.ts';
import { findTableType } from './tables.ts';
import type { Model } from './types.ts';

export type IssueLevel = 'error' | 'warning';

export interface Issue {
  level: IssueLevel;
  /** Code of the table the issue belongs to, if any. */
  table?: string;
  message: string;
}

/** Checks the whole model and returns errors and warnings for the UI. */
export function validateModel(model: Model): Issue[] {
  const issues: Issue[] = [];
  const index = new GlossaryIndex(model.glossary);
  const naming = model.manifest.naming;
  const codes = new Map<string, number>();
  for (const t of model.tables) codes.set(t.code, (codes.get(t.code) ?? 0) + 1);
  const areaIds = new Set(model.areas.map((a) => a.id));

  for (const t of model.tables) {
    if (!t.code) issues.push({ level: 'error', table: t.code, message: `Tabulka „${t.name}“ nemá kód.` });
    if ((codes.get(t.code) ?? 0) > 1) {
      issues.push({ level: 'error', table: t.code, message: `Kód tabulky ${t.code} je použit vícekrát.` });
    }
    if (t.code.length > naming.maxLength) {
      issues.push({ level: 'warning', table: t.code, message: `Kód ${t.code} je delší než ${naming.maxLength} znaků.` });
    }
    if (!findTableType(model.standards, t.type)) {
      issues.push({ level: 'error', table: t.code, message: `Neznámý typ tabulky „${t.type}“.` });
    }
    if (!t.codeLocked) {
      const unknown = index.generate(t.name, naming).unknownWords;
      if (unknown.length) {
        issues.push({
          level: 'warning',
          table: t.code,
          message: `Název tabulky obsahuje slova mimo glosář: ${unknown.join(', ')}.`,
        });
      }
    }
    for (const a of t.areas) {
      if (!areaIds.has(a)) issues.push({ level: 'warning', table: t.code, message: `Neexistující oblast „${a}“.` });
    }

    const colCodes = new Set<string>();
    for (const c of t.columns) {
      if (colCodes.has(c.code)) {
        issues.push({ level: 'error', table: t.code, message: `Sloupec ${c.code} je v tabulce vícekrát.` });
      }
      colCodes.add(c.code);
      if (c.code.length > naming.maxLength) {
        issues.push({ level: 'warning', table: t.code, message: `Kód sloupce ${c.code} je delší než ${naming.maxLength} znaků.` });
      }
      if (c.origin === 'user' && !c.codeLocked) {
        const unknown = index.generate(c.name, naming).unknownWords;
        if (unknown.length) {
          issues.push({
            level: 'warning',
            table: t.code,
            message: `Sloupec „${c.name}“ obsahuje slova mimo glosář: ${unknown.join(', ')}.`,
          });
        }
      }
    }

    for (const r of t.relations) {
      const parent = model.tables.find((p) => p.code === r.to);
      if (!parent) {
        issues.push({ level: 'error', table: t.code, message: `Vazba odkazuje na neexistující tabulku ${r.to}.` });
        continue;
      }
      for (const rc of r.columns) {
        if (!colCodes.has(rc.from)) {
          issues.push({ level: 'error', table: t.code, message: `Vazba na ${r.to}: sloupec ${rc.from} v tabulce neexistuje.` });
        }
        if (!parent.columns.some((c) => c.code === rc.to)) {
          issues.push({ level: 'error', table: t.code, message: `Vazba na ${r.to}: sloupec ${rc.to} v cílové tabulce neexistuje.` });
        }
      }
    }

    if (t.historizedTable && !model.tables.some((h) => h.code === t.historizedTable)) {
      issues.push({ level: 'warning', table: t.code, message: `Historizovaná tabulka ${t.historizedTable} neexistuje.` });
    }
  }
  return issues;
}
