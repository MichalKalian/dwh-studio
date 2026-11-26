import { useEffect, useMemo, useState } from 'react';
import type { SearchHit } from '../core/search.ts';
import { pendingSqlChanges, renameLabel } from '../core/sqlrewrite.ts';
import { MemoryStorage } from '../storage/memoryStorage.ts';
import { countIssues } from '../core/validate.ts';
import { AreasView } from './AreasView.tsx';
import { ChecksView } from './ChecksView.tsx';
import { ChangesDialog, RenamesDialog, SearchPalette } from './Dialogs.tsx';
import { DiagramView } from './DiagramView.tsx';
import { GlossaryView } from './GlossaryView.tsx';
import { MappingsView } from './MappingsView.tsx';
import { SettingsView, StandardsView } from './StandardsView.tsx';
import { useTheme } from './prefs.ts';
import { SqlView } from './SqlView.tsx';
import { EMPTY_TEST_SESSION, TestView } from './TestView.tsx';
import { TablesView } from './TablesView.tsx';
import { UpdateBanner } from './UpdateBanner.tsx';
import { useModelStore } from './useModelStore.ts';
import { Welcome } from './Welcome.tsx';

type View = 'diagram' | 'tables' | 'mappings' | 'sql' | 'test' | 'checks' | 'areas' | 'glossary' | 'standards' | 'settings';

const VIEWS: { id: View; label: string }[] = [
  { id: 'diagram', label: 'Diagram' },
  { id: 'tables', label: 'Tabulky' },
  { id: 'mappings', label: 'Mappingy' },
  { id: 'sql', label: 'SQL' },
  { id: 'test', label: 'Test' },
  { id: 'checks', label: 'Kontrola' },
  { id: 'areas', label: 'Oblasti' },
  { id: 'glossary', label: 'Glosář' },
  { id: 'standards', label: 'Standardy' },
  { id: 'settings', label: 'Nastavení' },
];

export function App() {
  const store = useModelStore();
  const { session, model, dirtyFiles, issues, busy } = store;
  const [view, setView] = useState<View>('diagram');
  const [selected, setSelected] = useState<string>();
  const [selectedMapping, setSelectedMapping] = useState<string>();
  const [testSession, setTestSession] = useState(EMPTY_TEST_SESSION);
  const [dialog, setDialog] = useState<'changes' | 'search' | 'renames'>();
  /** Glossary filter set by the search; changing it remounts the glossary view. */
  const [glossaryQuery, setGlossaryQuery] = useState('');
  const [error, setError] = useState<string>();
  const [theme, setTheme] = useTheme();
  const isDemo = session?.storage instanceof MemoryStorage;
  const dirty = dirtyFiles.length > 0 && !isDemo;

  const report = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !session) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        if (dirty) store.save().catch(report);
      } else if (key === 'k') {
        e.preventDefault();
        setDialog((d) => (d === 'search' ? undefined : 'search'));
      } else if (key === 'z' || key === 'y') {
        // Editors with their own undo (SQL) and fields that are not part of the model yet keep the browser's undo.
        if ((e.target as Element | null)?.closest?.('.cm-editor, .form-panel, .new-table, .sidebar-tools, .quick-term, .add-row, .diagram-toolbar, .modal')) return;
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
  }, [dirty, store, session]);

  const counts = countIssues(issues);
  const renames = session?.renames ?? [];
  /** Mappings whose Source SQL still uses the old names of renamed tables or columns. */
  const staleSql = useMemo(() => (model && renames.length ? pendingSqlChanges(model, renames) : []), [model, renames]);

  const openHit = (hit: SearchHit) => {
    if (!model) return;
    if (hit.kind === 'view') setView(hit.target as View);
    else if (hit.kind === 'table' || hit.kind === 'column') {
      setSelected(model.tables.find((t) => t.code === hit.table)?.uid);
      setView('tables');
    } else if (hit.kind === 'mapping') {
      setSelectedMapping(model.mappings.find((m) => m.id === hit.target)?.uid);
      setView('mappings');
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
          <header className="topbar">
            <div className="brand">DWH Studio</div>
            <div className="model-name">
              {model.manifest.name}
              <span className="muted small"> · {session.storage.label}</span>
            </div>
            <nav className="tabs">
              {VIEWS.map((v) => (
                <button key={v.id} className={view === v.id ? 'active' : ''} onClick={() => setView(v.id)}>
                  {v.label}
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
                  onClick={() => {
                    if (!dirty || confirm('Zahodit neuložené změny a načíst model znovu ze složky?')) store.reload().catch(report);
                  }}
                  title="Načíst model znovu ze složky (např. po přepnutí větve v gitu)"
                >
                  Znovu načíst
                </button>
                <button className="primary" disabled={!dirty || busy} onClick={() => store.save().catch(report)} title={dirtyFiles.join('\n')}>
                  {dirty ? `Uložit (${dirtyFiles.length})` : 'Uloženo'}
                </button>
              </>
            )}
            <button
              onClick={() => {
                if (!dirty || confirm('Model má neuložené změny. Opravdu zavřít?')) {
                  store.close();
                  setSelected(undefined);
                  setSelectedMapping(undefined);
                  setTestSession(EMPTY_TEST_SESSION);
                }
              }}
            >
              Zavřít
            </button>
          </header>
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
            <ChangesDialog model={model} snapshot={session.snapshot} canSave={!isDemo} onSave={() => store.save().catch(report)} onClose={() => setDialog(undefined)} />
          )}
          {dialog === 'renames' && <RenamesDialog model={model} renames={renames} onResolve={store.resolveRenames} onClose={() => setDialog(undefined)} />}
          {dialog === 'search' && <SearchPalette model={model} views={VIEWS} onPick={openHit} onClose={() => setDialog(undefined)} />}
          <main className="main">
            {view === 'diagram' && (
              <DiagramView
                model={model}
                store={store}
                onOpenTable={(uid) => {
                  setSelected(uid);
                  setView('tables');
                }}
                onOpenMapping={(uid) => {
                  setSelectedMapping(uid);
                  setView('mappings');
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
                  setSelectedMapping(uid);
                  setView('mappings');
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
                  setSelected(uid);
                  setView('tables');
                }}
              />
            )}
            {view === 'sql' && <SqlView model={model} />}
            {view === 'test' && <TestView model={model} store={store} session={testSession} onSession={setTestSession} />}
            {view === 'checks' && (
              <ChecksView
                model={model}
                store={store}
                issues={issues}
                onOpenTable={(code) => {
                  setSelected(model.tables.find((t) => t.code === code)?.uid);
                  setView('tables');
                }}
                onOpenMapping={(id) => {
                  setSelectedMapping(model.mappings.find((m) => m.id === id)?.uid);
                  setView('mappings');
                }}
              />
            )}
            {view === 'areas' && (
              <AreasView
                model={model}
                store={store}
                onOpenTable={(uid) => {
                  setSelected(uid);
                  setView('tables');
                }}
              />
            )}
            {view === 'glossary' && <GlossaryView key={glossaryQuery} model={model} store={store} initialQuery={glossaryQuery} />}
            {view === 'standards' && <StandardsView model={model} store={store} />}
            {view === 'settings' && <SettingsView model={model} store={store} />}
          </main>
        </>
      )}
    </div>
  );
}
