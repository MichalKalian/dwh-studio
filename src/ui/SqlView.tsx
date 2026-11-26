import { useMemo, useState } from 'react';
import { PARAM_PLACEHOLDERS, modelDdl, modelLoadSql } from '../core/sqlgen.ts';
import { SQL_DIALECTS, type Model, type SqlDialect } from '../core/types.ts';
import { SqlOutput } from './SqlOutput.tsx';

/** Generated SQL of the whole model: DDL of all tables and the load script of all mappings. */
export function SqlView({ model }: { model: Model }) {
  const [dialect, setDialect] = useState<SqlDialect>(model.manifest.sqlDialect);
  const [schemas, setSchemas] = useState(true);
  const [foreignKeys, setForeignKeys] = useState(false);
  const [batchId, setBatchId] = useState('');
  const [loadTs, setLoadTs] = useState('');

  const ddl = useMemo(() => modelDdl(model, dialect, { schemas, foreignKeys }), [model, dialect, schemas, foreignKeys]);
  const load = useMemo(
    () => modelLoadSql(model, { dialect, params: { batchId: batchId.trim() || undefined, loadTs: loadTs.trim() || undefined } }),
    [model, dialect, batchId, loadTs],
  );
  const otherDialects = model.mappings.filter((m) => (m.dialect ?? model.manifest.sqlDialect) !== dialect).length;

  return (
    <div className="page wide">
      <h2>Generované SQL</h2>
      <p className="muted">
        DDL vzniká z logických datových typů, plnicí SQL z mappingů podle jejich vzoru plnění. Obojí se generuje pro zvolený dialekt; ručně psané
        Source SQL a výrazy sloupců se nepřekládají.
      </p>
      <div className="panel row">
        <label className="inline">
          Dialekt
          <select value={dialect} onChange={(e) => setDialect(e.target.value as SqlDialect)}>
            {SQL_DIALECTS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
                {d.id === model.manifest.sqlDialect ? ' (výchozí modelu)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="inline check">
          <input type="checkbox" checked={schemas} onChange={(e) => setSchemas(e.target.checked)} /> CREATE SCHEMA
        </label>
        <label className="inline check" title="Cizí klíče z vazeb modelu. DWH je obvykle nevynucuje, plnění pak nezávisí na pořadí.">
          <input type="checkbox" checked={foreignKeys} onChange={(e) => setForeignKeys(e.target.checked)} /> Cizí klíče
        </label>
        <label className="inline" title="SQL výraz, který se dosadí za ID dávky. Prázdné = v SQL zůstane zástupný symbol.">
          ID dávky
          <input className="param" placeholder={PARAM_PLACEHOLDERS.batchId} value={batchId} onChange={(e) => setBatchId(e.target.value)} />
        </label>
        <label className="inline" title="SQL výraz typu timestamp, např. CURRENT_TIMESTAMP. Prázdné = v SQL zůstane zástupný symbol.">
          Čas načtení
          <input className="param" placeholder={PARAM_PLACEHOLDERS.loadTs} value={loadTs} onChange={(e) => setLoadTs(e.target.value)} />
        </label>
      </div>

      <h3>DDL ({model.tables.length} tabulek)</h3>
      <SqlOutput sql={model.tables.length ? ddl.sql : ''} problems={ddl.problems} dialect={dialect} fileName={`ddl-${dialect}.sql`} empty="Model nemá žádné tabulky." />

      <h3>Plnicí SQL ({model.mappings.length} mappingů, v pořadí podle zdrojů)</h3>
      {otherDialects > 0 && (
        <p className="warn-text small">
          {otherDialects} z mappingů má Source SQL psané pro jiný dialekt, než je zvolený. Vygenerovaná část se přizpůsobí, ručně psaná ne.
        </p>
      )}
      <SqlOutput
        sql={load.sql}
        problems={load.problems.filter((p) => !p.message.includes('nepřekládají'))}
        dialect={dialect}
        fileName={`load-${dialect}.sql`}
        empty="Model nemá žádné mappingy."
      />
    </div>
  );
}
