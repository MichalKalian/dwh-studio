import { useEffect, useMemo, useState } from 'react';
import { groupByLayer } from '../core/layers.ts';
import { ask } from './ask.tsx';
import { qualifiedName } from '../core/sqlgen.ts';
import { csvToGrid, defaultGridHeader, expectationSql, gridToCsv, sampleCsv, testDataSql } from '../core/testdata.ts';
import { runModelTest, type QueryResult, type TestStep } from '../core/testrun.ts';
import type { Model } from '../core/types.ts';
import { isFolderAccessSupported, lastFolder, rememberFolder } from '../storage/folderStorage.ts';
import { DUCKDB_FILE_URLS, DUCKDB_SOURCE, DUCKDB_WASM_VERSION, duckDb, isDuckDbStarted, localDuckDbFolder, useLocalDuckDb } from './duckdb.ts';
import { LayerHeading, listKeyDown, useFolded } from './LayerList.tsx';
import { useFlag, usePref } from './prefs.ts';
import { SqlEditor } from './SqlEditor.tsx';
import { TestDataGrid } from './TestDataGrid.tsx';
import { modelSqlSchema } from './sqlSchema.ts';
import type { ModelStore } from './useModelStore.ts';
import { SideResizer } from './Resize.tsx';
import { ViewBar } from './ViewBar.tsx';
import { t, tx } from '../core/i18n.ts';

/** State of the test database that has to survive switching to another tab. */
export interface TestSession {
  /** Number of the last batch that ran; 0 = nothing ran yet. */
  batch: number;
  steps: TestStep[];
  /** Text of the SQL console. */
  sql: string;
  /** Load time of the last batch (ms); the next batch always gets a later one. */
  loadTime: number;
}

export const EMPTY_TEST_SESSION: TestSession = { batch: 0, steps: [], sql: '', loadTime: 0 };

const MAX_ROWS = 500;
/** What the list on the left can select besides a table. */
const RUN = '#run';
const CONSOLE = '#console';
type Section = 'rows' | 'data' | 'expected' | 'steps';
const KIND_LABEL: Record<TestStep['kind'], string> = { ddl: 'DDL', data: tx('Testovací data'), mapping: tx('Mapping'), check: tx('Očekávaný výsledek'), quality: tx('Kvalita dat') };

function sqlTimestamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `TIMESTAMP '${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}'`;
}

interface Props {
  model: Model;
  store: ModelStore;
  session: TestSession;
  onSession: (update: (s: TestSession) => TestSession) => void;
}

/** Runs the generated DDL and mappings over the model's test data in an in-browser DuckDB. */
export function TestView({ model, store, session, onSession }: Props) {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  /** What is open on the right: the course of the test, the SQL console or a table (by its code). */
  const [selected, setSelected] = useState(RUN);
  const dataTable = selected.startsWith('#') ? '' : selected;
  /** Section of a table that is open; remembered across tables. */
  const [storedSection, setSection] = usePref('testSection', 'rows');
  const section = (['rows', 'data', 'expected', 'steps'].includes(storedSection) ? storedSection : 'rows') as Section;
  const [folded, toggleLayer] = useFolded('test');
  const layers = useMemo(() => groupByLayer(model.tables, (t) => t, model), [model]);
  const [rawCsv, setRawCsv] = useFlag('testDataAsCsv');
  const [result, setResult] = useState<{ sql: string; data?: QueryResult; error?: string }>();
  const schema = useMemo(() => modelSqlSchema(model), [model.tables, model.standards, model.manifest]);

  const connect = async () => {
    if (!isDuckDbStarted()) setBusy(t('Stahuji a spouštím DuckDB z {DUCKDB_SOURCE} (asi 36 MB, prohlížeč si je uloží)…', { DUCKDB_SOURCE }));
    return duckDb();
  };

  const runBatch = (batch: number) => {
    setError(undefined);
    void (async () => {
      try {
        const engine = await connect();
        setBusy(batch === 1 ? t('Vytvářím tabulky a spouštím mappingy…') : t('Spouštím dávku {batch}…', { batch }));
        // Whole seconds, and at least one second after the previous batch: SCD2 versions must not share a start.
        const now = Math.floor(Date.now() / 1000) * 1000;
        const loadTime = batch === 1 ? now : Math.max(now, session.loadTime + 1000);
        onSession((s) => ({ ...s, batch, steps: [], loadTime }));
        await runModelTest(engine, model, { batch, loadTs: sqlTimestamp(new Date(loadTime)), onStep: (step) => onSession((s) => ({ ...s, steps: [...s.steps, step] })) });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(undefined);
      }
    })();
  };

  const runSql = (sql: string) => {
    if (!sql.trim()) return;
    setError(undefined);
    void (async () => {
      try {
        const engine = await connect();
        setBusy(t('Spouštím dotaz…'));
        try {
          setResult({ sql, data: await engine.query(sql) });
        } catch (e) {
          setResult({ sql, error: e instanceof Error ? e.message : String(e) });
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(undefined);
      }
    })();
  };

  const showTable = (code: string) => {
    const table = model.tables.find((t) => t.code === code);
    if (!table) return;
    const sql = `SELECT * FROM ${qualifiedName(table, model)} LIMIT ${MAX_ROWS}`;
    onSession((s) => ({ ...s, sql }));
    runSql(sql);
  };
  /** Opens a table on the right with its rows in the database. */
  const openRows = (code: string) => {
    if (!model.tables.some((t) => t.code === code)) return;
    setSection('rows');
    setSelected(code);
  };
  /** Puts the SQL of a step into the console and opens it. */
  const toConsole = (sql: string) => {
    onSession((x) => ({ ...x, sql }));
    setSelected(CONSOLE);
  };

  /** Steps of the last batch that belong to each table (its data, the mappings loading it, its checks). */
  const stepsOf = useMemo(() => {
    const result = new Map<string, TestStep[]>();
    for (const s of session.steps) {
      if (s.kind === 'ddl') continue;
      const code = s.kind === 'mapping' ? model.mappings.find((m) => m.id === s.name)?.target : s.name;
      if (code) result.set(code, [...(result.get(code) ?? []), s]);
    }
    return result;
  }, [session.steps, model.mappings]);

  /** Rows of the open table in the database, read again after every batch. */
  const [rows, setRows] = useState<{ table: string; data?: QueryResult; error?: string }>();
  const stepCount = session.steps.length;
  useEffect(() => {
    const open = model.tables.find((t) => t.code === dataTable);
    if (!open || section !== 'rows' || session.batch === 0 || busy) return;
    let stale = false;
    void (async () => {
      try {
        const data = await (await duckDb()).query(`SELECT * FROM ${qualifiedName(open, model)} LIMIT ${MAX_ROWS + 1}`);
        if (!stale) setRows({ table: open.code, data });
      } catch (e) {
        if (!stale) setRows({ table: open.code, error: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => {
      stale = true;
    };
    // The model is read at the moment of the query; a new batch or another table asks again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataTable, section, session.batch, stepCount, busy]);

  /** Which rows of the selected table are edited: the test data loaded before the run, or the expected result after it. */
  const expecting = section === 'expected';
  const table = model.tables.find((t) => t.code === dataTable);
  const csv = (expecting ? model.expected : model.testData).find((d) => d.table === dataTable)?.csv ?? '';
  const setCsv = (code: string, text: string) => (expecting ? store.actions.setExpected(code, text) : store.actions.setTestData(code, text));
  const expectation = table && expecting && csv.trim() ? expectationSql(table, model, csv) : undefined;
  const csvCheck = expecting ? (expectation ? { sql: '', problems: expectation.problems } : undefined) : table && csv.trim() ? testDataSql(table, model, csv) : undefined;
  const csvRows = csv.trim() ? csvToGrid(csv).rows.length : 0;

  /** Fills the expected result with what the table holds now (the columns already listed, or the business ones). */
  const takeFromDatabase = () => {
    if (!table) return;
    setError(undefined);
    void (async () => {
      try {
        const engine = await connect();
        const current = csvToGrid(csv).header;
        const header = current.length ? current : defaultGridHeader(table, model);
        const data = await engine.query(`SELECT ${header.join(', ')} FROM ${qualifiedName(table, model)} ORDER BY ALL`);
        store.actions.setExpected(table.code, gridToCsv({ header, rows: data.rows.map((r) => r.map((v) => v ?? '')) }));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(undefined);
      }
    })();
  };

  // DuckDB from a local folder: reuse the folder chosen last time when the browser still allows reading it.
  const [engineFolder, setEngineFolder] = useState(localDuckDbFolder());
  useEffect(() => {
    if (isDuckDbStarted() || localDuckDbFolder()) return;
    void (async () => {
      const handle = await lastFolder('duckdb');
      if (handle && (await handle.queryPermission?.({ mode: 'read' })) === 'granted' && !(await useLocalDuckDb(handle))) setEngineFolder(handle.name);
    })();
  }, []);
  const pickEngineFolder = () => {
    setError(undefined);
    void (async () => {
      try {
        const handle = await window.showDirectoryPicker!({ mode: 'read', id: 'dwh-studio-duckdb' });
        const problem = await useLocalDuckDb(handle);
        if (problem) setError(problem);
        else {
          await rememberFolder(handle, 'duckdb');
          setEngineFolder(handle.name);
        }
      } catch (e) {
        if (!(e instanceof DOMException && e.name === 'AbortError')) setError(e instanceof Error ? e.message : String(e));
      }
    })();
  };
  const failed = session.steps.filter((s) => !s.ok).length;
  // Data quality that holds is one row for all tables; only what is broken gets its own.
  const shownSteps = useMemo(() => {
    const passed = session.steps.filter((s) => s.kind === 'quality' && s.ok);
    if (passed.length < 2) return session.steps;
    const summary: TestStep = { kind: 'quality', name: t('{n} tabulek v pořádku', { n: passed.length }), ok: true, sql: passed.map((s) => s.sql).join('\n\n') };
    return session.steps.flatMap((s) => (s === passed[0] ? [summary] : passed.includes(s) ? [] : [s]));
  }, [session.steps]);
  const foreign = model.manifest.sqlDialect !== 'duckdb' || model.mappings.some((m) => m.dialect && m.dialect !== 'duckdb');

  const tableSteps = stepsOf.get(dataTable) ?? [];
  const mark = (steps: TestStep[] | undefined) => (!steps?.length ? '' : steps.every((x) => x.ok) ? '✓' : '✗');
  const stepRows = (steps: TestStep[], withObject: boolean) => (
    <table className="grid compact steps">
      <thead>
        <tr>
          <th />
          <th>{t('Krok')}</th>
          <th>{t('Objekt')}</th>
          <th>{t('Řádků v tabulce')}</th>
          <th>{t('Chyba')}</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {steps.map((s, i) => {
          const code = s.kind === 'mapping' ? model.mappings.find((m) => m.id === s.name)?.target : s.name;
          return (
            <tr key={i} className={s.ok ? '' : 'orphan'}>
              <td className="center">{s.ok ? '✓' : '✗'}</td>
              <td>{t(KIND_LABEL[s.kind])}</td>
              <td>
                <code>{s.kind === 'ddl' ? (s.tables !== undefined ? t('Vytvoření {n} tabulek', { n: s.tables }) : t('Vytvoření tabulek')) : s.name}</code>
              </td>
              <td>{s.rows ?? ''}</td>
              <td className="step-error">{s.message}</td>
              <td className="actions">
                {s.sql && (
                  <button title={t('Otevře SQL tohoto kroku v konzoli')} onClick={() => toConsole(s.sql!)}>
                    SQL
                  </button>
                )}
                {withObject && s.kind !== 'ddl' && s.rows !== undefined && code && (
                  <button title={t('Otevře tabulku s jejími daty v databázi')} onClick={() => openRows(code)}>
                    {t('Data')}
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <div className="split">
      <ViewBar>
        {busy ? <span className="small">{busy}</span> : <span className="hint">{session.batch > 0 ? t('Poslední dávka: {batch}', { batch: session.batch }) : t('Test zatím neběžel')}</span>}
        {session.steps.length > 0 && !busy && <span className={`badge ${failed ? 'err' : ''}`}>{failed ? t('{failed} kroků selhalo', { failed }) : t('vše proběhlo')}</span>}
      </ViewBar>
      <ViewBar align="right">
        <button className="primary" disabled={!!busy || model.tables.length === 0} onClick={() => runBatch(1)}>
          {t('▶ Spustit test od začátku')}
        </button>
        <button
          disabled={!!busy || session.batch === 0}
          onClick={() => runBatch(session.batch + 1)}
          title={t('Znovu načte testovací data tabulek bez generovaného klíče (staging) a spustí mappingy s dalším ID dávky. Tak se po úpravě dat ověří změny a nové verze SCD2.')}
        >
          {t('Další dávka ({n})', { n: session.batch + 1 })}
        </button>
      </ViewBar>
      <aside className="sidebar">
        <nav className="table-list test-list" onKeyDown={listKeyDown}>
          <button className={`table-item ${selected === RUN ? 'active' : ''}`} onClick={() => setSelected(RUN)}>
            <span className="name-strong">{t('Průběh testu')}</span>
            {session.steps.length > 0 && <span className={`badge ${failed ? 'err' : ''}`}>{failed ? `${failed} ✗` : '✓'}</span>}
          </button>
          <button className={`table-item ${selected === CONSOLE ? 'active' : ''}`} onClick={() => setSelected(CONSOLE)}>
            <span className="name-strong">{t('SQL konzole')}</span>
          </button>
          {layers.map(({ layer, items }) => (
            <div key={layer.code}>
              <LayerHeading layer={layer} count={items.length} folded={folded.has(layer.code)} onToggle={() => toggleLayer(layer.code)} />
              {(folded.has(layer.code) ? [] : items).map((it) => {
                const steps = stepsOf.get(it.code);
                const status = mark(steps);
                const count = steps?.findLast((x) => x.rows !== undefined)?.rows;
                return (
                  <button
                    key={it.uid}
                    className={`table-item ${it.code === selected ? 'active' : ''}`}
                    onClick={() => setSelected(it.code)}
                    title={[it.name, model.testData.some((d) => d.table === it.code) && t('má testovací data'), model.expected.some((d) => d.table === it.code) && t('má očekávaný výsledek')].filter(Boolean).join(' · ')}
                  >
                    <span className={`step-mark ${status === '✗' ? 'bad' : ''}`}>{status}</span>
                    <span className="code">{it.code}</span>
                    {model.testData.some((d) => d.table === it.code) && <span className="has-data" title={t('Má testovací data')}>●</span>}
                    {model.expected.some((d) => d.table === it.code) && <span className="has-data" title={t('Má očekávaný výsledek')}>◎</span>}
                    {count !== undefined && <span className="row-count">{count}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        <SideResizer />
      </aside>
      <section className="content">
        {error && <p className="warn-text">{error}</p>}

        {selected === RUN && (
          <>
            <h2>{t('Test v DuckDB')}</h2>
            <p className="muted">
              {t('Vytvoří tabulky modelu v databázi DuckDB přímo v prohlížeči, načte testovací data a spustí mappingy v pořadí podle zdrojů. Nic se neinstaluje a data modelu neopouštějí prohlížeč; z internetu ({source}) se jen při prvním spuštění stáhne samotná databáze. Tabulku vyberete vlevo: uvidíte její data po testu, testovací data, očekávaný výsledek a kroky, které se jí týkaly.', { source: DUCKDB_SOURCE })}
            </p>
            {foreign && (
              <p className="warn-text small">
                {t('DDL a vzor plnění se pro test generují v dialektu DuckDB. Source SQL a výrazy sloupců se spouštějí tak, jak jsou napsané, takže funkce specifické pro jiný dialekt mohou v DuckDB selhat.')}
              </p>
            )}
            <details className="engine small">
              <summary>
                {t('DuckDB:')} {engineFolder ? t('z lokální složky „{engineFolder}“', { engineFolder }) : t('z internetu ({DUCKDB_SOURCE})', { DUCKDB_SOURCE })}
                {isDuckDbStarted() && t(' · běží')}
              </summary>
              <p className="muted">
                {t('Když síť server {source} blokuje, stáhněte na jiném počítači tyto dva soubory (verze {version}), uložte je do jedné složky a vyberte ji. Aplikace si složku zapamatuje.', { source: DUCKDB_SOURCE, version: DUCKDB_WASM_VERSION })}
              </p>
              <ul className="muted">
                {DUCKDB_FILE_URLS.map((u) => (
                  <li key={u}>
                    <code>{u}</code>
                  </li>
                ))}
              </ul>
              <button disabled={!isFolderAccessSupported() || isDuckDbStarted()} onClick={pickEngineFolder} title={isDuckDbStarted() ? t('DuckDB už běží; zdroj lze změnit po znovunačtení stránky') : undefined}>
                {t('Použít lokální složku…')}
              </button>
            </details>
            {session.steps.length > 0 ? (
              <>
                <h3>
                  {t('Průběh dávky')} {session.batch}
                  {!busy && <span className={`badge ${failed ? 'err' : ''}`}>{failed ? t('{failed} selhalo', { failed }) : t('vše proběhlo')}</span>}
                </h3>
                {stepRows(shownSteps, true)}
              </>
            ) : (
              <p className="muted">{t('Test zatím neběžel. Spusťte ho tlačítkem vpravo nahoře.')}</p>
            )}
          </>
        )}

        {selected === CONSOLE && (
          <>
            <h2>{t('SQL konzole')}</h2>
            <SqlEditor value={session.sql} onChange={(sql) => onSession((s) => ({ ...s, sql }))} dialect="duckdb" schema={schema} placeholder="SELECT * FROM CORE.…" />
            <div className="row sql-actions-below">
              <button className="primary" disabled={!!busy || !session.sql.trim()} onClick={() => runSql(session.sql)}>
                {t('Spustit SQL')}
              </button>
              <select value="" onChange={(e) => showTable(e.target.value)} disabled={!!busy}>
                <option value="">{t('Zobrazit tabulku…')}</option>
                {model.tables.map((t) => (
                  <option key={t.uid} value={t.code}>
                    {qualifiedName(t, model)}
                  </option>
                ))}
              </select>
            </div>
            {result?.error && <pre className="sql-error">{result.error}</pre>}
            {result?.data && <ResultGrid data={result.data} />}
          </>
        )}

        {table && (
          <>
            <div className="editor-head">
              <div>
                <h2>
                  {table.name} <span className={`step-mark ${mark(tableSteps) === '✗' ? 'bad' : ''}`}>{mark(tableSteps)}</span>
                </h2>
                <div className="muted">
                  <code>{qualifiedName(table, model)}</code>
                </div>
              </div>
            </div>
            <nav className="sections">
              {(
                [
                  ['rows', t('Data v databázi')],
                  ['data', t('Testovací data{p0}', { p0: model.testData.some((d) => d.table === table.code) ? ' ●' : '' })],
                  ['expected', t('Očekávaný výsledek{p0}', { p0: model.expected.some((d) => d.table === table.code) ? ' ◎' : '' })],
                  ['steps', t('Kroky ({n})', { n: tableSteps.length })],
                ] as const
              ).map(([id, label]) => (
                <button key={id} className={`${section === id ? 'active' : ''} ${id === 'steps' && tableSteps.some((x) => !x.ok) ? 'has-error' : ''}`} onClick={() => setSection(id)}>
                  {label}
                </button>
              ))}
            </nav>

            {section === 'rows' &&
              (session.batch === 0 ? (
                <p className="muted">{t('Test zatím neběžel, databáze je prázdná. Spusťte ho tlačítkem vpravo nahoře.')}</p>
              ) : rows?.table !== table.code ? (
                <p className="muted small">{t('Načítám…')}</p>
              ) : rows.error ? (
                <pre className="sql-error">{rows.error}</pre>
              ) : (
                rows.data && <ResultGrid data={rows.data} capped />
              ))}

            {section === 'steps' && (tableSteps.length > 0 ? stepRows(tableSteps, false) : <p className="muted">{session.batch === 0 ? t('Test zatím neběžel.') : t('V poslední dávce se tabulky netýkal žádný krok (nemá testovací data ani mapping).')}</p>)}

            {(section === 'data' || section === 'expected') && (
              <>
                <div className="row">
                  {expecting ? (
                    <button disabled={!!busy || session.batch === 0} onClick={takeFromDatabase} title={t('Převezme současný obsah tabulky v DuckDB jako očekávaný výsledek; zkontrolujte ho a upravte')}>
                      {t('Převzít z DuckDB')}
                    </button>
                  ) : (
                    <button
                      onClick={async () => {
                        if (!csv.trim() || (await ask.confirm(t('Přepsat stávající data vzorkem?'), { ok: t('Přepsat') }))) store.actions.setTestData(table.code, sampleCsv(table, model));
                      }}
                    >
                      {t('Vzorek ze sloupců')}
                    </button>
                  )}
                  <button disabled={!csv} className="danger" onClick={() => setCsv(dataTable, '')}>
                    {t('Smazat')}
                  </button>
                  <label className="inline check small" title={t('Zobrazit a upravovat data jako text CSV místo mřížky')}>
                    <input type="checkbox" checked={rawCsv} onChange={(e) => setRawCsv(e.target.checked)} /> {t('jako CSV')}
                  </label>
                  <span className="muted small">
                    {csv.trim() ? t('{csvRows} řádků · ukládá se do testdata/{dataTable}{p2}.csv', { csvRows, dataTable, p2: expecting ? '.expected' : '' }) : expecting ? t('Tabulka nemá očekávaný výsledek.') : t('Tabulka nemá testovací data.')}
                  </span>
                </div>
                {rawCsv ? (
                  <textarea
                    className="csv"
                    rows={Math.min(14, Math.max(5, csv.split('\n').length + 1))}
                    spellCheck={false}
                    placeholder={t('CSV: první řádek kódy sloupců, další řádky hodnoty. Oddělovač čárka nebo středník, prázdná hodnota = NULL.')}
                    value={csv}
                    onChange={(e) => setCsv(dataTable, e.target.value)}
                  />
                ) : (
                  <TestDataGrid key={`${table.uid}-${section}`} table={table} model={model} csv={csv} onChange={(text) => setCsv(table.code, text)} />
                )}
                {csvCheck && csvCheck.problems.length > 0 && (
                  <ul className="issues">
                    {csvCheck.problems.map((p, i) => (
                      <li key={i} className={p.level}>
                        {p.message}
                      </li>
                    ))}
                  </ul>
                )}
                {expecting ? (
                  <p className="muted small">
                    {t('Uveďte jen sloupce, které chcete porovnávat (generované klíče a časová razítka obvykle ne). Po spuštění testu se v průběhu objeví krok „Očekávaný výsledek“ s chybějícími a přebývajícími řádky.')}
                  </p>
                ) : (
                  <p className="muted small">
                    {t('Do mřížky lze vložit buňky zkopírované z Excelu (Ctrl+V), i s řádkem záhlaví. Stačí uvést sloupce, které chcete vyplnit. Časová razítka, ID dávky, platnost a zdrojový systém se doplní samy, surrogate klíč vygeneruje databáze. Data patří hlavně do stagingu a číselníků, ostatní tabulky naplní mappingy.')}
                  </p>
                )}
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}

/** Rows of a query; `capped` = the query asked for one row more than is shown, so the real count is not known. */
function ResultGrid({ data, capped }: { data: QueryResult; capped?: boolean }) {
  const rows = data.rows.slice(0, MAX_ROWS);
  const more = data.rows.length > MAX_ROWS;
  return (
    <>
      <p className="muted small">
        {more && capped ? t('Více než {MAX_ROWS} řádků', { MAX_ROWS }) : t('{n} řádků', { n: data.rows.length })}
        {more ? t(', zobrazeno prvních {MAX_ROWS}', { MAX_ROWS }) : ''}
      </p>
      {data.columns.length > 0 && (
        <div className="result-scroll">
          <table className="grid compact result">
            <thead>
              <tr>
                {data.columns.map((c, i) => (
                  <th key={i}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {r.map((v, j) => (
                    <td key={j} className={v === null ? 'null' : ''}>
                      {v ?? 'NULL'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
