import { useMemo, useState } from 'react';
import { ask } from './ask.tsx';
import { GlossaryIndex } from '../core/codegen.ts';
import type { GlossaryTerm, Model } from '../core/types.ts';
import { GlossaryImport } from './GlossaryImport.tsx';
import type { ModelStore } from './useModelStore.ts';
import { ViewBar } from './ViewBar.tsx';
import { t, tx } from '../core/i18n.ts';

const DOMAIN_LABEL: Record<string, string> = {
  general: tx('Obecné'),
  banking: tx('Bankovnictví'),
  insurance: tx('Pojišťovnictví'),
  energy: tx('Energetika'),
};

export function GlossaryView({ model, store, initialQuery = '' }: { model: Model; store: ModelStore; initialQuery?: string }) {
  const terms = model.glossary.terms;
  const [query, setQuery] = useState(initialQuery);
  const [domain, setDomain] = useState('');
  const [tryName, setTryName] = useState('Customer Account Opening Date');
  const [importing, setImporting] = useState(false);
  const [draft, setDraft] = useState<GlossaryTerm>({ en: '', abbr: '', domain: 'general' });

  const domains = useMemo(() => [...new Set(terms.map((t) => t.domain ?? ''))].filter(Boolean), [terms]);
  const index = useMemo(() => new GlossaryIndex(model.glossary), [model.glossary]);
  const tried = index.generate(tryName, model.manifest.naming);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return terms
      .map((it, i) => ({ it, i }))
      .filter(({ it }) => (!domain || it.domain === domain) && (!q || it.en.toLowerCase().includes(q) || it.abbr.toLowerCase().includes(q)));
  }, [terms, query, domain]);

  const enExists = terms.some((t) => t.en.toLowerCase() === draft.en.trim().toLowerCase());
  const abbrExists = terms.find((t) => t.abbr === draft.abbr.trim());

  const add = () => {
    if (!draft.en.trim() || !draft.abbr.trim() || enExists) return;
    store.actions.setGlossary([...terms, { ...draft, en: draft.en.trim(), abbr: draft.abbr.trim().toUpperCase() }]);
    setDraft({ en: '', abbr: '', domain: draft.domain });
  };

  return (
    <div className="page">
      <ViewBar>
        <input placeholder={t('Hledat pojem nebo zkratku…')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <select value={domain} onChange={(e) => setDomain(e.target.value)} title={t('Filtr podle domény')}>
          <option value="">{t('Všechny domény')}</option>
          {domains.map((d) => (
            <option key={d} value={d}>
              {DOMAIN_LABEL[d] ? t(DOMAIN_LABEL[d]) : d}
            </option>
          ))}
        </select>
        <span className="hint">
          {t('{shown} z {all} pojmů', { shown: filtered.length, all: terms.length })}
        </span>
      </ViewBar>
      <ViewBar align="right">
        <button
          title={t('Přegeneruje kódy tabulek a sloupců, které nejsou zadané ručně')}
          onClick={async () => {
            if (await ask.confirm(t('Přegenerovat kódy všech tabulek a sloupců podle aktuálního glosáře? Ručně zadané kódy zůstanou.'), { ok: t('Přegenerovat') })) {
              store.actions.regenerateAllCodes();
            }
          }}
        >
          {t('Přegenerovat kódy v modelu')}
        </button>
        <button onClick={() => setImporting(true)} title={t('Načíst pojmy z CSV nebo z buněk zkopírovaných z Excelu')}>
          {t('Import…')}
        </button>
      </ViewBar>
      <h2>{t('Glosář')}</h2>
      {importing && <GlossaryImport model={model} store={store} onClose={() => setImporting(false)} />}

      <div className="panel">
        <label>
          {t('Vyzkoušet název')}
          <input value={tryName} onChange={(e) => setTryName(e.target.value)} />
        </label>
        <div className="try-result">
          <code>{tried.code || '—'}</code>
          {tried.unknownWords.length > 0 && <span className="warn-text small"> {t('mimo glosář: {words}', { words: tried.unknownWords.join(', ') })}</span>}
          {tried.tooLong && <span className="warn-text small"> {t('delší než {n} znaků', { n: model.manifest.naming.maxLength })}</span>}
        </div>
      </div>

      <form
        className="row add-row"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input placeholder={t('Anglický pojem')} value={draft.en} onChange={(e) => setDraft({ ...draft, en: e.target.value })} />
        <input placeholder={t('Zkratka')} value={draft.abbr} onChange={(e) => setDraft({ ...draft, abbr: e.target.value.toUpperCase() })} />
        <select value={draft.domain} onChange={(e) => setDraft({ ...draft, domain: e.target.value })}>
          {[...new Set(['general', 'banking', 'insurance', 'energy', ...domains])].map((d) => (
            <option key={d} value={d}>
              {DOMAIN_LABEL[d] ? t(DOMAIN_LABEL[d]) : d}
            </option>
          ))}
        </select>
        <button type="submit" disabled={!draft.en.trim() || !draft.abbr.trim() || enExists}>
          {t('+ Přidat pojem')}
        </button>
        {enExists && <span className="warn-text small">{t('Pojem už v glosáři je.')}</span>}
        {!enExists && abbrExists && <span className="warn-text small">{t('Zkratku už používá „{term}“.', { term: abbrExists.en })}</span>}
      </form>

      <table className="grid glossary-grid">
        <thead>
          <tr>
            <th>{t('Anglický pojem')}</th>
            <th>{t('Zkratka')}</th>
            <th>{t('Doména')}</th>
            <th>{t('Popis')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {filtered.map(({ it, i }) => (
            <tr key={i}>
              <td>{it.en}</td>
              <td>
                <input
                  value={it.abbr}
                  onChange={(e) => store.actions.setGlossary(terms.map((x, j) => (j === i ? { ...x, abbr: e.target.value.toUpperCase() } : x)))}
                />
              </td>
              <td className="small">{DOMAIN_LABEL[it.domain ?? ''] ? t(DOMAIN_LABEL[it.domain ?? '']) : it.domain}</td>
              <td>
                <input
                  value={it.description ?? ''}
                  onChange={(e) => store.actions.setGlossary(terms.map((x, j) => (j === i ? { ...x, description: e.target.value || undefined } : x)))}
                />
              </td>
              <td className="actions">
                <button title={t('Odebrat')} onClick={() => store.actions.setGlossary(terms.filter((_, j) => j !== i))}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
