import { useState } from 'react';
import { suggestAbbreviation } from '../core/codegen.ts';
import type { Model } from '../core/types.ts';
import type { ModelStore } from './useModelStore.ts';
import { t } from '../core/i18n.ts';

/**
 * Words of a name that are not in the glossary, each with a "+" that adds the word
 * to the glossary without leaving the current screen.
 */
export function UnknownWords({ words, model, store, label = t('Mimo glosář:') }: { words: string[]; model: Model; store: ModelStore; label?: string }) {
  const [draft, setDraft] = useState<{ word: string; en: string; abbr: string }>();
  const unique = [...new Set(words)];
  if (unique.length === 0) return null;

  const terms = model.glossary.terms;
  const abbrOwner = draft && terms.find((t) => t.abbr.toUpperCase() === draft.abbr.trim().toUpperCase());
  const enExists = !!draft && terms.some((t) => t.en.toLowerCase() === draft.en.trim().toLowerCase());
  const add = () => {
    if (!draft || !draft.en.trim() || !draft.abbr.trim() || enExists) return;
    store.actions.addGlossaryTerm({ en: draft.en.trim(), abbr: draft.abbr.trim().toUpperCase(), domain: 'general' });
    setDraft(undefined);
  };

  return (
    <span className="unknown-words warn-text small">
      {label}{' '}
      {unique.map((w) => (
        <span key={w} className="unknown-word">
          {w}
          <button
            type="button"
            className="mini"
            title={t('Přidat „{w}“ do glosáře', { w })}
            onClick={() => setDraft({ word: w, en: w[0].toUpperCase() + w.slice(1), abbr: suggestAbbreviation(w) })}
          >
            +
          </button>
        </span>
      ))}
      {draft && (
        <span className="quick-term">
          <input aria-label={t('Anglický pojem')} value={draft.en} onChange={(e) => setDraft({ ...draft, en: e.target.value })} />
          <input
            aria-label={t('Zkratka')}
            className="abbr"
            autoFocus
            value={draft.abbr}
            onChange={(e) => setDraft({ ...draft, abbr: e.target.value.toUpperCase() })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
              if (e.key === 'Escape') setDraft(undefined);
            }}
          />
          <button type="button" className="primary" disabled={!draft.en.trim() || !draft.abbr.trim() || enExists} onClick={add}>
            {t('Přidat do glosáře')}
          </button>
          <button type="button" onClick={() => setDraft(undefined)}>
            {t('Zrušit')}
          </button>
          {enExists ? <span>{t('Pojem už v glosáři je.')}</span> : abbrOwner && <span>{t('Zkratku už používá „{term}“.', { term: abbrOwner.en })}</span>}
        </span>
      )}
    </span>
  );
}
