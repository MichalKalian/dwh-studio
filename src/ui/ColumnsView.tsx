import { Fragment, useMemo, useState } from 'react';
import { columnUsage, unifyDescriptions, type ColumnUse } from '../core/columnusage.ts';
import { t, tp } from '../core/i18n.ts';
import type { Column, Model } from '../core/types.ts';
import { useFlag } from './prefs.ts';
import type { ModelStore } from './useModelStore.ts';
import { ViewBar } from './ViewBar.tsx';

interface Props {
  model: Model;
  store: ModelStore;
  /** Code of the column to show when the view is opened from a table. */
  initialQuery: string;
  /** Opens a table (by uid) in the tables view. */
  onOpenTable: (uid?: string) => void;
}

/**
 * Columns of the whole model by their code: in how many tables a column is, where, and how it is
 * described there. Differing descriptions of the same column are found and unified here.
 */
export function ColumnsView({ model, store, initialQuery, onOpenTable }: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [onlyDifferent, setOnlyDifferent] = useFlag('columns.onlyDifferent');
  const [withStandard, setWithStandard] = useFlag('columns.withStandard');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set(initialQuery ? [initialQuery] : []));
  const usage = useMemo(() => columnUsage(model), [model]);
  const q = query.trim().toLowerCase();
  // A column opened from a table is shown whatever the filters say.
  const shown = usage.filter(
    (u) => u.code === initialQuery || ((withStandard || !u.standard) && (!onlyDifferent || u.inconsistent) && (!q || u.code.toLowerCase().includes(q) || u.names.some((n) => n.toLowerCase().includes(q)))),
  );
  const different = usage.filter((u) => u.inconsistent && !u.standard).length;
  const toggle = (code: string) => setOpen(new Set(open.has(code) ? [...open].filter((c) => c !== code) : [...open, code]));

  const editable = (column: Column) => (column.origin ?? 'user') === 'user';
  const edit = (use: ColumnUse, patch: Partial<Column>) =>
    store.actions.updateTable({ ...use.table, columns: use.table.columns.map((c) => (c === use.column ? { ...c, ...patch } : c)) });
  /** One description, the note that it is missing, or the number of variants. */
  const summary = (values: string[]) =>
    values.length > 1 ? (
      <span className="warn-text">
        {values.length} {tp(values.length, 'popis', 'různé popisy', 'různých popisů')}
      </span>
    ) : values[0] ? (
      values[0]
    ) : (
      <span className="muted">{t('⚠ chybí popis')}</span>
    );

  return (
    <div className="page">
      <ViewBar>
        <input placeholder={t('Hledat sloupec podle kódu nebo názvu…')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <select value={onlyDifferent ? 'different' : 'all'} onChange={(e) => setOnlyDifferent(e.target.value === 'different')} title={t('Jen sloupce, které mají v různých tabulkách různý popis nebo ho někde nemají')}>
          <option value="all">{t('Všechny popisy')}</option>
          <option value="different">{t('Jen s rozdílným popisem')}</option>
        </select>
        <select value={withStandard ? 'standard' : 'own'} onChange={(e) => setWithStandard(e.target.value === 'standard')} title={t('Zobrazí i sloupce, které tabulkám dává jejich typ (klíče, auditní sloupce); jejich popis se upravuje v typu tabulky')}>
          <option value="own">{t('Vlastní sloupce')}</option>
          <option value="standard">{t('Včetně standardních')}</option>
        </select>
        <span className="hint">
          {shown.length} {tp(shown.length, 'sloupec', 'sloupce', 'sloupců')} · {t('{different} s rozdílným popisem', { different })}
        </span>
      </ViewBar>
      <ViewBar align="right">
        <button disabled={shown.length === 0} onClick={() => setOpen(open.size ? new Set() : new Set(shown.map((u) => u.code)))}>
          {open.size ? t('Sbalit vše') : t('Rozbalit vše')}
        </button>
      </ViewBar>
      <p className="muted small">
        {t('Sloupec se stejným kódem je tentýž údaj, ať je v kterékoli tabulce. Tady je vidět, v kolika tabulkách je a jak je kde popsaný. Řádek rozbalíte kliknutím; popis jde upravit u každého výskytu, nebo jeden vybrat a dát ho všem.')}
      </p>
      {shown.length === 0 ? (
        <p className="muted">{t('Žádný sloupec neodpovídá filtru.')}</p>
      ) : (
        <div className="grid-scroll">
          <table className="grid usage-grid">
            <thead>
              <tr>
                <th>{t('Kód')}</th>
                <th>{t('Název')}</th>
                <th title={t('V kolika tabulkách sloupec je')}>{t('Užití')}</th>
                <th>{t('Datový typ')}</th>
                <th>{t('Popis EN')}</th>
                <th>{t('Popis CZ')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((u) => (
                <Fragment key={u.code}>
                  <tr className={`usage-row ${open.has(u.code) ? 'open' : ''} ${u.inconsistent && !u.standard ? 'finding-warning' : ''}`} onClick={() => toggle(u.code)}>
                    <td>
                      <button className="fold-toggle" aria-expanded={open.has(u.code)} title={open.has(u.code) ? t('Sbalit výskyty') : t('Rozbalit výskyty')}>
                        <span className="arrow">{open.has(u.code) ? '▾' : '▸'}</span> <code>{u.code}</code>
                      </button>
                    </td>
                    <td>{u.names.join(' / ')}</td>
                    <td>{u.uses.length}×</td>
                    <td className={u.types.length > 1 ? 'warn-text' : ''} title={u.types.length > 1 ? t('Sloupec má v různých tabulkách různý datový typ') : undefined}>
                      {u.types.join(' / ')}
                    </td>
                    <td className="small">{summary(u.descriptionsEn)}</td>
                    <td className="small">{summary(u.descriptionsCz)}</td>
                  </tr>
                  {open.has(u.code) &&
                    u.uses.map((use) => {
                      const descriptions = { descriptionEn: use.column.descriptionEn, descriptionCz: use.column.descriptionCz };
                      const changes = unifyDescriptions(model, u.code, descriptions);
                      return (
                        <tr key={use.table.uid ?? use.table.code} className="usage-use">
                          <td colSpan={2}>
                            <button className="link" title={t('Otevřít tabulku')} onClick={() => onOpenTable(use.table.uid)}>
                              {use.table.code}
                            </button>{' '}
                            <span className="muted">{use.table.name}</span>
                            {use.column.origin === 'standard' && <span className="badge">{t('standard')}</span>}
                            {use.column.origin === 'historized' && <span className="badge">{t('z domény')}</span>}
                          </td>
                          <td>
                            <button
                              className="small"
                              disabled={changes.length === 0}
                              title={t('Dá anglický i český popis z tohoto řádku všem výskytům sloupce {code} (kromě standardních sloupců a sloupců přebíraných z domény)', { code: u.code })}
                              onClick={() => store.actions.updateTables(changes)}
                            >
                              {t('Použít všude')}
                            </button>
                          </td>
                          <td>{use.column.type}</td>
                          {(['descriptionEn', 'descriptionCz'] as const).map((field) => (
                            <td key={field} className={use.column[field] ? '' : 'cell-finding info'}>
                              {editable(use.column) ? (
                                <textarea
                                  rows={1}
                                  lang={field === 'descriptionEn' ? 'en' : 'cs'}
                                  placeholder={t('⚠ chybí popis')}
                                  value={use.column[field] ?? ''}
                                  onChange={(e) => edit(use, { [field]: e.target.value || undefined })}
                                />
                              ) : (
                                <span className="muted small">{use.column[field] || t('⚠ chybí popis')}</span>
                              )}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
