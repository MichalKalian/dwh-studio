import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TEXTS } from '../i18n/texts.ts';
import { LANGUAGES, locale, setLanguage, t, tp } from './i18n.ts';

const SRC = join(import.meta.dirname, '..');

/** Czech texts passed to `t`, `tx` and `tp` anywhere in the application. */
function usedTexts(): Map<string, string> {
  const used = new Map<string, string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name) && !name.endsWith('.test.ts') && !path.includes('i18n')) {
        const code = readFileSync(path, 'utf8');
        const literal = String.raw`'((?:[^'\\\n]|\\.)*)'`;
        for (const m of code.matchAll(new RegExp(String.raw`(?<![\w.])tx?\(\s*${literal}`, 'g'))) used.set(unescape(m[1]), name);
        for (const m of code.matchAll(new RegExp(String.raw`(?<![\w.])tp\([^,]+,\s*${literal},\s*${literal},\s*${literal}`, 'g'))) for (const text of m.slice(1, 4)) used.set(unescape(text), name);
      }
    }
  };
  const unescape = (text: string) => text.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
  walk(SRC);
  return used;
}

const placeholders = (text: string) => [...text.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();

describe('translations', () => {
  afterEach(() => setLanguage('cs'));

  it('has every text of the application in all languages, and nothing else', () => {
    const used = usedTexts();
    expect(used.size).toBeGreaterThan(50);
    expect([...used].filter(([text]) => !(text in TEXTS)).map(([text, file]) => `${file}: ${text}`)).toEqual([]);
    expect(Object.keys(TEXTS).filter((text) => !used.has(text))).toEqual([]);
  });

  it('keeps the placeholders and leaves no translation empty', () => {
    for (const [text, row] of Object.entries(TEXTS)) {
      expect(row, text).toHaveLength(LANGUAGES.length - 1);
      for (const translated of row) {
        expect(translated.trim(), text).not.toBe('');
        expect(placeholders(translated), text).toBe(placeholders(text));
      }
    }
  });

  it('translates, fills in parameters and picks the form for a number', () => {
    expect(t('Uložit ({n})', { n: 3 })).toBe('Uložit (3)');
    expect(tp(1, 'chyba', 'chyby', 'chyb')).toBe('chyba');
    expect(tp(3, 'chyba', 'chyby', 'chyb')).toBe('chyby');
    expect(tp(7, 'chyba', 'chyby', 'chyb')).toBe('chyb');
    setLanguage('en');
    expect(t('Uložit ({n})', { n: 3 })).toBe('Save (3)');
    expect([1, 3, 7].map((n) => tp(n, 'chyba', 'chyby', 'chyb'))).toEqual(['error', 'errors', 'errors']);
    expect(t('Text, který v tabulce není')).toBe('Text, který v tabulce není');
    expect(locale()).toBe('en-GB');
    setLanguage('sk');
    expect([1, 3, 7].map((n) => tp(n, 'chyba', 'chyby', 'chyb'))).toEqual(['chyba', 'chyby', 'chýb']);
    setLanguage('de');
    expect(t('Zavřít')).toBe('Schließen');
  });
});
