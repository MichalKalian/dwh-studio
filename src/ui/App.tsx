import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AskHost, ask } from './ask.tsx';
import { draftIsCurrent } from '../core/draft.ts';
import type { SearchHit } from '../core/search.ts';
import { pendingSqlChanges, renameLabel } from '../core/sqlrewrite.ts';
import { MemoryStorage } from '../storage/memoryStorage.ts';
import { countIssues } from '../core/validate.ts';
import { AreasView } from './AreasView.tsx';
import { ChecksView } from './ChecksView.tsx';
import { ChangesDialog, RenamesDialog, ReplaceDialog, SearchPalette } from './Dialogs.tsx';
import { DiagramView } from './DiagramView.tsx';
import { DocsView } from './DocsView.tsx';
import { MigrationView } from './MigrationView.tsx';
import { GlossaryView } from './GlossaryView.tsx';
import { MappingsView } from './MappingsView.tsx';
import { SettingsView, StandardsView } from './StandardsView.tsx';
import { useTheme } from './prefs.ts';
import { SqlView } from './SqlView.tsx';
import { EMPTY_TEST_SESSION, TestView } from './TestView.tsx';
import { TablesView } from './TablesView.tsx';
import { UpdateBanner } from './UpdateBanner.tsx';
import { BarSlot } from './ViewBar.tsx';
import { useModelStore } from './useModelStore.ts';
import { Welcome } from './Welcome.tsx';

type View = 'diagram' | 'tables' | 'mappings' | 'sql' | 'migration' | 'test' | 'docs' | 'checks' | 'areas' | 'glossary' | 'standards' | 'settings';

/** Every view with its full name (search, sub-tabs). */
const VIEWS: { id: View; label: string }[] = [
  { id: 'diagram', label: 'Diagram' },
  { id: 'tables', label: 'Tabulky' },
  { id: 'mappings', label: 'Mappingy' },
  { id: 'sql', label: 'Generované SQL' },
  { id: 'migration', label: 'Porovnání verzí' },
  { id: 'test', label: 'Test v DuckDB' },
  { id: 'docs', label: 'Dokumentace' },
  { id: 'checks', label: 'Kontrola' },
  { id: 'areas', label: 'Oblasti' },
  { id: 'settings', label: 'Nastavení modelu' },
  { id: 'glossary', label: 'Glosář' },
  { id: 'standards', label: 'Standardy' },
];

/** Top-level tabs; a tab with several views shows them as sub-tabs. */
const TABS: { label: string; views: View[] }[] = [
  { label: 'Diagram', views: ['diagram'] },
  { label: 'Tabulky', views: ['tables'] },
  { label: 'Mappingy', views: ['mappings'] },
  { label: 'Výstupy', views: ['sql', 'migration', 'test', 'docs'] },
  { label: 'Kontrola', views: ['checks'] },
  { label: 'Oblasti', views: ['areas'] },
  { label: 'Nastavení', views: ['settings', 'glossary', 'standards'] },
];

/** Where the user is: the view and what is selected in the two list views. */
interface Location {
  view: View;
  table?: string;
  mapping?: string;
}

/** Two locations that look the same on screen are one step of the navigation history. */
const sameScreen = (a: Location, b: Location) => a.view === b.view && (a.view !== 'tables' || a.table === b.table) && (a.view !== 'mappings' || a.mapping === b.mapping);

const DISK_KIND = { changed: 'změněný', removed: 'smazaný', added: 'nový' } as const;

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
  const [dialog, setDialog] = useState<'changes' | 'search' | 'renames' | 'replace'>();
  /** Glossary filter set by the search; changing it remounts the glossary view. */
  const [glossaryQuery, setGlossaryQuery] = useState('');
  const [error, setError] = useState<string>();
  const [theme, setTheme] = useTheme();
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
  }, [opened]);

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
  }, [dirty, store, session, goBack, goForward]);

  /** Saves; when files changed on disk meanwhile, asks before overwriting them. */
  const saveModel = useCallback(() => {
    store
      .save()
      .then(async (changes) => {
        if (changes.length === 0) return;
        const list = changes.slice(0, 8).map((c) => `  ${c.path} (${DISK_KIND[c.kind]})`).join('\n');
        const more = changes.length > 8 ? `\n  …a dalších ${changes.length - 8}` : '';
        if (await ask.confirm(`Ve složce se mezitím změnily soubory modelu:\n${list}${more}\n\nUložením je přepíšete svou verzí (nové soubory zůstanou). Uložit přesto?`, { ok: 'Uložit přesto' })) return store.save(true);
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
  const themeButton = (
    <button className="theme-toggle" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} title={theme === 'dark' ? 'Přepnout na světlý režim' : 'Přepnout na tmavý režim'}>
      {theme === 'dark' ? '☀' : '☾'}
    </button>
  );

  return (
    <div className="app">
      <UpdateBanner />
      <AskHost />
      {error && (
        <div className="error-bar">
          {error} <button onClick={() => setError(undefined)}>×</button>
        </div>
      )}
      {!session || !model ? (
        <>
          <div className="welcome-tools">{themeButton}</div>
          <Welcome store={store} onError={report} />
        </>
      ) : (
        <>
          <header className="topbar" ref={topbar}>
            <span className="nav-buttons">
              <button disabled={!nav.back.length} onClick={goBack} title="Zpět na předchozí pohled (Alt+←)">
                ←
              </button>
              <button disabled={!nav.forward.length} onClick={goForward} title="Vpřed (Alt+→)">
                →
              </button>
            </span>
            <div className="brand">DWH Studio</div>
            <div className="model-name" title={`${model.manifest.name} · ${session.storage.label}`}>
              {model.manifest.name}
              <span className="muted small"> · {session.storage.label}</span>
            </div>
            {session.branch && (
              <span className="branch" title="Větev gitu ve složce modelu. Přepnete ji v gitu (například ve VS Code); aplikace si změny všimne po návratu do okna.">
                ⎇ {session.branch}
              </span>
            )}
            <nav className="tabs">
              {TABS.map((t) => (
                <button key={t.label} className={t === tab ? 'active' : ''} onClick={() => t !== tab && setView(lastView[t.label] ?? t.views[0])}>
                  {t.label}
                </button>
              ))}
            </nav>
            <div className="spacer" />
            <button className="search-button" onClick={() => setDialog('search')} title="Hledat v modelu (Ctrl+K)">
              Hledat <kbd>Ctrl K</kbd>
            </button>
            <button className="issue-summary" onClick={() => setView('checks')} title="Otevřít kontrolu modelu">
              {counts.error > 0 && <span className="badge err">{counts.error} chyb</span>}
              {counts.warning > 0 && <span className="badge warn">{counts.warning} varování</span>}
              {counts.info > 0 && <span className="badge info">{counts.info} doporučení</span>}
            </button>
            {themeButton}
            <span className="undo-buttons">
              <button disabled={!session.past.length} onClick={store.undo} title={`Zpět (Ctrl+Z) · ${session.past.length} kroků`}>
                ↶
              </button>
              <button disabled={!session.future.length} onClick={store.redo} title={`Znovu (Ctrl+Shift+Z) · ${session.future.length} kroků`}>
                ↷
              </button>
            </span>
            {dirtyFiles.length > 0 && (
              <button onClick={() => setDialog('changes')} title="Zobrazit, co se uložením změní v souborech modelu">
                Změny ({dirtyFiles.length})
              </button>
            )}
            {isDemo ? (
              <span className="muted small">Demo – změny se neukládají</span>
            ) : (
              <>
                <button
                  onClick={async () => {
                    if (!dirty || (await ask.confirm('Zahodit neuložené změny a načíst model znovu ze složky?', { ok: 'Zahodit a načíst', danger: true }))) store.reload().catch(report);
                  }}
                  title="Načíst model znovu ze složky (např. po přepnutí větve v gitu)"
                >
                  Znovu načíst
                </button>
                <button className="primary" disabled={!dirty || busy} onClick={saveModel} title={dirtyFiles.join('\n')}>
                  {dirty ? `Uložit (${dirtyFiles.length})` : 'Uloženo'}
                </button>
              </>
            )}
            <button
              onClick={async () => {
                if (!dirty || (await ask.confirm('Model má neuložené změny. Opravdu zavřít?', { ok: 'Zavřít bez uložení', danger: true }))) {
                  store.close();
                  setNav(START);
                  setTestSession(EMPTY_TEST_SESSION);
                }
              }}
            >
              Zavřít
            </button>
          </header>
          {session.disk && (
            <div className="rename-banner">
              <span>
                Ve složce se změnily soubory modelu ({session.disk.length}): {session.disk.slice(0, 4).map((c) => c.path).join(', ')}
                {session.disk.length > 4 ? '…' : ''}. Například po přepnutí větve nebo úpravě v jiném editoru.
              </span>
              <button
                className="primary"
                onClick={async () => {
                  if (!dirty || (await ask.confirm('Načtením ze složky zahodíte své neuložené změny. Pokračovat?', { ok: 'Zahodit a načíst', danger: true }))) store.reload().catch(report);
                }}
              >
                Načíst ze složky
              </button>
              <span className="small">Uložením je přepíšete svou verzí.</span>
            </div>
          )}
          {session.recovery && (
            <div className="rename-banner">
              <span>
                V prohlížeči zůstala neuložená práce na tomto modelu z {new Date(session.recovery.savedAt).toLocaleString('cs-CZ')}.
                {!draftIsCurrent(session.recovery, session.snapshot) && ' Model ve složce se od té doby změnil (například přepnutím větve), obnovení ho přepíše stavem ze zálohy.'}
              </span>
              <button className="primary" onClick={() => store.resolveRecovery(true).catch(report)} title="Načte zálohu jako neuložené změny; krok lze vrátit tlačítkem Zpět">
                Obnovit
              </button>
              <button onClick={() => store.resolveRecovery(false).catch(report)}>Zahodit zálohu</button>
            </div>
          )}
          {staleSql.length > 0 && (
            <div className="rename-banner">
              <span>
                Po přejmenování ({renames.slice(0, 3).map(renameLabel).join(', ')}
                {renames.length > 3 ? ` a dalších ${renames.length - 3}` : ''}) odkazuje Source SQL {staleSql.length}{' '}
                {staleSql.length === 1 ? 'mappingu' : 'mappingů'} na staré názvy.
              </span>
              <button className="primary" onClick={() => setDialog('renames')}>
                Zobrazit a přepsat SQL
              </button>
              <button onClick={() => store.resolveRenames(false)} title="SQL zůstane, jak je">
                Nepřepisovat
              </button>
            </div>
          )}
          {dialog === 'changes' && (
            <ChangesDialog model={model} snapshot={session.snapshot} canSave={!isDemo} onSave={saveModel} onClose={() => setDialog(undefined)} />
          )}
          {dialog === 'renames' && <RenamesDialog model={model} renames={renames} onResolve={store.resolveRenames} onClose={() => setDialog(undefined)} />}
          {dialog === 'search' && <SearchPalette model={model} views={VIEWS} onPick={openHit} onReplace={() => setDialog('replace')} onClose={() => setDialog((d) => (d === 'search' ? undefined : d))} />}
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
                    {VIEWS.find((x) => x.id === v)?.label}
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
              />
            )}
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
