import { TEXTS } from '../i18n/texts.ts';

/**
 * Language of the user interface. The texts in the code are Czech; `t` looks the Czech text up in
 * the table of translations (`src/i18n/texts.ts`) and falls back to Czech when it is not there yet.
 * The language is a preference of the browser, not a part of the model.
 */

export type Language = 'cs' | 'sk' | 'en' | 'de' | 'fr' | 'es' | 'it';

export const LANGUAGES: { id: Language; code: string; label: string; locale: string }[] = [
  { id: 'cs', code: 'CZ', label: 'Čeština', locale: 'cs-CZ' },
  { id: 'sk', code: 'SK', label: 'Slovenčina', locale: 'sk-SK' },
  { id: 'en', code: 'EN', label: 'English', locale: 'en-GB' },
  { id: 'de', code: 'DE', label: 'Deutsch', locale: 'de-DE' },
  { id: 'fr', code: 'FR', label: 'Français', locale: 'fr-FR' },
  { id: 'es', code: 'ES', label: 'Español', locale: 'es-ES' },
  { id: 'it', code: 'IT', label: 'Italiano', locale: 'it-IT' },
];

/** Position of each language in a row of `TEXTS`; Czech is the key itself. */
const COLUMN: Record<Exclude<Language, 'cs'>, number> = { sk: 0, en: 1, de: 2, fr: 3, es: 4, it: 5 };

let current: Language = 'cs';

export const isLanguage = (value: unknown): value is Language => LANGUAGES.some((l) => l.id === value);

export function setLanguage(language: Language): void {
  current = language;
}

export const language = (): Language => current;

/** Locale for dates and numbers in the current language. */
export const locale = (): string => LANGUAGES.find((l) => l.id === current)!.locale;

/** The Czech text in the current language; `{name}` in it is replaced by `params.name`. */
export function t(text: string, params?: Record<string, string | number>): string {
  const translated = current === 'cs' ? text : (TEXTS[text]?.[COLUMN[current]] ?? text);
  return params ? translated.replace(/\{(\w+)\}/g, (all, key: string) => (key in params ? String(params[key]) : all)) : translated;
}

/** Marks a Czech text for translation where it cannot be translated yet (constants); translate it with `t` when shown. */
export const tx = (text: string): string => text;

/**
 * A noun in the form for a number: Czech and Slovak have three forms (1 tabulka, 2 tabulky,
 * 5 tabulek), the other languages two; they translate the first and the last one.
 */
export function tp(n: number, one: string, few: string, many: string): string {
  if (n === 1) return t(one);
  return t((current === 'cs' || current === 'sk') && n >= 2 && n <= 4 ? few : many);
}
