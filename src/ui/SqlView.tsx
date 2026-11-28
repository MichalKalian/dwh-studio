import { tj } from './rich.tsx';
import { useMemo, useState } from 'react';
import { loadPlan } from '../core/loadplan.ts';
import { generatedRoot, generatedSqlFiles, syncGeneratedSql } from '../core/outputs.ts';
import { qualityChecks, qualityScript } from '../core/quality.ts';
import { PARAM_PLACEHOLDERS, modelDdl, modelLoadSql, type CommentLanguage } from '../core/sqlgen.ts';
import { LOAD_PATTERNS, SQL_DIALECTS, type Model, type SqlDialect } from '../core/types.ts';
import type { ModelStorage } from '../core/yamlio.ts';
import { usePref } from './prefs.ts';
import { SqlOutput } from './SqlOutput.tsx';
import { BarMenu, ViewBar } from './ViewBar.tsx';
import { t, tp } from '../core/i18n.ts';

/** Generated SQL of the whole model: DDL of all tables and the load script of all mappings. */
export function SqlView({ model, storage }: { model: Model; storage?: ModelStorage }) {
  const [dialect, setDialect] = useState<SqlDialect>(model.manifest.sqlDialect);
  const [schemas, setSchemas] = useState(true);
  const [foreignKeys, setForeignKeys] = useState(false);
  const [commentPref, setCommentPref] = usePref('ddlComments', 'en');
  const comments = commentPref === 'none' ? undefined : (commentPref as CommentLanguage);
  const [batchId, setBatchId] = useState('');
  const [loadTs, setLoadTs] = useState('');
  const [saved, setSaved] = useState<string>();
  const [saving, setSaving] = useState(false);

  /** Writes one file per table and mapping into the model folder, for versioning in git. */
  const saveToFolder = () => {
    if (!storage) return;
    setSaving(true);
    setSaved(undefined);
    syncGeneratedSql(storage, dialect, generatedSqlFiles(model, dialect, { schemas, foreignKeys, comments }))
      .then((r) => setSaved(t('Hotovo: {n} souborů zapsáno, {n1} odstraněno, {unchanged} beze změny.', { n: r.written.length, n1: r.removed.length, unchanged: r.unchanged })))
      .catch((e: unknown) => setSaved(t('Uložení selhalo: {p0}', { p0: e instanceof Error ? e.message : String(e) })))
      .finally(() => setSaving(false));
  };

  const ddl = useMemo(() => modelDdl(model, dialect, { schemas, foreignKeys, comments }), [model, dialect, schemas, foreignKeys, comments]);
  const load = useMemo(
    () => modelLoadSql(model, { dialect, params: { batchId: batchId.trim() || undefined, loadTs: loadTs.trim() || undefined } }),
    [model, dialect, batchId, loadTs],
  );
  const plan = useMemo(() => loadPlan(model), [model]);
  const quality = useMemo(() => qualityChecks(model, dialect), [model, dialect]);
  const otherDialects = model.mappings.filter((m) => (m.dialect ?? model.manifest.sqlDialect) !== dialect).length;

  return (
    <div className="page wide">
      <h2>{t('Generované SQL')}</h2>
      <p className="muted">
        {t('DDL vzniká z logických datových typů, plnicí SQL z mappingů podle jejich vzoru plnění. Obojí se generuje pro zvolený dialekt; ručně psané Source SQL a výrazy sloupců se nepřekládají.')}
      </p>
      <ViewBar>
        <label className="inline">
          {t('Dialekt')}
          <select value={dialect} onChange={(e) => setDialect(e.target.value as SqlDialect)}>
            {SQL_DIALECTS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
                {d.id === model.manifest.sqlDialect ? t(' (výchozí modelu)') : ''}
              </option>
            ))}
          </select>
        </label>
        <BarMenu label={t('Možnosti')} title={t('Co se do SQL generuje: schémata, cizí klíče, popisy a hodnoty parametrů běhu')}>
          <label className="check">
            <input type="checkbox" checked={schemas} onChange={(e) => setSchemas(e.target.checked)} /> CREATE SCHEMA
          </label>
          <label className="check" title={t('Cizí klíče z vazeb modelu. DWH je obvykle nevynucuje, plnění pak nezávisí na pořadí.')}>
            <input type="checkbox" checked={foreignKeys} onChange={(e) => setForeignKeys(e.target.checked)} /> {t('Cizí klíče')}
          </label>
          <label title={t('Popisy tabulek a sloupců se do databáze zapíšou jako komentáře. Kde popis ve zvoleném jazyce chybí, použije se druhý.')}>
            {t('Popisy')}
            <select value={commentPref} onChange={(e) => setCommentPref(e.target.value)}>
              <option value="en">{t('anglicky')}</option>
              <option value="cz">{t('česky')}</option>
              <option value="none">{t('negenerovat')}</option>
            </select>
          </label>
          <label title={t('SQL výraz, který se dosadí za ID dávky. Prázdné = v SQL zůstane zástupný symbol.')}>
            {t('ID dávky')}
            <input className="param" placeholder={PARAM_PLACEHOLDERS.batchId} value={batchId} onChange={(e) => setBatchId(e.target.value)} />
          </label>
          <label title={t('SQL výraz typu timestamp, např. CURRENT_TIMESTAMP. Prázdné = v SQL zůstane zástupný symbol.')}>
            {t('Čas načtení')}
            <input className="param" placeholder={PARAM_PLACEHOLDERS.loadTs} value={loadTs} onChange={(e) => setLoadTs(e.target.value)} />
          </label>
        </BarMenu>
      </ViewBar>
      <ViewBar align="right">
        <button
          className="primary"
          disabled={!storage || saving}
          onClick={saveToFolder}
          title={storage ? t('Jeden soubor na tabulku (DDL) a na mapping (plnění), se zástupnými symboly parametrů') : t('Demo model se neukládá; v modelu otevřeném ze složky se SQL zapíše vedle něj.')}
        >
          {t('Uložit SQL do složky modelu')}
        </button>
      </ViewBar>

      <p className="muted small">
          {storage ? (
            <>
              {tj('Zapíše se do {root}: {ddl}, {load}, kontroly kvality dat v {tests} a plán plnění s DAGem pro Airflow v {orchestration}, aby šlo vše verzovat a revidovat v gitu spolu s modelem. Soubory smazaných tabulek a mappingů se odstraní.', {
                root: <code>{generatedRoot(dialect)}</code>,
                ddl: <code>ddl</code>,
                load: <code>load</code>,
                tests: <code>tests</code>,
                orchestration: <code>orchestration</code>,
              })}
            </>
          ) : (
            t('Demo model se neukládá; v modelu otevřeném ze složky se SQL zapíše vedle něj.')
          )}
        {saved && <strong> {saved}</strong>}
      </p>

      <h3>{t('DDL ({n} tabulek)', { n: model.tables.length })}</h3>
      <SqlOutput sql={model.tables.length ? ddl.sql : ''} problems={ddl.problems} dialect={dialect} fileName={`ddl-${dialect}.sql`} empty="Model nemá žádné tabulky." />

      <h3>
        {t('Pořadí plnění ({n} mappingů v {stages} {word})', { n: plan.steps.length, stages: plan.stages, word: tp(plan.stages, 'etapě', 'etapách', 'etapách') })}
      </h3>
      {plan.steps.length === 0 ? (
        <p className="muted small">{t('Model nemá žádné mappingy.')}</p>
      ) : (
        <>
          <p className="muted small">
            {t('Mapping se spouští až po mappingech, které plní jeho zdroje. Mappingy stejné etapy na sobě nezávisejí a mohou běžet souběžně.')}
          </p>
          {plan.cycles.length > 0 && (
            <p className="warn-text small">
              {t('Mappingy na sobě závisejí v kruhu ({cycles}); pořadí je v těchto místech jen podle vrstev.', { cycles: plan.cycles.map((c) => `${c.before} ↔ ${c.mapping}`).join(', ') })}
            </p>
          )}
          <table className="grid compact load-plan">
            <thead>
              <tr>
                <th>#</th>
                <th>{t('Etapa')}</th>
                <th>{t('Mapping')}</th>
                <th>{t('Cíl')}</th>
                <th>{t('Vzor plnění')}</th>
                <th>{t('Čeká na')}</th>
                <th>{t('Zdroje bez mappingu')}</th>
              </tr>
            </thead>
            <tbody>
              {plan.steps.map((s, i) => (
                <tr key={s.mapping} className={i > 0 && plan.steps[i - 1].stage !== s.stage ? 'stage-start' : ''}>
                  <td>{s.order}</td>
                  <td>{s.stage}</td>
                  <td>
                    <code>{s.mapping}</code>
                  </td>
                  <td>
                    <code>{s.targetName}</code>
                  </td>
                  <td>{LOAD_PATTERNS.find((p) => p.id === s.pattern)?.label ?? s.pattern}</td>
                  <td>{s.dependsOn.join(', ') || <span className="muted">–</span>}</td>
                  <td className="muted">{s.externalSources.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h3>{t('Plnicí SQL ({n} mappingů, v pořadí podle zdrojů)', { n: model.mappings.length })}</h3>
      {otherDialects > 0 && (
        <p className="warn-text small">
          {t('{n} z mappingů má Source SQL psané pro jiný dialekt, než je zvolený. Vygenerovaná část se přizpůsobí, ručně psaná ne.', { n: otherDialects })}
        </p>
      )}
      <SqlOutput
        sql={load.sql}
        problems={load.problems.filter((p) => !p.message.includes(t('nepřekládají')))}
        dialect={dialect}
        fileName={`load-${dialect}.sql`}
        empty="Model nemá žádné mappingy."
      />

      <h3>{t('Kontroly kvality dat ({n})', { n: quality.length })}</h3>
      <p className="muted small">
        {t('Vyplývají z modelu: primární a business klíč je unikátní (u verzovaných tabulek má klíč jednu aktuální verzi) a cizí klíč má svůj řádek v nadřízené tabulce. Dotaz vrací řádky, které pravidlo porušují. Stejné kontroly běží po každé dávce v záložce Test.')}
      </p>
      <SqlOutput sql={qualityScript(quality)} problems={[]} dialect={dialect} fileName={`tests-${dialect}.sql`} empty="Model nemá klíče ani vazby, které by šlo kontrolovat." />
    </div>
  );
}
