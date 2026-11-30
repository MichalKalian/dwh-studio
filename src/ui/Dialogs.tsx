import { tj } from './rich.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { planReplace, type ReplacePlan, type ReplaceScope } from '../core/replace.ts';
import { normalizeText, searchModel, type SearchHit, type SearchKind } from '../core/search.ts';
import type { Command } from './commands.ts';
import { pendingSqlChanges, renameLabel, type Rename } from '../core/sqlrewrite.ts';
import type { Model } from '../core/types.ts';
import { fileChanges, type FileMap } from '../core/yamlio.ts';
import { DiffCount, DiffView, Modal } from './Modal.tsx';
import { t, tp, tx } from '../core/i18n.ts';

const STATUS_LABEL = { added: tx('nový'), modified: tx('změněný'), deleted: tx('smazaný') } as const;

/** What saving will write: every new, changed and removed file with its diff. */
export function ChangesDialog({ model, snapshot, canSave, onSave, onClose }: { model: Model; snapshot: FileMap; canSave: boolean; onSave: () => void; onClose: () => void }) {
  const changes = useMemo(() => fileChanges(model, snapshot), [model, snapshot]);
  const [open, setOpen] = useState<string | undefined>(changes.length === 1 ? changes[0].path : undefined);
  return (
    <Modal title={t('Neuložené změny ({n} souborů)', { n: changes.length })} onClose={onClose} wide>
      {changes.length === 0 && <p className="muted">{t('Model je uložený, žádné změny.')}</p>}
      <div className="change-list">
        {changes.map((c) => (
          <div key={c.path} className="change">
            <button className="change-head" onClick={() => setOpen(open === c.path ? undefined : c.path)}>
              <span>{open === c.path ? '▾' : '▸'}</span>
              <code>{c.path}</code>
              <span className={`badge ${c.status === 'deleted' ? 'err' : c.status === 'added' ? 'info' : ''}`}>{t(STATUS_LABEL[c.status])}</span>
              <DiffCount before={c.before} after={c.after} />
            </button>
            {open === c.path && <DiffView before={c.before} after={c.after} />}
          </div>
        ))}
      </div>
      <div className="row modal-actions">
        {canSave && (
          <button
            className="primary"
            disabled={changes.length === 0}
            onClick={() => {
              onSave();
              onClose();
            }}
          >
            {t('Uložit do složky')}
          </button>
        )}
        <button onClick={onClose}>{t('Zavřít')}</button>
        {!canSave && <span className="muted small">{t('Demo model se neukládá; takto by vypadaly soubory po uložení.')}</span>}
      </div>
    </Modal>
  );
}

/** Preview of rewriting the Source SQL of mappings after tables or columns were renamed. */
export function RenamesDialog({ model, renames, onResolve, onClose }: { model: Model; renames: Rename[]; onResolve: (apply: boolean) => void; onClose: () => void }) {
  const changes = useMemo(() => pendingSqlChanges(model, renames), [model, renames]);
  return (
    <Modal title={t('Přepsat Source SQL po přejmenování')} onClose={onClose} wide>
      <p className="muted small">
        {tj(
          'Přejmenováno: {renames}. Přepíšou se odkazy na tabulky a sloupce zapsané s tabulkou nebo jejím aliasem ({qualified}). Samostatné názvy sloupců, řetězce a komentáře zůstanou beze změny. Když se tím změní název sloupce, který dotaz vrací, upraví se i výrazy cílových sloupců, které ho čtou ({expression}).',
          { renames: renames.map(renameLabel).join(', '), qualified: <code>S.EMAIL</code>, expression: <code>SRC.EMAIL</code> },
        )}
      </p>
      <div className="change-list">
        {changes.map((c) => (
          <div key={c.mapping.uid} className="change">
            <div className="change-head static">
              <code>{c.mapping.id}</code>
              <DiffCount before={c.before} after={c.after} />
            </div>
            <DiffView before={c.before} after={c.after} />
            {c.expressions.length > 0 && (
              <p className="small expression-changes">
                {t('Výrazy sloupců:')}{' '}
                {c.expressions.map((e) => (
                  <span key={e.target}>
                    <code>{e.target}</code> <span className="muted">{e.before} →</span> <code>{e.after}</code>
                  </span>
                ))}
              </p>
            )}
          </div>
        ))}
      </div>
      <div className="row modal-actions">
        <button
          className="primary"
          onClick={() => {
            onResolve(true);
            onClose();
          }}
        >
          {t('Přepsat SQL v {n} {mappings}', { n: changes.length, mappings: tp(changes.length, 'mappingu', 'mappinzích', 'mappinzích') })}
        </button>
        <button
          title={t('SQL zůstane, jak je, a upozornění zmizí')}
          onClick={() => {
            onResolve(false);
            onClose();
          }}
        >
          {t('Nepřepisovat')}
        </button>
        <button onClick={onClose}>{t('Později')}</button>
      </div>
    </Modal>
  );
}

const KIND_LABEL: Record<SearchKind, string> = { view: tx('Záložka'), table: tx('Tabulka'), column: tx('Sloupec'), mapping: tx('Mapping'), term: tx('Glosář'), area: tx('Oblast') };

/** "Go to anything": tables, columns, mappings, areas, glossary terms and tabs. */
export function SearchPalette({ model, views, commands, onPick, onReplace, onClose }: { model: Model; views: { id: string; label: string }[]; commands: Command[]; onPick: (hit: SearchHit) => void; onReplace: () => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const found = useMemo(() => searchModel(model, query, views, 40), [model, query, views]);
  /** What the list shows: the hits in the model and the commands whose label has every word of the query. */
  const hits = useMemo(() => {
    const words = normalizeText(query).trim().split(/\s+/).filter(Boolean);
    const matching = commands
      .filter((c) => words.every((w) => normalizeText(t(c.label)).includes(w)))
      .map((c) => ({ key: `command-${c.label}`, kind: t('Příkaz'), title: t(c.label), detail: c.keys ?? '', run: c.run }));
    const objects = found.map((h, i) => ({ key: `${h.kind}-${h.title}-${i}`, kind: t(KIND_LABEL[h.kind]), title: h.title, detail: h.detail, run: () => onPick(h) }));
    // Without a query the tabs come first; a query that names a command means the command.
    return words.length ? [...matching, ...objects] : [...objects, ...matching];
  }, [found, commands, query, onPick]);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const pick = (hit?: { run: () => void }) => {
    if (!hit) return;
    // A command may open another dialog; closing the search first would close that one instead.
    hit.run();
    onClose();
  };

  return (
    <Modal onClose={onClose}>
      <input
        className="search-input"
        autoFocus
        placeholder={t('Hledat tabulku, sloupec, mapping, pojem, záložku nebo příkaz…')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(hits.length - 1, a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(hits[active]);
          }
        }}
      />
      <div className="search-results" ref={list}>
        {hits.map((h, i) => (
          <button key={h.key} className={`search-hit ${i === active ? 'active' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => pick(h)}>
            <span className="kind">{h.kind}</span>
            <span className="title">{h.title}</span>
            <span className="detail">{h.detail}</span>
          </button>
        ))}
        {hits.length === 0 && <p className="muted small pad">{t('Nic nenalezeno.')}</p>}
      </div>
      <p className="muted small search-hint">
        {t('↑↓ výběr · Enter otevřít · Esc zavřít ·')}{' '}
        <button className="link plain" onClick={onReplace}>
          {t('Najít a nahradit… (Ctrl+H)')}
        </button>
      </p>
    </Modal>
  );
}

const SCOPES: { id: ReplaceScope; label: string; hint: string }[] = [
  { id: 'names', label: tx('Názvy tabulek a sloupců'), hint: tx('Anglické názvy; kódy se přegenerují z glosáře, pokud nejsou zadané ručně.') },
  { id: 'descriptions', label: tx('Popisy a poznámky'), hint: tx('Popisy tabulek, sloupců, mappingů a oblastí, poznámky pro tým.') },
  { id: 'sql', label: tx('Source SQL a výrazy'), hint: tx('Jen kód dotazu; řetězce a komentáře zůstanou.') },
];

/** Find and replace across the model, with every change listed before it is made. */
export function ReplaceDialog({ model, onApply, onClose }: { model: Model; onApply: (plan: ReplacePlan) => void; onClose: () => void }) {
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [scopes, setScopes] = useState<ReplaceScope[]>(['descriptions', 'sql']);
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const plan = useMemo(() => planReplace(model, { find, replace, scopes, matchCase, wholeWord }), [model, find, replace, scopes, matchCase, wholeWord]);

  return (
    <Modal title={t('Najít a nahradit v modelu')} onClose={onClose} wide>
      <div className="row import-options">
        <input className="grow-input" autoFocus placeholder={t('Najít')} value={find} onChange={(e) => setFind(e.target.value)} />
        <input className="grow-input" placeholder={t('Nahradit za')} value={replace} onChange={(e) => setReplace(e.target.value)} />
      </div>
      <div className="row import-options">
        {SCOPES.map((s) => (
          <label key={s.id} className="inline check" title={t(s.hint)}>
            <input type="checkbox" checked={scopes.includes(s.id)} onChange={(e) => setScopes(e.target.checked ? [...scopes, s.id] : scopes.filter((x) => x !== s.id))} /> {t(s.label)}
          </label>
        ))}
        <label className="inline check">
          <input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> {t('rozlišovat velikost písmen')}
        </label>
        <label className="inline check">
          <input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} /> {t('jen celá slova')}
        </label>
      </div>
      {find && plan.hits.length === 0 && <p className="muted">{t('Nic nenalezeno.')}</p>}
      {plan.hits.length > 0 && (
        <div className="change-list">
          <table className="grid compact">
            <thead>
              <tr>
                <th>{t('Kde')}</th>
                <th>{t('Změna')}</th>
              </tr>
            </thead>
            <tbody>
              {plan.hits.slice(0, 200).map((h, i) => (
                <tr key={i}>
                  <td className="small">{h.where}</td>
                  <td>{h.before.includes('\n') || h.before.length > 120 ? <DiffView before={h.before} after={h.after} /> : <span className="small replace-line"><del>{h.before}</del> → <ins>{h.after}</ins></span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {plan.hits.length > 200 && <p className="muted small">{t('…a dalších {n}.', { n: plan.hits.length - 200 })}</p>}
        </div>
      )}
      <div className="row modal-actions">
        <button
          className="primary"
          disabled={plan.hits.length === 0}
          onClick={() => {
            onApply(plan);
            onClose();
          }}
        >
          {t('Nahradit na {n} místech', { n: plan.hits.length })}
        </button>
        <button onClick={onClose}>{t('Zrušit')}</button>
        <span className="muted small">{t('Náhradu lze vrátit tlačítkem ↶.')}</span>
      </div>
    </Modal>
  );
}
