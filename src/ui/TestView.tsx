import { useEffect, useMemo, useState } from 'react';
import { ask } from './ask.tsx';
import { qualifiedName } from '../core/sqlgen.ts';
import { csvToGrid, defaultGridHeader, expectationSql, gridToCsv, sampleCsv, testDataSql } from '../core/testdata.ts';
import { runModelTest, type QueryResult, type TestStep } from '../core/testrun.ts';
import type { Model } from '../core/types.ts';
import { isFolderAccessSupported, lastFolder, rememberFolder } from '../storage/folderStorage.ts';
import { DUCKDB_FILE_URLS, DUCKDB_SOURCE, DUCKDB_WASM_VERSION, duckDb, isDuckDbStarted, localDuckDbFolder, useLocalDuckDb } from './duckdb.ts';
import { useFlag } from './prefs.ts';
import { SqlEditor } from './SqlEditor.tsx';
import { TestDataGrid } from './TestDataGrid.tsx';
import { modelSqlSchema } from './sqlSchema.ts';
import type { ModelStore } from './useModelStore.ts';
import { ViewBar } from './ViewBar.tsx';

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
const KIND_LABEL: Record<TestStep['kind'], string> = { ddl: 'DDL', data: 'Testovací data', mapping: 'Mapping', check: 'Očekávaný výsledek', quality: 'Kvalita dat' };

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
  const [dataTable, setDataTable] = useState(model.testData[0]?.table ?? model.tables[0]?.code ?? '');
  const [rawCsv, setRawCsv] = useFlag('testDataAsCsv');
  const [result, setResult] = useState<{ sql: string; data?: QueryResult; error?: string }>();
  const schema = useMemo(() => modelSqlSchema(model), [model.tables, model.standards, model.manifest]);

  const connect = async () => {
    if (!isDuckDbStarted()) setBusy(`Stahuji a spouštím DuckDB z ${DUCKDB_SOURCE} (asi 36 MB, prohlížeč si je uloží)…`);
    return duckDb();
  };

  const runBatch = (batch: number) => {
    setError(undefined);
    void (async () => {
      try {
        const engine = await connect();
        setBusy(batch === 1 ? 'Vytvářím tabulky a spouštím mappingy…' : `Spouštím dávku ${batch}…`);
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
        setBusy('Spouštím dotaz…');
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

  /** Which rows of the selected table are edited: the test data loaded before the run, or the expected result after it. */
  const [editing, setEditing] = useState<'data' | 'expected'>('data');
  const expecting = editing === 'expected';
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
    const summary: TestStep = { kind: 'quality', name: `${passed.length} tabulek v pořádku`, ok: true, sql: passed.map((s) => s.sql).join('\n\n') };
    return session.steps.flatMap((s) => (s === passed[0] ? [summary] : passed.includes(s) ? [] : [s]));
  }, [session.steps]);
  const foreign = model.manifest.sqlDialect !== 'duckdb' || model.mappings.some((m) => m.dialect && m.dialect !== 'duckdb');

  return (
    <div className="page wide">
      <h2>Test v DuckDB</h2>
      <p className="muted">
        Vytvoří tabulky modelu v databázi DuckDB přímo v prohlížeči, načte testovací data a spustí mappingy v pořadí podle zdrojů. Nic se
        neinstaluje a data modelu neopouštějí prohlížeč; z internetu ({DUCKDB_SOURCE}) se jen při prvním spuštění stáhne samotná databáze.
      </p>
      {foreign && (
        <p className="warn-text small">
          DDL a vzor plnění se pro test generují v dialektu DuckDB. Source SQL a výrazy sloupců se spouštějí tak, jak jsou napsané, takže funkce
          specifické pro jiný dialekt mohou v DuckDB selhat.
        </p>
      )}

      <ViewBar>
        {busy ? <span className="small">{busy}</span> : <span className="hint">{session.batch > 0 ? `Poslední dávka: ${session.batch}` : 'Test zatím neběžel'}</span>}
      </ViewBar>
      <ViewBar align="right">
        <button className="primary" disabled={!!busy || model.tables.length === 0} onClick={() => runBatch(1)}>
          ▶ Spustit test od začátku
        </button>
        <button
          disabled={!!busy || session.batch === 0}
          onClick={() => runBatch(session.batch + 1)}
          title="Znovu načte testovací data tabulek bez generovaného klíče (staging) a spustí mappingy s dalším ID dávky. Tak se po úpravě dat ověří změny a nové verze SCD2."
        >
          Další dávka ({session.batch + 1})
        </button>
      </ViewBar>
      <details className="engine small">
        <summary>
          DuckDB: {engineFolder ? `z lokální složky „${engineFolder}“` : `z internetu (${DUCKDB_SOURCE})`}
          {isDuckDbStarted() && ' · běží'}
        </summary>
        <p className="muted">
          Když síť server {DUCKDB_SOURCE} blokuje, stáhněte na jiném počítači tyto dva soubory (verze {DUCKDB_WASM_VERSION}), uložte je do jedné
          složky a vyberte ji. Aplikace si složku zapamatuje.
        </p>
        <ul className="muted">
          {DUCKDB_FILE_URLS.map((u) => (
            <li key={u}>
              <code>{u}</code>
            </li>
          ))}
        </ul>
        <button disabled={!isFolderAccessSupported() || isDuckDbStarted()} onClick={pickEngineFolder} title={isDuckDbStarted() ? 'DuckDB už běží; zdroj lze změnit po znovunačtení stránky' : undefined}>
          Použít lokální složku…
        </button>
      </details>
      {error && <p className="warn-text">{error}</p>}

      {session.steps.length > 0 && (
        <>
          <h3>
            Průběh dávky {session.batch}
            {!busy && <span className={`badge ${failed ? 'err' : ''}`}>{failed ? `${failed} selhalo` : 'vše proběhlo'}</span>}
          </h3>
          <table className="grid compact">
            <thead>
              <tr>
                <th />
                <th>Krok</th>
                <th>Objekt</th>
                <th>Řádků v tabulce</th>
                <th>Chyba</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shownSteps.map((s, i) => (
                <tr key={i} className={s.ok ? '' : 'orphan'}>
                  <td className="center">{s.ok ? '✓' : '✗'}</td>
                  <td>{KIND_LABEL[s.kind]}</td>
                  <td>
                    <code>{s.name}</code>
                  </td>
                  <td>{s.rows ?? ''}</td>
                  <td className="step-error">{s.message}</td>
                  <td className="actions">
                    {s.sql && (
                      <button title="Vloží SQL tohoto kroku do konzole" onClick={() => onSession((x) => ({ ...x, sql: s.sql! }))}>
                        SQL
                      </button>
                    )}
                    {s.kind !== 'ddl' && s.ok && s.rows !== undefined && (
                      <button title="Zobrazí obsah tabulky" onClick={() => showTable(s.kind === 'mapping' ? (model.mappings.find((m) => m.id === s.name)?.target ?? '') : s.name)}>
                        Data
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h3>Testovací data a očekávané výsledky</h3>
      <div className="row">
        <select value={dataTable} onChange={(e) => setDataTable(e.target.value)}>
          {model.tables.map((t) => (
            <option key={t.uid} value={t.code}>
              {model.testData.some((d) => d.table === t.code) ? '● ' : ''}
              {model.expected.some((d) => d.table === t.code) ? '✓ ' : ''}
              {t.code} – {t.name}
            </option>
          ))}
        </select>
        <span className="segmented">
          <button className={expecting ? '' : 'active'} onClick={() => setEditing('data')} title="Řádky, které se do tabulky načtou před spuštěním mappingů">
            Testovací data
          </button>
          <button className={expecting ? 'active' : ''} onClick={() => setEditing('expected')} title="Řádky, které má tabulka obsahovat po spuštění mappingů; test je porovná se skutečností">
            Očekávaný výsledek
          </button>
        </span>
        {expecting ? (
          <button disabled={!table || !!busy || session.batch === 0} onClick={takeFromDatabase} title="Převezme současný obsah tabulky v DuckDB jako očekávaný výsledek; zkontrolujte ho a upravte">
            Převzít z DuckDB
          </button>
        ) : (
          <button
            disabled={!table}
            onClick={async () => {
              if (table && (!csv.trim() || (await ask.confirm('Přepsat stávající data vzorkem?', { ok: 'Přepsat' })))) store.actions.setTestData(table.code, sampleCsv(table, model));
            }}
          >
            Vzorek ze sloupců
          </button>
        )}
        <button disabled={!csv} className="danger" onClick={() => setCsv(dataTable, '')}>
          Smazat
        </button>
        <label className="inline check small" title="Zobrazit a upravovat data jako text CSV místo mřížky">
          <input type="checkbox" checked={rawCsv} onChange={(e) => setRawCsv(e.target.checked)} /> jako CSV
        </label>
        <span className="muted small">
          {csv.trim() ? `${csvRows} řádků · ukládá se do testdata/${dataTable}${expecting ? '.expected' : ''}.csv` : expecting ? 'Tabulka nemá očekávaný výsledek.' : 'Tabulka nemá testovací data.'}
        </span>
      </div>
      {rawCsv || !table ? (
        <textarea
          className="csv"
          rows={Math.min(14, Math.max(5, csv.split('\n').length + 1))}
          spellCheck={false}
          disabled={!table}
          placeholder={'CSV: první řádek kódy sloupců, další řádky hodnoty. Oddělovač čárka nebo středník, prázdná hodnota = NULL.'}
          value={csv}
          onChange={(e) => setCsv(dataTable, e.target.value)}
        />
      ) : (
        <TestDataGrid key={`${table.uid}-${editing}`} table={table} model={model} csv={csv} onChange={(text) => setCsv(table.code, text)} />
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
      {expecting && (
        <p className="muted small">
          Uveďte jen sloupce, které chcete porovnávat (generované klíče a časová razítka obvykle ne). Po spuštění testu se v průběhu objeví krok
          „Očekávaný výsledek“ s chybějícími a přebývajícími řádky.
        </p>
      )}
      <p className="muted small">
        Do mřížky lze vložit buňky zkopírované z Excelu (Ctrl+V), i s řádkem záhlaví. Stačí uvést sloupce, které chcete vyplnit. Časová razítka, ID dávky, platnost a zdrojový systém se doplní samy, surrogate klíč vygeneruje
        databáze. Data patří hlavně do stagingu a číselníků, ostatní tabulky naplní mappingy.
      </p>

      <h3>SQL konzole</h3>
      <SqlEditor value={session.sql} onChange={(sql) => onSession((s) => ({ ...s, sql }))} dialect="duckdb" schema={schema} placeholder="SELECT * FROM CORE.…" />
      <div className="row sql-actions-below">
        <button className="primary" disabled={!!busy || !session.sql.trim()} onClick={() => runSql(session.sql)}>
          Spustit SQL
        </button>
        <select value="" onChange={(e) => showTable(e.target.value)} disabled={!!busy}>
          <option value="">Zobrazit tabulku…</option>
          {model.tables.map((t) => (
            <option key={t.uid} value={t.code}>
              {qualifiedName(t, model)}
            </option>
          ))}
        </select>
      </div>
      {result?.error && <pre className="sql-error">{result.error}</pre>}
      {result?.data && <ResultGrid data={result.data} />}
    </div>
  );
}

function ResultGrid({ data }: { data: QueryResult }) {
  const rows = data.rows.slice(0, MAX_ROWS);
  return (
    <>
      <p className="muted small">
        {data.rows.length} řádků{data.rows.length > MAX_ROWS ? `, zobrazeno prvních ${MAX_ROWS}` : ''}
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
