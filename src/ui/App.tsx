import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { AskHost, ask } from './ask.tsx';
import { draftIsCurrent } from '../core/draft.ts';
import type { SearchHit } from '../core/search.ts';
import { pendingSqlChanges, renameLabel } from '../core/sqlrewrite.ts';
import { MemoryStorage } from '../storage/memoryStorage.ts';
import { countIssues } from '../core/validate.ts';
import { pullRequestUrl } from '../core/git.ts';
import { LANGUAGES, locale, t, tp, tx, type Language } from '../core/i18n.ts';
import { AreasView } from './AreasView.tsx';
import { ChecksView } from './ChecksView.tsx';
import { ColumnsView } from './ColumnsView.tsx';
import { ChangesDialog, RenamesDialog, ReplaceDialog, SearchPalette } from './Dialogs.tsx';
import { DiagramView } from './DiagramView.tsx';
import { DocsView } from './DocsView.tsx';
import { MigrationView } from './MigrationView.tsx';
import { GlossaryView } from './GlossaryView.tsx';
import { MappingsView } from './MappingsView.tsx';
import { SettingsView, StandardsView } from './StandardsView.tsx';
import { useFlag, useLanguage, useTheme } from './prefs.ts';
import { useSidebarWidth } from './Resize.tsx';
import { fireCommand, type Command } from './commands.ts';
import { ShortcutsDialog, isTyping } from './shortcuts.tsx';
import { SqlView } from './SqlView.tsx';
import { EMPTY_TEST_SESSION, TestView } from './TestView.tsx';
import { TablesView } from './TablesView.tsx';
import { UpdateBanner } from './UpdateBanner.tsx';
import { BarSlot } from './ViewBar.tsx';
import { useModelStore } from './useModelStore.ts';
import { Welcome } from './Welcome.tsx';

type View = 'diagram' | 'tables' | 'columns' | 'mappings' | 'sql' | 'migration' | 'test' | 'docs' | 'checks' | 'areas' | 'glossary' | 'standards' | 'settings';

/** Every view with its full name (search, sub-tabs). */
const VIEWS: { id: View; label: string }[] = [
  { id: 'diagram', label: tx('Diagram') },
  { id: 'tables', label: tx('Tabulky') },
  { id: 'columns', label: tx('Sloupce') },
  { id: 'mappings', label: tx('Mappingy') },
  { id: 'sql', label: tx('Generované SQL') },
  { id: 'migration', label: tx('Porovnání verzí') },
  { id: 'test', label: tx('Test v DuckDB') },
  { id: 'docs', label: tx('Dokumentace') },
  { id: 'checks', label: tx('Kontrola') },
  { id: 'areas', label: tx('Oblasti') },
  { id: 'settings', label: tx('Nastavení modelu') },
  { id: 'glossary', label: tx('Glosář') },
  { id: 'standards', label: tx('Standardy') },
];

/** Top-level tabs; a tab with several views shows them as sub-tabs. */
const TABS: { label: string; views: View[] }[] = [
  { label: tx('Diagram'), views: ['diagram'] },
  { label: tx('Tabulky'), views: ['tables', 'columns'] },
  { label: tx('Mappingy'), views: ['mappings'] },
  { label: tx('Výstupy'), views: ['sql', 'migration', 'test', 'docs'] },
  { label: tx('Kontrola'), views: ['checks'] },
  { label: tx('Oblasti'), views: ['areas'] },
  { label: tx('Nastavení'), views: ['settings', 'glossary', 'standards'] },
];

/** Where the user is: the view and what is selected in the two list views. */
interface Location {
  view: View;
  table?: string;
  mapping?: string;
}

/** Two locations that look the same on screen are one step of the navigation history. */
const sameScreen = (a: Location, b: Location) => a.view === b.view && (a.view !== 'tables' || a.table === b.table) && (a.view !== 'mappings' || a.mapping === b.mapping);

const DISK_KIND = { changed: tx('změněný'), removed: tx('smazaný'), added: tx('nový') } as const;

const START: { at: Location; back: Location[]; forward: Location[] } = { at: { view: 'diagram' }, back: [], forward: [] };

export function App() {
  const store = useModelStore();
  const { session, model, dirtyFiles, issues, busy } = store;
  const [nav, setNav] = useState(START);
  const { view, table: selected, mapping: selectedMapping } = nav.at;
  /** Moves to another view or selection; what was on screen goes to the history for the Back button. */
  const go = useCallback((patch: Partial<Location>) => {
    setNav((n) => {
      const at = { ...n.at, ...patch };
      if (sameScreen(at, n.at)) return { ...n, at };
      return { at, back: [...n.back, n.at].slice(-60), forward: [] };
    });
  }, []);
  const goBack = useCallback(() => setNav((n) => (n.back.length ? { at: n.back[n.back.length - 1], back: n.back.slice(0, -1), forward: [...n.forward, n.at] } : n)), []);
  const goForward = useCallback(() => setNav((n) => (n.forward.length ? { at: n.forward[n.forward.length - 1], forward: n.forward.slice(0, -1), back: [...n.back, n.at] } : n)), []);
  const setView = (v: View) => go({ view: v });
  const setSelected = (uid?: string) => go({ table: uid });
  const setSelectedMapping = (uid?: string) => go({ mapping: uid });
  /** The view each tab with sub-tabs was last on. */
  const [lastView, setLastView] = useState<Partial<Record<string, View>>>({});
  const tab = TABS.find((t) => t.views.includes(view)) ?? TABS[0];
  const [testSession, setTestSession] = useState(EMPTY_TEST_SESSION);
  const [dialog, setDialog] = useState<'changes' | 'search' | 'renames' | 'replace' | 'shortcuts'>();
  /** Glossary filter set by the search; changing it remounts the glossary view. */
  const [glossaryQuery, setGlossaryQuery] = useState('');
  /** Code of the column the Columns view was opened for from a table. */
  const [columnQuery, setColumnQuery] = useState('');
  const [error, setError] = useState<string>();
  const [theme, setTheme] = useTheme();
  const [offerPullRequest] = useFlag('pullRequests');
  // More room for the work itself: the list on the left and the top bar can be put away.
  const [hideSide, setHideSide] = useFlag('hideSidebar');
  const [hideTop, setHideTop] = useFlag('hideTopbar');
  const [sideWidth] = useSidebarWidth();
  // Reading the language here re-renders the whole application when it changes.
  const [language, setLanguage] = useLanguage();
  const isDemo = session?.storage instanceof MemoryStorage;
  const dirty = dirtyFiles.length > 0 && !isDemo;

  const report = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  /** Where the views put their controls (see `ViewBar`). */
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null);
  // The top bar and the view bar stay on screen; what sticks under them needs to know their height.
  const topbar = useRef<HTMLElement>(null);
  const viewBar = useRef<HTMLDivElement>(null);
  const opened = !!session;
  useLayoutEffect(() => {
    const measure = () => {
      document.documentElement.style.setProperty('--top-h', `${topbar.current?.offsetHeight ?? 0}px`);
      document.documentElement.style.setProperty('--bar-h', `${viewBar.current?.offsetHeight ?? 0}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const el of [topbar.current, viewBar.current]) if (el) observer.observe(el);
    return () => observer.disconnect();
  }, [opened, hideTop]);

  // The browser tab names the model and shows that it has unsaved changes.
  const modelName = model?.manifest.name;
  useEffect(() => {
    document.title = modelName ? `${dirty ? '● ' : ''}${modelName} – DWH Studio` : 'DWH Studio';
  }, [modelName, dirty]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && session && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !(e.target as Element | null)?.closest?.('input, textarea, select, .cm-editor')) {
        e.preventDefault();
        if (e.key === 'ArrowLeft') goBack();
        else goForward();
        return;
      }
      if (session && !e.ctrlKey && !e.metaKey && !document.querySelector('.modal-backdrop, .ask-dialog')) {
        const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
        if (e.altKey && digit && TABS[Number(digit) - 1]) {
          e.preventDefault();
          const target = TABS[Number(digit) - 1];
          if (target !== tab) setView(lastView[target.label] ?? target.views[0]);
          return;
        }
        if (e.altKey && (e.code === 'KeyB' || e.code === 'KeyH')) {
          e.preventDefault();
          if (e.code === 'KeyB') setHideSide(!hideSide);
          else setHideTop(!hideTop);
          return;
        }
        if (!e.altKey && (e.key === 'F1' || (e.key === '?' && !isTyping(e)))) {
          e.preventDefault();
          setDialog('shortcuts');
          return;
        }
        if (!e.altKey && e.key === '/' && !isTyping(e)) {
          const field = document.querySelector<HTMLInputElement>('.view-bar input:not([type=checkbox])');
          if (field) {
            e.preventDefault();
            field.focus();
            field.select();
          }
          return;
        }
      }
      if (!(e.ctrlKey || e.metaKey) || !session) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        if (dirty) saveModel();
      } else if (key === 'k') {
        e.preventDefault();
        setDialog((d) => (d === 'search' ? undefined : 'search'));
      } else if (key === 'h') {
        e.preventDefault();
        setDialog('replace');
      } else if (key === 'z' || key === 'y') {
        // Editors with their own undo (SQL) and fields that are not part of the model yet keep the browser's undo.
        if ((e.target as Element | null)?.closest?.('.cm-editor, .form-panel, .view-bar, .quick-term, .add-row, .modal')) return;
        e.preventDefault();
        if (key === 'y' || e.shiftKey) store.redo();
        else store.undo();
      }
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [dirty, store, session, goBack, goForward, tab, lastView, hideSide, hideTop, setHideSide, setHideTop]);

  /** Saves; when files changed on disk meanwhile, asks before overwriting them. */
  const saveModel = useCallback(() => {
    store
      .save()
      .then(async (changes) => {
        if (changes.length === 0) return;
        const list = changes.slice(0, 8).map((c) => `  ${c.path} (${t(DISK_KIND[c.kind])})`).join('\n');
        const more = changes.length > 8 ? `\n  ${t('…a dalších {n}', { n: changes.length - 8 })}` : '';
        const question = t('Ve složce se mezitím změnily soubory modelu:\n{list}\n\nUložením je přepíšete svou verzí (nové soubory zůstanou). Uložit přesto?', { list: list + more });
        if (await ask.confirm(question, { ok: t('Uložit přesto') })) return store.save(true);
      })
      .catch(report);
  }, [store]);

  // Coming back to the app (from git, from an editor) is the moment files may have changed under it.
  useEffect(() => {
    const onFocus = () => void store.checkDisk().catch(() => undefined);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [store]);

  const counts = countIssues(issues);
  const pullRequest = pullRequestUrl(session?.remote, session?.branch);
  const renames = session?.renames ?? [];
  /** Mappings whose Source SQL still uses the old names of renamed tables or columns. */
  const staleSql = useMemo(() => (model && renames.length ? pendingSqlChanges(model, renames) : []), [model, renames]);

  const openHit = (hit: SearchHit) => {
    if (!model) return;
    if (hit.kind === 'view') setView(hit.target as View);
    else if (hit.kind === 'table' || hit.kind === 'column') {
      go({ table: model.tables.find((t) => t.code === hit.table)?.uid, view: 'tables' });
    } else if (hit.kind === 'mapping') {
      go({ mapping: model.mappings.find((m) => m.id === hit.target)?.uid, view: 'mappings' });
    } else if (hit.kind === 'area') setView('areas');
    else {
      setGlossaryQuery(hit.target ?? '');
      setView('glossary');
    }
  };
  /** Actions the search (Ctrl+K) offers next to the objects of the model. */
  const viewCommand = (target: View, id: string) => () => {
    setView(target);
    fireCommand(id);
  };
  const commands: Command[] = [
    { label: tx('Nová tabulka'), keys: 'Alt+N', run: viewCommand('tables', 'new-table') },
    { label: tx('Import tabulek (Excel, DDL, seznam sloupců)'), keys: 'Alt+I', run: viewCommand('tables', 'import-tables') },
    { label: tx('Nový mapping'), keys: 'Alt+N', run: viewCommand('mappings', 'new-mapping') },
    { label: tx('Přizpůsobit diagram oknu'), keys: '0', run: viewCommand('diagram', 'fit-diagram') },
    ...(dirty ? [{ label: tx('Uložit model'), keys: 'Ctrl+S', run: saveModel }] : []),
    ...(dirtyFiles.length > 0 ? [{ label: tx('Zobrazit neuložené změny'), run: () => setDialog('changes') }] : []),
    { label: tx('Najít a nahradit'), keys: 'Ctrl+H', run: () => setDialog('replace') },
    ...(session?.past.length ? [{ label: tx('Vrátit poslední krok'), keys: 'Ctrl+Z', run: store.undo }] : []),
    ...(session?.future.length ? [{ label: tx('Zopakovat vrácený krok'), keys: 'Ctrl+Shift+Z', run: store.redo }] : []),
    { label: hideSide ? tx('Zobrazit seznam vlevo') : tx('Skrýt seznam vlevo'), keys: 'Alt+B', run: () => setHideSide(!hideSide) },
    { label: hideTop ? tx('Zobrazit horní lištu') : tx('Skrýt horní lištu'), keys: 'Alt+H', run: () => setHideTop(!hideTop) },
    { label: theme === 'dark' ? tx('Přepnout na světlý režim') : tx('Přepnout na tmavý režim'), run: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
    { label: tx('Klávesové zkratky'), keys: 'F1', run: () => setDialog('shortcuts') },
  ];
  const themeButton = (
    <button className="theme-toggle" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} title={theme === 'dark' ? t('Přepnout na světlý režim') : t('Přepnout na tmavý režim')}>
      {theme === 'dark' ? '☀' : '☾'}
    </button>
  );
  const languageSelect = (
    <select className="language-select" value={language} onChange={(e) => setLanguage(e.target.value as Language)} title={t('Jazyk aplikace')}>
      {LANGUAGES.map((l) => (
        <option key={l.id} value={l.id} title={l.label}>
          {l.code}
        </option>
      ))}
    </select>
  );

  return (
    <div className={`app${hideSide ? ' no-sidebar' : ''}`} style={{ '--side-w': `${sideWidth}px` } as CSSProperties}>
      <UpdateBanner />
      <AskHost />
      {error && (
        <div className="error-bar">
          {error} <button onClick={() => setError(undefined)}>×</button>
        </div>
      )}
      {!session || !model ? (
        <>
          <div className="welcome-tools">
            {languageSelect}
            {themeButton}
          </div>
          <Welcome store={store} onError={report} />
        </>
      ) : (
        <>
          {hideTop ? (
          <header className="topbar-min" ref={topbar}>
            <button onClick={() => setHideTop(false)} title={t('Zobrazit horní lištu (Alt+H)')}>
              ▾ {model.manifest.name} · {t(tab.label)}
              {dirty && ` · ● ${t('Změny ({n})', { n: dirtyFiles.length })}`}
            </button>
          </header>
          ) : (
          <header className="topbar" ref={topbar}>
            <span className="nav-buttons">
              <button className={hideSide ? 'side-toggle off' : 'side-toggle'} onClick={() => setHideSide(!hideSide)} title={hideSide ? t('Zobrazit seznam vlevo (Alt+B)') : t('Skrýt seznam vlevo (Alt+B)')}>
                ☰
              </button>
              <button disabled={!nav.back.length} onClick={goBack} title={t('Zpět na předchozí pohled (Alt+←)')}>
                ←
              </button>
              <button disabled={!nav.forward.length} onClick={goForward} title={t('Vpřed (Alt+→)')}>
                →
              </button>
            </span>
            <div className="brand">DWH Studio</div>
            <div className="model-name" title={`${model.manifest.name} · ${t(session.storage.label)}`}>
              {model.manifest.name}
              <span className="muted small"> · {t(session.storage.label)}</span>
            </div>
            {session.branch && (
              <span className="branch" title={t('Větev gitu ve složce modelu. Přepnete ji v gitu (například ve VS Code); aplikace si změny všimne po návratu do okna.')}>
                ⎇ {session.branch}
              </span>
            )}
            {offerPullRequest && pullRequest && (
              <a
                className="pull-request"
                href={pullRequest}
                target="_blank"
                rel="noopener noreferrer"
                title={t('Otevře v prohlížeči stránku, která z větve {branch} založí pull request. Větev musí být nejdřív commitnutá a pushnutá (například ve VS Code).', { branch: session.branch ?? '' })}
              >
                {t('Pull request')} ↗
              </a>
            )}
            <nav className="tabs">
              {TABS.map((tabItem) => (
                <button key={tabItem.label} className={tabItem === tab ? 'active' : ''} onClick={() => tabItem !== tab && setView(lastView[tabItem.label] ?? tabItem.views[0])}>
                  {t(tabItem.label)}
                </button>
              ))}
            </nav>
            <div className="spacer" />
            <button className="search-button" onClick={() => setDialog('search')} title={t('Hledat v modelu (Ctrl+K)')}>
              {t('Hledat')} <kbd>Ctrl K</kbd>
            </button>
            <button className="issue-summary" onClick={() => setView('checks')} title={t('Otevřít kontrolu modelu')}>
              {counts.error > 0 && (
                <span className="badge err">
                  {counts.error} {tp(counts.error, 'chyba', 'chyby', 'chyb')}
                </span>
              )}
              {counts.warning > 0 && (
                <span className="badge warn">
                  {counts.warning} {t('varování')}
                </span>
              )}
              {counts.info > 0 && (
                <span className="badge info">
                  {counts.info} {t('doporučení')}
                </span>
              )}
            </button>
            <button className="shortcuts-button" onClick={() => setDialog('shortcuts')} title={t('Klávesové zkratky (? nebo F1)')}>
              ?
            </button>
            {languageSelect}
            {themeButton}
            <button className="top-toggle" onClick={() => setHideTop(true)} title={t('Skrýt horní lištu (Alt+H)')}>
              ▴
            </button>
            <span className="undo-buttons">
              <button disabled={!session.past.length} onClick={store.undo} title={t('Zpět (Ctrl+Z) · {n} kroků', { n: session.past.length })}>
                ↶
              </button>
              <button disabled={!session.future.length} onClick={store.redo} title={t('Znovu (Ctrl+Shift+Z) · {n} kroků', { n: session.future.length })}>
                ↷
              </button>
            </span>
            {dirtyFiles.length > 0 && (
              <button onClick={() => setDialog('changes')} title={t('Zobrazit, co se uložením změní v souborech modelu')}>
                {t('Změny ({n})', { n: dirtyFiles.length })}
              </button>
            )}
            {isDemo ? (
              <span className="muted small">{t('Demo – změny se neukládají')}</span>
            ) : (
              <>
                <button
                  onClick={async () => {
                    if (!dirty || (await ask.confirm(t('Zahodit neuložené změny a načíst model znovu ze složky?'), { ok: t('Zahodit a načíst'), danger: true }))) store.reload().catch(report);
                  }}
                  title={t('Načíst model znovu ze složky (např. po přepnutí větve v gitu)')}
                >
                  {t('Znovu načíst')}
                </button>
                <button className="primary" disabled={!dirty || busy} onClick={saveModel} title={dirtyFiles.join('\n')}>
                  {dirty ? t('Uložit ({n})', { n: dirtyFiles.length }) : t('Uloženo')}
                </button>
              </>
            )}
            <button
              onClick={async () => {
                if (!dirty || (await ask.confirm(t('Model má neuložené změny. Opravdu zavřít?'), { ok: t('Zavřít bez uložení'), danger: true }))) {
                  store.close();
                  setNav(START);
                  setTestSession(EMPTY_TEST_SESSION);
                }
              }}
            >
              {t('Zavřít')}
            </button>
          </header>
          )}
          {session.disk && (
            <div className="rename-banner">
              <span>
                {t('Ve složce se změnily soubory modelu ({n}): {files}. Například po přepnutí větve nebo úpravě v jiném editoru.', {
                  n: session.disk.length,
                  files: session.disk.slice(0, 4).map((c) => c.path).join(', ') + (session.disk.length > 4 ? '…' : ''),
                })}
              </span>
              <button
                className="primary"
                onClick={async () => {
                  if (!dirty || (await ask.confirm(t('Načtením ze složky zahodíte své neuložené změny. Pokračovat?'), { ok: t('Zahodit a načíst'), danger: true }))) store.reload().catch(report);
                }}
              >
                {t('Načíst ze složky')}
              </button>
              <span className="small">{t('Uložením je přepíšete svou verzí.')}</span>
            </div>
          )}
          {session.recovery && (
            <div className="rename-banner">
              <span>
                {t('V prohlížeči zůstala neuložená práce na tomto modelu z {when}.', { when: new Date(session.recovery.savedAt).toLocaleString(locale()) })}
                {!draftIsCurrent(session.recovery, session.snapshot) && ` ${t('Model ve složce se od té doby změnil (například přepnutím větve), obnovení ho přepíše stavem ze zálohy.')}`}
              </span>
              <button className="primary" onClick={() => store.resolveRecovery(true).catch(report)} title={t('Načte zálohu jako neuložené změny; krok lze vrátit tlačítkem Zpět')}>
                {t('Obnovit')}
              </button>
              <button onClick={() => store.resolveRecovery(false).catch(report)}>{t('Zahodit zálohu')}</button>
            </div>
          )}
          {staleSql.length > 0 && (
            <div className="rename-banner">
              <span>
                {t('Po přejmenování ({renames}) odkazuje Source SQL {n} {mappings} na staré názvy.', {
                  renames: renames.slice(0, 3).map(renameLabel).join(', ') + (renames.length > 3 ? t(' a dalších {n}', { n: renames.length - 3 }) : ''),
                  n: staleSql.length,
                  mappings: tp(staleSql.length, 'mappingu', 'mappingů', 'mappingů'),
                })}
              </span>
              <button className="primary" onClick={() => setDialog('renames')}>
                {t('Zobrazit a přepsat SQL')}
              </button>
              <button onClick={() => store.resolveRenames(false)} title={t('SQL zůstane, jak je')}>
                {t('Nepřepisovat')}
              </button>
            </div>
          )}
          {dialog === 'shortcuts' && <ShortcutsDialog onClose={() => setDialog(undefined)} />}
          {dialog === 'changes' && (
            <ChangesDialog model={model} snapshot={session.snapshot} canSave={!isDemo} onSave={saveModel} onClose={() => setDialog(undefined)} />
          )}
          {dialog === 'renames' && <RenamesDialog model={model} renames={renames} onResolve={store.resolveRenames} onClose={() => setDialog(undefined)} />}
          {dialog === 'search' && <SearchPalette model={model} views={VIEWS} commands={commands} onPick={openHit} onReplace={() => setDialog('replace')} onClose={() => setDialog((d) => (d === 'search' ? undefined : d))} />}
          {dialog === 'replace' && <ReplaceDialog model={model} onApply={(plan) => store.actions.updateTables(plan.tables, plan.mappings, plan.areas)} onClose={() => setDialog(undefined)} />}
          {/* The bar of the view: its sub-tabs and, behind them, the controls the view puts there. */}
          <div className="view-bar" ref={viewBar}>
            {tab.views.length > 1 && (
              <nav className="subtabs">
                {tab.views.map((v) => (
                  <button
                    key={v}
                    className={v === view ? 'active' : ''}
                    onClick={() => {
                      setLastView((l) => ({ ...l, [tab.label]: v }));
                      setView(v);
                    }}
                  >
                    {t(VIEWS.find((x) => x.id === v)?.label ?? '')}
                  </button>
                ))}
              </nav>
            )}
            <div className="bar-slot" ref={setBarSlot} />
          </div>
          <BarSlot.Provider value={barSlot}>
          <main className="main">
            {view === 'diagram' && (
              <DiagramView
                model={model}
                store={store}
                issues={issues}
                onOpenTable={(uid) => {
                  go({ table: uid, view: 'tables' });
                }}
                onOpenMapping={(uid) => {
                  go({ mapping: uid, view: 'mappings' });
                }}
              />
            )}
            {view === 'tables' && (
              <TablesView
                model={model}
                store={store}
                issues={issues}
                selected={selected}
                onSelect={setSelected}
                onOpenMapping={(uid) => {
                  go({ mapping: uid, view: 'mappings' });
                }}
                onOpenColumn={(code) => {
                  setColumnQuery(code);
                  setView('columns');
                }}
              />
            )}
            {view === 'columns' && <ColumnsView key={columnQuery} model={model} store={store} initialQuery={columnQuery} onOpenTable={(uid) => go({ table: uid, view: 'tables' })} />}
            {view === 'mappings' && (
              <MappingsView
                model={model}
                store={store}
                issues={issues}
                selected={selectedMapping}
                onSelect={setSelectedMapping}
                onOpenTable={(uid) => {
                  go({ table: uid, view: 'tables' });
                }}
              />
            )}
            {view === 'sql' && <SqlView model={model} storage={isDemo ? undefined : session.storage} />}
            {view === 'migration' && <MigrationView model={model} saved={session.saved} />}
            {view === 'docs' && <DocsView model={model} />}
            {view === 'test' && <TestView model={model} store={store} session={testSession} onSession={setTestSession} />}
            {view === 'checks' && (
              <ChecksView
                model={model}
                store={store}
                issues={issues}
                onOpenTable={(code) => {
                  go({ table: model.tables.find((t) => t.code === code)?.uid, view: 'tables' });
                }}
                onOpenMapping={(id) => {
                  go({ mapping: model.mappings.find((m) => m.id === id)?.uid, view: 'mappings' });
                }}
              />
            )}
            {view === 'areas' && (
              <AreasView
                model={model}
                store={store}
                onOpenTable={(uid) => {
                  go({ table: uid, view: 'tables' });
                }}
              />
            )}
            {view === 'glossary' && <GlossaryView key={glossaryQuery} model={model} store={store} initialQuery={glossaryQuery} />}
            {view === 'standards' && <StandardsView model={model} store={store} />}
            {view === 'settings' && <SettingsView model={model} store={store} />}
          </main>
          </BarSlot.Provider>
        </>
      )}
    </div>
  );
}
