import { useCallback, useSyncExternalStore } from 'react';
import { isLanguage, setLanguage, type Language } from '../core/i18n.ts';

/**
 * Preferences of this browser (not of the model): colour theme, hidden standard columns…
 * Stored in localStorage and shared by all components that use the same key.
 */

const PREFIX = 'dwh-studio.';
const listeners = new Set<() => void>();

function read(key: string): string | null {
  try {
    return localStorage.getItem(PREFIX + key);
  } catch {
    return null; // storage can be blocked
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(PREFIX + key, value);
  } catch {
    /* the preference just will not survive a reload */
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A boolean preference kept in localStorage. */
export function useFlag(key: string, initial = false): [boolean, (value: boolean) => void] {
  const raw = useSyncExternalStore(subscribe, () => read(key));
  const set = useCallback((value: boolean) => write(key, value ? '1' : '0'), [key]);
  return [raw === null ? initial : raw === '1', set];
}

/** A text preference kept in localStorage (e.g. which section of an editor is open). */
export function usePref(key: string, initial: string): [string, (value: string) => void] {
  const raw = useSyncExternalStore(subscribe, () => read(key));
  const set = useCallback((value: string) => write(key, value), [key]);
  return [raw ?? initial, set];
}

export type Theme = 'light' | 'dark';

function systemTheme(): Theme {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function currentTheme(): Theme {
  const stored = read('theme');
  return stored === 'dark' || stored === 'light' ? stored : systemTheme();
}

/** Applies the stored (or the system's) theme to the page; call once at startup. */
export function applyTheme(): void {
  document.documentElement.dataset.theme = currentTheme();
}

/** Colour theme: the user's choice, by default the system's. */
export function useTheme(): [Theme, (theme: Theme) => void] {
  const theme = useSyncExternalStore(subscribe, currentTheme);
  const set = useCallback((next: Theme) => {
    write('theme', next);
    applyTheme();
  }, []);
  return [theme, set];
}

/** Runs `fn` with the light theme applied (exports are always made for a white page). */
export function withLightTheme<T>(fn: () => T): T {
  const root = document.documentElement;
  const before = root.dataset.theme;
  root.dataset.theme = 'light';
  try {
    return fn();
  } finally {
    root.dataset.theme = before;
  }
}

function currentLanguage(): Language {
  const stored = read('language');
  return isLanguage(stored) ? stored : 'cs';
}

/** Applies the stored language (Czech by default) to the texts and the page; call once at startup. */
export function applyLanguage(): void {
  setLanguage(currentLanguage());
  document.documentElement.lang = currentLanguage();
}

/** Language of the application; the component that reads it re-renders (and with it everything under it) when it changes. */
export function useLanguage(): [Language, (language: Language) => void] {
  const value = useSyncExternalStore(subscribe, currentLanguage);
  const set = useCallback((next: Language) => {
    // The texts must already be in the new language when the listeners re-render.
    setLanguage(next);
    document.documentElement.lang = next;
    write('language', next);
  }, []);
  return [value, set];
}
