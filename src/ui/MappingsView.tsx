import { tj } from './rich.tsx';
import { useEffect, useMemo, useState } from 'react';
import { DELETE, ask } from './ask.tsx';
import { mapFromSource, matchByName, sourceColumns } from '../core/mapsource.ts';
import type { SqlCheck } from '../core/sqlcheck.ts';
import {
  SOURCE_ALIAS,
  createMapping,
  detectSources,
  effectiveDialect,
  expressionOf,
  orphanColumns,
  prefillExpressions,
  setExpression,
  sourceSqlSkeleton,
} from '../core/mappings.ts';
import { groupByLayer } from '../core/layers.ts';
import { mappingColumnLineage } from '../core/lineage.ts';
import { formatSql } from '../core/sqlformat.ts';
import { loadSql, qualifiedName } from '../core/sqlgen.ts';
import { LOAD_PATTERNS, SQL_DIALECTS, type Column, type LoadPattern, type Mapping, type Model, type SqlDialect } from '../core/types.ts';
import { columnFindings, type Issue } from '../core/validate.ts';
import { FindingMark } from './TableEditor.tsx';
import { useKeys } from './shortcuts.tsx';
import { StandardRow } from './StandardRow.tsx';
import { DUCKDB_SOURCE, checkSql } from './duckdb.ts';
import { useFlag } from './prefs.ts';
import { useCommands } from './commands.ts';
import { SqlEditor } from './SqlEditor.tsx';
import { modelSqlSchema } from './sqlSchema.ts';
import { SqlOutput } from './SqlOutput.tsx';
import { StatusDot, StatusFields, StatusFilter, matchesStatus } from './StatusFields.tsx';
import { LayerHeading, listKeyDown, useFolded } from './LayerList.tsx';
import { SideResizer } from './Resize.tsx';
import { ViewBar } from './ViewBar.tsx';
import type { ModelStore } from './useModelStore.ts';
import { t } from '../core/i18n.ts';

interface Props {
  model: Model;
  store: ModelStore;
  issues: Issue[];
  /** uid of the selected mapping. */
  selected?: string;
  onSelect: (uid?: string) => void;
  onOpenTable: (uid?: string) => void;
}

const dialectLabel = (id: string) => SQL_DIALECTS.find((d) => d.id === id)?.label ?? id;

export function MappingsView({ model, store, issues, selected, onSelect, onOpenTable }: Props) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [newTarget, setNewTarget] = useState('');

  const layers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = model.mappings.filter((m) => matchesStatus(m.status, status) && (!q || m.id.toLowerCase().includes(q) || m.target.toLowerCase().includes(q)));
    return groupByLayer(filtered, (m) => model.tables.find((t) => t.code === m.target), model);
  }, [model, query, status]);

  const issueCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const i of issues) if (i.mapping && i.level !== 'info') counts.set(i.mapping, (counts.get(i.mapping) ?? 0) + 1);
    return counts;
  }, [issues]);
  const issueCount = (id: string) => issueCounts.get(id) ?? 0;
  const [folded, toggleLayer] = useFolded('mappings');
  const [hideSide, setHideSide] = useFlag('hideSidebar');
  const hidden = (layer: string) => folded.has(layer) && !query.trim();
  const shown = layers.reduce((n, l) => n + l.items.length, 0);
  const targets = useMemo(() => new Set(model.mappings.map((m) => m.target)), [model.mappings]);
  const mapping = model.mappings.find((m) => m.uid === selected);

  const create = () => {
    const target = model.tables.find((t) => t.code === newTarget);
    if (!target) return;
    const m = createMapping(target, model);
    store.actions.addMapping(m);
    setNewTarget('');
    onSelect(m.uid);
  };
  useKeys((e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== 'KeyN') return;
    e.preventDefault();
    // Without a target table there is nothing to create yet: go and choose one.
    if (newTarget) create();
    else document.querySelector<HTMLSelectElement>('.view-bar select')?.focus();
  });

  // A new mapping starts with its target table: the command goes to the field that chooses it.
  useCommands({ 'new-mapping': () => setTimeout(() => document.querySelector<HTMLSelectElement>('.view-bar .new-mapping select, .view-bar select')?.focus(), 0) });

  return (
    <div className="split">
      <ViewBar>
        <input placeholder={t('Hledat mapping…')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <StatusFilter value={status} onChange={setStatus} />
        <span className="hint">{shown === model.mappings.length ? t('{shown} mappingů', { shown }) : t('{shown} z {n} mappingů', { shown, n: model.mappings.length })}</span>
      </ViewBar>
      <ViewBar align="right" className="new-mapping">
        <select value={newTarget} onChange={(e) => setNewTarget(e.target.value)} title={t('Tabulka, kterou nový mapping plní')}>
          <option value="">{t('Cílová tabulka nového mappingu…')}</option>
          {model.tables.map((it) => (
            <option key={it.uid} value={it.code}>
              {it.code} – {it.name}
              {targets.has(it.code) ? t(' (má mapping)') : ''}
            </option>
          ))}
        </select>
        <button className="primary" disabled={!newTarget} onClick={create} title={newTarget ? t('Alt+N') : t('Nejdřív vyberte cílovou tabulku')}>
          {t('+ Nový mapping')}
        </button>
      </ViewBar>
      <aside className="sidebar">
        <nav className="table-list" onKeyDown={listKeyDown}>
          {layers.length === 0 && <p className="muted small pad">{t('Žádné mappingy.')}</p>}
          {layers.map(({ layer, items }) => (
            <div key={layer.code}>
              <LayerHeading layer={layer} count={items.length} folded={hidden(layer.code)} onToggle={() => toggleLayer(layer.code)} />
              {(hidden(layer.code) ? [] : items).map((m) => (
                <button key={m.uid} className={`table-item ${m.uid === selected ? 'active' : ''}`} onClick={() => onSelect(m.uid)}>
                  <span className="code">{m.id}</span>
                  <StatusDot status={m.status} />
                  {issueCount(m.id) > 0 && <span className="badge warn">{issueCount(m.id)}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <SideResizer />
      </aside>
      <section className="content">
        {mapping ? (
          <MappingEditor
            key={mapping.uid}
            mapping={mapping}
            model={model}
            store={store}
            issues={issues.filter((i) => i.mapping === mapping.id)}
            onClose={() => onSelect(undefined)}
            onOpenTable={onOpenTable}
          />
        ) : (
          <div className="empty">
            <p>{t('Vyberte mapping vlevo nebo založte nový pro cílovou tabulku.')}</p>
            {hideSide && (
              <p>
                <button onClick={() => setHideSide(false)}>{t('Zobrazit seznam vlevo (Alt+B)')}</button>
              </p>
            )}
            <p className="muted small">
              {t('Mapping popisuje, jak se tabulka plní: vzor plnění, Source SQL a výraz pro každý cílový sloupec.')}{' '}
              {t('{n} mappingů · výchozí dialekt {dialect}', { n: model.mappings.length, dialect: dialectLabel(model.manifest.sqlDialect) })}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

interface EditorProps {
  mapping: Mapping;
  model: Model;
  store: ModelStore;
  issues: Issue[];
  onClose: () => void;
  onOpenTable: (uid?: string) => void;
}

function MappingEditor({ mapping, model, store, issues, onClose, onOpenTable }: EditorProps) {
  const [newSource, setNewSource] = useState('');
  const [newAlias, setNewAlias] = useState('');
  const [showSql, setShowSql] = useState(false);
  const [hideStandard, setHideStandard] = useFlag('hideStandardColumns');
  /** Checking the SQL in DuckDB while it is written; off by default, because it downloads the database. */
  const [checking, setChecking] = useFlag('checkSqlInDuckDb');
  const [check, setCheck] = useState<SqlCheck | { pending: true } | { failed: string }>();
  useEffect(() => {
    if (!checking || !mapping.sourceSql.trim()) {
      setCheck(undefined);
      return;
    }
    let cancelled = false;
    // Wait for a pause in typing; an older answer must not overwrite a newer one.
    const timer = setTimeout(() => {
      setCheck((c) => c ?? { pending: true });
      checkSql(model, mapping)
        .then((result) => !cancelled && setCheck(result))
        .catch((e: unknown) => !cancelled && setCheck({ failed: e instanceof Error ? e.message : String(e) }));
    }, 700);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [checking, model, mapping]);

  const sourceCols = useMemo(() => sourceColumns(mapping, model), [mapping, model]);
  const columnSources = useMemo(() => mappingColumnLineage(mapping, model), [mapping, model]);
  const byColumn = useMemo(() => columnFindings(issues.filter((i) => i.level !== 'info')), [issues]);
  /** Standard columns the load pattern fills by itself: nothing to see or do there, so they can be folded away. */
  const foldable = (c: Column) => c.origin === 'standard' && !expressionOf(mapping, c.code).trim() && !byColumn.has(c.code);
  /** Maps target columns from source columns and says which ones the Source SQL could not take. */
  const mapSources = (pairs: Parameters<typeof mapFromSource>[1]) => {
    if (pairs.length === 0) {
      void ask.alert(t('Žádný další sloupec zdrojových tabulek se podle kódu ani názvu neshoduje s nenamapovaným cílovým sloupcem.'));
      return;
    }
    const result = mapFromSource(mapping, pairs, model);
    commit(result.mapping);
    if (result.manual.length) void ask.alert(t('Source SQL nemá jednoduchý vnější SELECT … FROM (například obsahuje UNION), proto do něj nešlo doplnit: {p0}. Doplňte je ručně.', { p0: result.manual.join(', ') }));
  };

  const commit = (next: Mapping) => store.actions.updateMapping(next);
  const target = model.tables.find((t) => t.code === mapping.target);
  const dialect = effectiveDialect(mapping, model);
  const pattern = LOAD_PATTERNS.find((p) => p.id === mapping.pattern);
  const orphans = orphanColumns(mapping, target);
  const mappedCount = target ? target.columns.filter((c) => expressionOf(mapping, c.code).trim()).length : 0;
  const idTaken = model.mappings.some((m) => m.uid !== mapping.uid && m.id === mapping.id);

  const schema = useMemo(() => modelSqlSchema(model), [model.tables, model.standards, model.manifest]);

  const addSource = () => {
    const table = newSource.trim();
    if (!table || mapping.sources.some((s) => s.table === table)) return;
    const alias = newAlias.trim();
    commit({ ...mapping, sources: [...mapping.sources, alias ? { table, alias } : { table }] });
    setNewSource('');
    setNewAlias('');
  };

  const detect = () => {
    const found = detectSources(mapping.sourceSql, model, mapping.target);
    const added = found.filter((f) => !mapping.sources.some((s) => s.table === f.table));
    if (added.length === 0) {
      void ask.alert(t('V Source SQL nejsou žádné další tabulky modelu.'));
      return;
    }
    commit({ ...mapping, sources: [...mapping.sources, ...added] });
  };

  const skeleton = async () => {
    if (mapping.sourceSql.trim() && !(await ask.confirm(t('Přepsat stávající Source SQL kostrou vygenerovanou ze zdrojů?'), { ok: t('Přepsat') }))) return;
    commit({ ...mapping, sourceSql: sourceSqlSkeleton(mapping, model) });
  };

  const generated = useMemo(() => (showSql ? loadSql(mapping, model) : undefined), [showSql, mapping, model]);

  return (
    <div className="editor">
      <div className="editor-head">
        <div>
          <h2>{t('Mapping')} {mapping.id || t('(bez ID)')}</h2>
          <div className="muted">
            →{' '}
            {target ? (
              <button className="link" onClick={() => onOpenTable(target.uid)}>
                {qualifiedName(target, model)}
              </button>
            ) : (
              <span className="warn-text">{mapping.target || t('cílová tabulka není zadána')}</span>
            )}{' '}
            · {pattern?.label ?? mapping.pattern} · {dialectLabel(dialect)}
          </div>
        </div>
        <button
          className="danger"
          onClick={async () => {
            if (await ask.confirm(`Smazat mapping ${mapping.id}?`, DELETE)) {
              store.actions.deleteMapping(mapping.uid!);
              onClose();
            }
          }}
        >
          {t('Smazat')}
        </button>
      </div>

      <div className="grid-form">
        <label>
          {t('Cílová tabulka')}
          <select value={target ? mapping.target : ''} onChange={(e) => commit({ ...mapping, target: e.target.value })}>
            {!target && <option value="">{mapping.target ? `${mapping.target} (neexistuje)` : t('Vyberte…')}</option>}
            {model.tables.map((t) => (
              <option key={t.uid} value={t.code}>
                {t.code} – {t.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('Vzor plnění')}
          <select value={mapping.pattern} onChange={(e) => commit({ ...mapping, pattern: e.target.value as LoadPattern })}>
            {!pattern && <option value={mapping.pattern}>{mapping.pattern} {t('(neznámý)')}</option>}
            {LOAD_PATTERNS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          {pattern && <span className="muted small">{t(pattern.description)}</span>}
          {(mapping.pattern === 'merge' || mapping.pattern === 'scd2') && (
            <span className="inline check small" title={t('Zapněte, když Source SQL vrací vždy všechny platné záznamy. Záznam, který v něm chybí, se pak označí jako smazaný (merge) nebo se uzavře jeho aktuální verze (SCD2). U přírůstkového zdroje nechte vypnuté.')}>
              <input type="checkbox" checked={!!mapping.detectDeletes} onChange={(e) => commit({ ...mapping, detectDeletes: e.target.checked || undefined })} /> {t('zdroj je úplný: chybějící záznamy označit jako smazané')}
            </span>
          )}
        </label>
        <label>
          {t('SQL dialekt')}
          <select value={mapping.dialect ?? ''} onChange={(e) => commit({ ...mapping, dialect: (e.target.value || undefined) as SqlDialect | undefined })}>
            <option value="">{t('Podle modelu ({dialect})', { dialect: dialectLabel(model.manifest.sqlDialect) })}</option>
            {SQL_DIALECTS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
          <span className="muted small">{t('Ručně psané Source SQL se při změně dialektu nepřekládá.')}</span>
        </label>
        <label>
          {t('ID (název souboru)')}
          <div className="row tight">
            <input
              className={mapping.idLocked ? 'locked' : ''}
              value={mapping.id}
              onChange={(e) => commit({ ...mapping, id: e.target.value.replace(/[^A-Za-z0-9_.-]/g, '_'), idLocked: true })}
            />
            {mapping.idLocked && (
              <button type="button" title={t('ID zase generovat podle standardu pojmenování')} onClick={() => commit({ ...mapping, idLocked: undefined })}>
                {t('Podle standardu')}
              </button>
            )}
          </div>
          {idTaken ? (
            <span className="warn-text small">{t('Toto ID už má jiný mapping.')}</span>
          ) : (
            <span className="muted small">
              {mapping.idLocked ? t('Zadáno ručně.') : t('Podle standardu {mappingTemplate}.', { mappingTemplate: model.manifest.naming.mappingTemplate })} {tj('Soubor {file}', { file: <code>mappings/{mapping.id}.yaml</code> })}
            </span>
          )}
        </label>
        <label className="span2">
          {t('Popis')}
          <textarea rows={2} value={mapping.description ?? ''} onChange={(e) => commit({ ...mapping, description: e.target.value || undefined })} />
        </label>
        <StatusFields status={mapping.status} note={mapping.note} onChange={(patch) => commit({ ...mapping, ...patch })} />
      </div>

      <h3>{t('Zdroje')}</h3>
      <div className="chips">
        {mapping.sources.map((s) => {
          const table = model.tables.find((t) => t.code === s.table);
          return (
            <span key={s.table} className="chip source-chip" title={table ? table.name : t('Tabulka mimo model (externí zdroj)')}>
              {table ? (
                <button className="link" onClick={() => onOpenTable(table.uid)}>
                  {s.table}
                </button>
              ) : (
                <code>{s.table}</code>
              )}
              {s.alias && <span className="muted"> {s.alias}</span>}
              <button className="chip-x" title={t('Odebrat zdroj')} onClick={() => commit({ ...mapping, sources: mapping.sources.filter((x) => x.table !== s.table) })}>
                ✕
              </button>
            </span>
          );
        })}
        {mapping.sources.length === 0 && <span className="muted small">{t('Zatím žádné zdroje.')}</span>}
      </div>
      <form
        className="row add-row"
        onSubmit={(e) => {
          e.preventDefault();
          addSource();
        }}
      >
        <input list="source-tables" placeholder={t('Zdrojová tabulka (z modelu nebo externí)')} value={newSource} onChange={(e) => setNewSource(e.target.value)} />
        <datalist id="source-tables">
          {model.tables
            .filter((t) => t.code !== mapping.target)
            .map((t) => (
              <option key={t.uid} value={t.code}>
                {t.name}
              </option>
            ))}
        </datalist>
        <input className="alias" placeholder={t('Alias')} value={newAlias} onChange={(e) => setNewAlias(e.target.value)} />
        <button type="submit" disabled={!newSource.trim()}>
          {t('+ Přidat zdroj')}
        </button>
        <button type="button" disabled={!mapping.sourceSql.trim()} onClick={detect} title={t('Najde tabulky modelu použité ve FROM a JOIN')}>
          {t('Zjistit ze SQL')}
        </button>
        <button type="button" disabled={mapping.sources.length === 0} onClick={skeleton} title={t('Vytvoří SELECT ze zdrojů jako výchozí bod')}>
          {t('Kostra SQL ze zdrojů')}
        </button>
      </form>

      <div className="row spread">
        <h3>{t('Source SQL')}</h3>
        <button
          disabled={!mapping.sourceSql.trim() || formatSql(mapping.sourceSql) === mapping.sourceSql}
          onClick={() => commit({ ...mapping, sourceSql: formatSql(mapping.sourceSql) })}
          title={t('Klíčová slova velkými písmeny, každá klauzule a každý sloupec na vlastním řádku. Mění jen mezery a velikost písmen klíčových slov.')}
        >
          {t('Formátovat SQL')}
        </button>
      </div>
      <SqlEditor
        value={mapping.sourceSql}
        onChange={(sourceSql) => commit({ ...mapping, sourceSql })}
        dialect={dialect}
        schema={schema}
        placeholder={t('SELECT … FROM … – dotaz, který vrátí zdrojové řádky')}
      />
      <div className="row sql-check">
        <label className="inline check small" title={t('Dotaz i výrazy sloupců se průběžně kontrolují proti tabulkám modelu v databázi DuckDB v prohlížeči. Při prvním zapnutí se DuckDB stáhne z {DUCKDB_SOURCE} (asi 36 MB).', { DUCKDB_SOURCE })}>
          <input type="checkbox" checked={checking} onChange={(e) => setChecking(e.target.checked)} /> {t('kontrolovat SQL v DuckDB')}
        </label>
        {check && 'pending' in check && <span className="muted small">{t('kontroluji…')}</span>}
        {check && 'failed' in check && <span className="warn-text small">{t('Kontrolu se nepodařilo spustit: {reason}', { reason: check.failed })}</span>}
        {check && 'ok' in check && check.ok && <span className="ok-text small">{t('✓ SQL i výrazy sloupců jsou v pořádku')}</span>}
        {check && 'ok' in check && !check.ok && (
          <span className="err-text small">
            ✗ {check.part === 'expressions' ? t('Výrazy sloupců: ') : check.line ? t('Řádek {line}: ', { line: check.line }) : ''}
            {check.message}
          </span>
        )}
        {checking && dialect !== 'duckdb' && check && 'ok' in check && !check.ok && (
          <span className="muted small">{t('(SQL je psané pro {dialect}; funkci, kterou DuckDB nezná, hlásí jako chybu i když v cílové databázi funguje)', { dialect: dialectLabel(dialect) })}</span>
        )}
      </div>
      <p className="muted small">
        {tj('Zvýraznění podle dialektu {dialect}. Ctrl+mezerník nabídne tabulky a sloupce modelu. Výrazy sloupců níže se na výsledek dotazu odkazují aliasem {alias}.', { dialect: dialectLabel(dialect), alias: <code>{SOURCE_ALIAS}</code> })}
      </p>

      <div className="row spread">
        <h3>{t('Sloupce')}</h3>
        <div className="row">
          {target && (
            <span className="muted small">
              {t('namapováno {mapped} z {all}', { mapped: mappedCount, all: target.columns.length })}
            </span>
          )}
          <button
            disabled={!target || sourceCols.length === 0}
            onClick={() => target && mapSources(matchByName(mapping, target, model))}
            title={t('Nenamapovaným sloupcům najde ve zdrojových tabulkách sloupec se stejným kódem nebo názvem, doplní ho do Source SQL a nastaví výraz.')}
          >
            {t('Spárovat se zdroji podle názvu')}
          </button>
          <button
            disabled={!target}
            onClick={() => target && commit(prefillExpressions(mapping, target))}
            title={t('Prázdným sloupcům (mimo standardní) doplní {SOURCE_ALIAS}.<kód sloupce>', { SOURCE_ALIAS })}
          >
            {t('Předvyplnit {alias}.<kód>', { alias: SOURCE_ALIAS })}
          </button>
        </div>
      </div>
      {target ? (
        <table className="grid">
          <thead>
            <tr>
              <th>{t('Cílový sloupec')}</th>
              <th>{t('Datový typ')}</th>
              <th>{t('Výraz')}</th>
              {sourceCols.length > 0 && <th title={t('Vyberte sloupec zdrojové tabulky: doplní se do Source SQL a nastaví se výraz')}>{t('Ze zdroje')}</th>}
            </tr>
          </thead>
          <tbody>
            <StandardRow
              count={target.columns.filter(foldable).length}
              hidden={hideStandard}
              onToggle={setHideStandard}
              colSpan={sourceCols.length > 0 ? 4 : 3}
              title={t('Skryje standardní sloupce bez výrazu (doplní je vzor plnění)')}
            />
            {target.columns
              .filter((c) => !(hideStandard && foldable(c)))
              .map((c) => (
              <tr key={c.code} className={`${c.origin === 'standard' ? 'fixed' : ''} ${byColumn.has(c.code) ? `finding-${byColumn.get(c.code)!.level}` : ''}`}>
                <td title={c.name}>
                  <code>{c.code}</code>
                  <FindingMark finding={byColumn.get(c.code)} />
                  {c.pk && <span className="badge">PK</span>}
                  {c.bk && <span className="badge">BK</span>}
                  {c.origin === 'standard' && <span className="badge">{t('standard')}</span>}
                  {columnSources.get(c.code) && (
                    <div className="muted small lineage-hint" title={t('Sloupce zdrojových tabulek, ze kterých se hodnota počítá (podle Source SQL a výrazu)')}>
                      ← {columnSources.get(c.code)!.map((r) => `${r.table}.${r.column}`).join(', ')}
                    </div>
                  )}
                </td>
                <td className="small">
                  {c.type}
                  {c.nullable === false && <span className="muted"> {t('not null')}</span>}
                </td>
                <td>
                  <input
                    className="expr"
                    spellCheck={false}
                    placeholder={c.origin === 'standard' ? t('doplní vzor plnění') : ''}
                    value={expressionOf(mapping, c.code)}
                    onChange={(e) => commit(setExpression(mapping, c.code, e.target.value))}
                  />
                </td>
                {sourceCols.length > 0 && (
                  <td className="from-source">
                    <select
                      value=""
                      onChange={(e) => {
                        const source = sourceCols[Number(e.target.value)];
                        if (source) mapSources([{ target: c.code, source }]);
                      }}
                    >
                      <option value="">{t('vybrat…')}</option>
                      {sourceCols.map((s, i) => (
                        <option key={i} value={i}>
                          {s.alias}.{s.column}
                        </option>
                      ))}
                    </select>
                  </td>
                )}
              </tr>
            ))}
            {orphans.map((c) => (
              <tr key={`orphan-${c.target}`} className="orphan">
                <td>
                  <code>{c.target}</code>
                  <span className="badge err">{t('není v tabulce')}</span>
                </td>
                <td />
                <td colSpan={sourceCols.length > 0 ? 2 : 1}>
                  <div className="row tight">
                    <input className="expr" spellCheck={false} value={c.expression} onChange={(e) => commit(setExpression(mapping, c.target, e.target.value))} />
                    <button title={t('Odebrat')} onClick={() => commit(setExpression(mapping, c.target, ''))}>
                      ✕
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="warn-text">{t('Vyberte existující cílovou tabulku.')}</p>
      )}
      <p className="muted small">
        {t('Standardní sloupce (surrogate klíč, auditní sloupce, platnost od–do) doplní vzor plnění při generování SQL. Výraz u nich vyplňte, jen pokud má hodnota přijít ze zdroje.')}
      </p>

      <h3>
        <button className="link plain" onClick={() => setShowSql(!showSql)}>
          {showSql ? '▾' : '▸'} {t('Plnicí SQL')}
        </button>
      </h3>
      {generated && (
        <>
          <p className="muted small">
            {t('Vygenerováno podle vzoru {pattern} pro {dialect}. Standardní sloupce bez výrazu (časová razítka, dávka, platnost, hash) doplňuje vzor; surrogate klíč generuje databáze.', { pattern: pattern?.label ?? mapping.pattern, dialect: dialectLabel(dialect) })}
          </p>
          <SqlOutput sql={generated.sql} problems={generated.sql ? [] : generated.problems} dialect={dialect} fileName={`${mapping.id}.sql`} />
        </>
      )}

      {issues.length > 0 && (
        <>
          <h3>{t('Kontrola')}</h3>
          <ul className="issues">
            {issues.map((i, n) => (
              <li key={n} className={i.level}>
                {i.message}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
