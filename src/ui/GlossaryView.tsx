import { useMemo, useState } from 'react';
import { ask } from './ask.tsx';
import { GlossaryIndex } from '../core/codegen.ts';
import type { GlossaryTerm, Model } from '../core/types.ts';
import { GlossaryImport } from './GlossaryImport.tsx';
import type { ModelStore } from './useModelStore.ts';
import { ViewBar } from './ViewBar.tsx';

const DOMAIN_LABEL: Record<string, string> = {
  general: 'Obecné',
  banking: 'Bankovnictví',
  insurance: 'Pojišťovnictví',
  energy: 'Energetika',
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
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => (!domain || t.domain === domain) && (!q || t.en.toLowerCase().includes(q) || t.abbr.toLowerCase().includes(q)));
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
        <input placeholder="Hledat pojem nebo zkratku…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select value={domain} onChange={(e) => setDomain(e.target.value)} title="Filtr podle domény">
          <option value="">Všechny domény</option>
          {domains.map((d) => (
            <option key={d} value={d}>
              {DOMAIN_LABEL[d] ?? d}
            </option>
          ))}
        </select>
        <span className="hint">
          {filtered.length} z {terms.length} pojmů
        </span>
      </ViewBar>
      <ViewBar align="right">
        <button
          title="Přegeneruje kódy tabulek a sloupců, které nejsou zadané ručně"
          onClick={async () => {
            if (await ask.confirm('Přegenerovat kódy všech tabulek a sloupců podle aktuálního glosáře? Ručně zadané kódy zůstanou.', { ok: 'Přegenerovat' })) {
              store.actions.regenerateAllCodes();
            }
          }}
        >
          Přegenerovat kódy v modelu
        </button>
        <button onClick={() => setImporting(true)} title="Načíst pojmy z CSV nebo z buněk zkopírovaných z Excelu">
          Import…
        </button>
      </ViewBar>
      <h2>Glosář</h2>
      {importing && <GlossaryImport model={model} store={store} onClose={() => setImporting(false)} />}

      <div className="panel">
        <label>
          Vyzkoušet název
          <input value={tryName} onChange={(e) => setTryName(e.target.value)} />
        </label>
        <div className="try-result">
          <code>{tried.code || '—'}</code>
          {tried.unknownWords.length > 0 && <span className="warn-text small"> mimo glosář: {tried.unknownWords.join(', ')}</span>}
          {tried.tooLong && <span className="warn-text small"> delší než {model.manifest.naming.maxLength} znaků</span>}
        </div>
      </div>

      <form
        className="row add-row"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input placeholder="Anglický pojem" value={draft.en} onChange={(e) => setDraft({ ...draft, en: e.target.value })} />
        <input placeholder="Zkratka" value={draft.abbr} onChange={(e) => setDraft({ ...draft, abbr: e.target.value.toUpperCase() })} />
        <select value={draft.domain} onChange={(e) => setDraft({ ...draft, domain: e.target.value })}>
          {[...new Set(['general', 'banking', 'insurance', 'energy', ...domains])].map((d) => (
            <option key={d} value={d}>
              {DOMAIN_LABEL[d] ?? d}
            </option>
          ))}
        </select>
        <button type="submit" disabled={!draft.en.trim() || !draft.abbr.trim() || enExists}>
          + Přidat pojem
        </button>
        {enExists && <span className="warn-text small">Pojem už v glosáři je.</span>}
        {!enExists && abbrExists && <span className="warn-text small">Zkratku už používá „{abbrExists.en}“.</span>}
      </form>

      <table className="grid glossary-grid">
        <thead>
          <tr>
            <th>Anglický pojem</th>
            <th>Zkratka</th>
            <th>Doména</th>
            <th>Popis</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {filtered.map(({ t, i }) => (
            <tr key={i}>
              <td>{t.en}</td>
              <td>
                <input
                  value={t.abbr}
                  onChange={(e) => store.actions.setGlossary(terms.map((x, j) => (j === i ? { ...x, abbr: e.target.value.toUpperCase() } : x)))}
                />
              </td>
              <td className="small">{DOMAIN_LABEL[t.domain ?? ''] ?? t.domain}</td>
              <td>
                <input
                  value={t.description ?? ''}
                  onChange={(e) => store.actions.setGlossary(terms.map((x, j) => (j === i ? { ...x, description: e.target.value || undefined } : x)))}
                />
              </td>
              <td className="actions">
                <button title="Odebrat" onClick={() => store.actions.setGlossary(terms.filter((_, j) => j !== i))}>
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
