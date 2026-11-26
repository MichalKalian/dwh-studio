import { useMemo, useState } from 'react';
import { qualifiedName } from '../core/sqlgen.ts';
import { sampleCsv, testDataSql } from '../core/testdata.ts';
import { runModelTest, type QueryResult, type TestStep } from '../core/testrun.ts';
import type { Model } from '../core/types.ts';
import { DUCKDB_SOURCE, duckDb, isDuckDbStarted } from './duckdb.ts';
import { useFlag } from './prefs.ts';
import { SqlEditor } from './SqlEditor.tsx';
import { TestDataGrid } from './TestDataGrid.tsx';
import { modelSqlSchema } from './sqlSchema.ts';
import type { ModelStore } from './useModelStore.ts';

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
const KIND_LABEL: Record<TestStep['kind'], string> = { ddl: 'DDL', data: 'Testovací data', mapping: 'Mapping' };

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

  const table = model.tables.find((t) => t.code === dataTable);
  const csv = model.testData.find((d) => d.table === dataTable)?.csv ?? '';
  const csvCheck = table && csv.trim() ? testDataSql(table, model, csv) : undefined;
  const csvRows = csvCheck?.sql ? csvCheck.sql.split('\n').length - 2 : 0;
  const failed = session.steps.filter((s) => !s.ok).length;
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

      <div className="panel row">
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
        {busy ? <span className="small">{busy}</span> : session.batch > 0 && <span className="muted small">Poslední dávka: {session.batch}</span>}
      </div>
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
              {session.steps.map((s, i) => (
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
                    {s.kind !== 'ddl' && s.ok && (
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

      <h3>Testovací data</h3>
      <div className="row">
        <select value={dataTable} onChange={(e) => setDataTable(e.target.value)}>
          {model.tables.map((t) => (
            <option key={t.uid} value={t.code}>
              {model.testData.some((d) => d.table === t.code) ? '● ' : ''}
              {t.code} – {t.name}
            </option>
          ))}
        </select>
        <button
          disabled={!table}
          onClick={() => {
            if (table && (!csv.trim() || confirm('Přepsat stávající data vzorkem?'))) store.actions.setTestData(table.code, sampleCsv(table, model));
          }}
        >
          Vzorek ze sloupců
        </button>
        <button disabled={!csv} className="danger" onClick={() => store.actions.setTestData(dataTable, '')}>
          Smazat data
        </button>
        <label className="inline check small" title="Zobrazit a upravovat data jako text CSV místo mřížky">
          <input type="checkbox" checked={rawCsv} onChange={(e) => setRawCsv(e.target.checked)} /> jako CSV
        </label>
        <span className="muted small">
          {csv.trim() ? `${csvRows} řádků · ukládá se do testdata/${dataTable}.csv` : 'Tabulka nemá testovací data.'}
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
          onChange={(e) => store.actions.setTestData(dataTable, e.target.value)}
        />
      ) : (
        <TestDataGrid key={table.uid} table={table} model={model} csv={csv} onChange={(text) => store.actions.setTestData(table.code, text)} />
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
