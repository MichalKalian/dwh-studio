import { useEffect, useState } from 'react';
import { MemoryStorage } from '../storage/memoryStorage.ts';
import { countIssues } from '../core/validate.ts';
import { AreasView } from './AreasView.tsx';
import { ChecksView } from './ChecksView.tsx';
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
  const [error, setError] = useState<string>();
  const [theme, setTheme] = useTheme();
  const isDemo = session?.storage instanceof MemoryStorage;
  const dirty = dirtyFiles.length > 0 && !isDemo;

  const report = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (dirty) store.save().catch(report);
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
  }, [dirty, store]);

  const counts = countIssues(issues);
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
            <button className="issue-summary" onClick={() => setView('checks')} title="Otevřít kontrolu modelu">
              {counts.error > 0 && <span className="badge err">{counts.error} chyb</span>}
              {counts.warning > 0 && <span className="badge warn">{counts.warning} varování</span>}
              {counts.info > 0 && <span className="badge info">{counts.info} doporučení</span>}
            </button>
            {themeButton}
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
          <main className="main">
            {view === 'diagram' && (
              <DiagramView
                model={model}
                store={store}
                onOpenTable={(uid) => {
                  setSelected(uid);
                  setView('tables');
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
            {view === 'glossary' && <GlossaryView model={model} store={store} />}
            {view === 'standards' && <StandardsView model={model} store={store} />}
            {view === 'settings' && <SettingsView model={model} store={store} />}
          </main>
        </>
      )}
    </div>
  );
}
