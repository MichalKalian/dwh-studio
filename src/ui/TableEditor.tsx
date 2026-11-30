import { useEffect, useMemo, useState } from 'react';
import { DELETE, ask } from './ask.tsx';
import { deriveTable, suggestedNextType } from '../core/derive.ts';
import { blocking, columnImpact, impactLines, tableImpact, type ImpactItem } from '../core/impact.ts';
import { dataFlow, tableColumnLineage } from '../core/lineage.ts';
import {
  baseCodeOf,
  createContext as createModelContext,
  endsWithPeriod,
  findTableType,
  duplicateTable,
  moveColumns,
  newUserColumn,
  updateTableHeader,
} from '../core/tables.ts';
import { mainArea } from '../core/diagram.ts';
import { createMapping } from '../core/mappings.ts';
import { qualifiedName, tableScript, type CommentLanguage } from '../core/sqlgen.ts';
import { WORK_STATUSES, type Cardinality, type Column, type Model, type Relation, type Table, type WorkStatus } from '../core/types.ts';
import { cellFindings, cellKey, columnFindings, fieldFindings, relationFindings, type ColumnField, type Finding, type Issue, type TableField } from '../core/validate.ts';
import { FlowGraph } from './FlowGraph.tsx';
import { PASTE_FIELDS, isBlock, parseBlock, pasteColumns, type PasteField } from '../core/pastecolumns.ts';
import { ColumnResizer, useColumnWidths } from './Resize.tsx';
import { useQuickTables } from './quick.ts';
import { useKeys } from './shortcuts.tsx';
import { StandardRow } from './StandardRow.tsx';
import { useFlag, usePref } from './prefs.ts';
import { SqlOutput } from './SqlOutput.tsx';
import { StatusDot } from './StatusFields.tsx';
import { UnknownWords } from './UnknownWords.tsx';
import type { ModelStore } from './useModelStore.ts';
import { t, tx } from '../core/i18n.ts';

export const LOGICAL_TYPES = ['string(50)', 'string(100)', 'string(200)', 'text', 'integer', 'bigint', 'decimal(18,2)', 'decimal(38,10)', 'date', 'timestamp', 'boolean'];

interface Props {
  table: Table;
  model: Model;
  store: ModelStore;
  issues: Issue[];
  onSelect: (code?: string) => void;
  onOpenMapping: (uid?: string) => void;
  /** Opens a table that was just created (by uid; it is not in `model` yet). */
  onOpenUid: (uid?: string) => void;
  /** Opens the usage of a column (by code) across the model. */
  onOpenColumn: (code: string) => void;
}

const ORIGIN_LABEL: Record<string, string> = { standard: tx('standard'), historized: tx('z domény'), user: '' };

/** Marker of what the checks found about a row, with the messages on hover. */
export function FindingMark({ finding }: { finding?: Finding }) {
  if (!finding) return null;
  return (
    <span className={`finding-mark ${finding.level}`} title={finding.text}>
      !
    </span>
  );
}

/** The column whose flow is shown after jumping to another table from the flow graph. */
let flowJump: { table: string; column: string } | undefined;

export function TableEditor({ table, model, store, issues, onSelect, onOpenMapping, onOpenUid, onOpenColumn }: Props) {
  const ctx = useMemo(() => createModelContext(model), [model]);
  const type = findTableType(model.standards, table.type);
  const source = table.historizes ? model.tables.find((t) => t.code === table.historizes) : undefined;
  const [newColumn, setNewColumn] = useState('');
  /** Section of the editor that is open; remembered across tables. */
  const [section, setSection] = usePref('tableSection', 'columns');
  const showDdl = section === 'ddl';
  // Recommendations (missing descriptions…) stay on the Kontrola tab; marking them would mark every row.
  const byColumn = useMemo(() => columnFindings(issues.filter((i) => i.level !== 'info')), [issues]);
  const byRelation = useMemo(() => relationFindings(issues.filter((i) => i.level !== 'info')), [issues]);
  /** Codes of the tables every column code of this table is used in. */
  const usedIn = useMemo(() => {
    const own = new Set(table.columns.map((c) => c.code));
    const result = new Map<string, string[]>();
    for (const other of model.tables) for (const c of other.columns) if (own.has(c.code)) result.set(c.code, [...(result.get(c.code) ?? []), other.code]);
    return result;
  }, [model.tables, table.columns]);
  /** What was found about one cell of the grid; recommendations (a missing description) included. */
  const byCell = useMemo(() => cellFindings(issues), [issues]);
  /** Rows with a finding that belongs to no single cell get the mark at the name. */
  const byRow = useMemo(() => columnFindings(issues.filter((i) => i.level !== 'info' && !i.columnField)), [issues]);
  const cellOf = (c: Column, field: ColumnField): Finding | undefined => {
    const found = byCell.get(cellKey(c.code, field));
    if (found || c.origin === 'user' || (field !== 'descriptionEn' && field !== 'descriptionCz')) return found;
    // Descriptions of standard columns come from the table type; the check reports them once, for the type.
    return endsWithPeriod(c[field]) ? { level: 'warning', text: t('Popis končí tečkou. Opravíte ho v typu tabulky (Standardy), nebo všechny najednou tlačítkem „Odebrat tečky z popisů“ na záložce Kontrola.') } : undefined;
  };
  const cellClass = (f: Finding | undefined) => (f ? `cell-finding ${f.level}` : undefined);
  const cellNote = (f: Finding | undefined) => f && <span className={`cell-note ${f.level}`}>{f.text}</span>;
  // The few properties of a table are marked with everything found, recommendations included.
  const byField = useMemo(() => fieldFindings(issues), [issues]);
  const marked = (field: TableField) => (byField.has(field) ? ` has-finding ${byField.get(field)!.level}` : '');
  const fieldNote = (field: TableField) => byField.has(field) && <span className={`field-finding ${byField.get(field)!.level}`}>{byField.get(field)!.text}</span>;
  /** Worst level of the findings shown in a section, for the mark on its tab. */
  const sectionLevel = (found: Map<string, Finding>) => ([...found.values()].some((f) => f.level === 'error') ? 'has-error' : [...found.values()].some((f) => f.level === 'warning') ? 'has-warning' : '');
  const main = mainArea(table, model);
  const [hideStandard, setHideStandard] = useFlag('hideStandardColumns');
  const [commentPref] = usePref('ddlComments', 'en');
  const ddl = useMemo(
    () => (showDdl ? tableScript(table, model, model.manifest.sqlDialect, { foreignKeys: true, comments: commentPref === 'none' ? undefined : (commentPref as CommentLanguage) }) : undefined),
    [showDdl, table, model, commentPref],
  );

  const commit = (next: Table) => store.actions.updateTable(next);
  const header = (changes: { name?: string; type?: string; code?: string }) => commit(updateTableHeader(table, changes, ctx, source));

  const setColumns = (columns: Column[]) => commit({ ...table, columns });
  const updateColumn = (index: number, patch: Partial<Column>) => {
    const cols = table.columns.map((c, i) => {
      if (i !== index) return c;
      const next = { ...c, ...patch };
      if (patch.name !== undefined && !c.codeLocked) next.code = ctx.glossary.generate(patch.name, ctx.naming).code;
      if (patch.code !== undefined) next.codeLocked = true;
      return next;
    });
    setColumns(cols);
  };
  /** What the last paste of a block of cells did; shown under the grid until the next edit of the columns. */
  const [pasted, setPasted] = useState<string>();
  /** A block of cells from a spreadsheet goes into the grid from the field it was pasted in; a single value is left to the browser. */
  const pasteBlock = (e: React.ClipboardEvent, row: number | undefined, field: PasteField | undefined) => {
    const text = e.clipboardData.getData('text');
    if (!field || !isBlock(text)) return;
    e.preventDefault();
    const result = pasteColumns(table, row, field, parseBlock(text), ctx);
    if (result.changed || result.added) setColumns(result.columns);
    setPasted(
      result.skipped
        ? t('Vloženo ze schránky: {changed} upraveno, {added} přidáno, {skipped} přeskočeno (nový sloupec potřebuje název).', { changed: result.changed, added: result.added, skipped: result.skipped })
        : t('Vloženo ze schránky: {changed} upraveno, {added} přidáno.', { changed: result.changed, added: result.added }),
    );
  };
  const gridPaste = (e: React.ClipboardEvent) => {
    const td = (e.target as HTMLElement).closest('td');
    const tr = td?.closest('tr');
    if (!td || !tr || tr.dataset.index === undefined) return;
    pasteBlock(e, Number(tr.dataset.index), PASTE_FIELDS[[...tr.children].indexOf(td) - 1]);
  };
  const quick = useQuickTables(store.session?.storage.label, model.manifest.name);
  const favourite = quick.favourites.includes(table.uid!);
  const [widths, setWidth] = useColumnWidths('columns');
  /** A heading of the grid whose width can be dragged. */
  const sized = (id: string, label: string) => (
    <th style={widths[id] ? { width: widths[id] } : undefined}>
      {label}
      <ColumnResizer onResize={(w) => setWidth(id, w)} />
    </th>
  );
  /** Indices of the columns ticked for a bulk action. */
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [bulkType, setBulkType] = useState('');
  const SECTIONS = ['columns', 'relations', 'mappings', 'lineage', 'impact', 'ddl', 'checks'];
  /** What depends on the table; the count is on the tab of the section, the list is asked about before a delete. */
  const dependents = useMemo(() => tableImpact(model, table), [model, table]);
  const KEPT_BROKEN = t('Vazby a mappingy se nesmažou: zůstanou v modelu rozbité a ohlásí je Kontrola.');
  /** Removes columns; when something depends on them, it is listed and confirmed first. */
  const removeColumns = async (indices: number[]): Promise<boolean> => {
    // The copy in the historized table goes with the column by itself; that alone breaks nothing.
    const affected = indices.flatMap((i) =>
      blocking(columnImpact(model, table, table.columns[i].code))
        .filter((item) => item.kind !== 'history')
        .map((item) => ({ ...item, text: `${table.columns[i].code}: ${item.text}` })),
    );
    const question = indices.length === 1 ? t('Smazat sloupec {code}?', { code: table.columns[indices[0]].code }) : t('Smazat {n} vybraných sloupců?', { n: indices.length });
    if (affected.length || indices.length > 1) {
      const detail = affected.length ? `\n\n${t('Na sloupcích závisí:')}\n${impactLines(affected)}\n\n${KEPT_BROKEN}` : '';
      if (!(await ask.confirm(question + detail, DELETE))) return false;
    }
    setColumns(table.columns.filter((_, i) => !indices.includes(i)));
    return true;
  };
  useKeys((e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code === 'KeyC') {
      e.preventDefault();
      setSection('columns');
      // The field exists once the section is drawn.
      setTimeout(() => document.querySelector<HTMLInputElement>('.editor .add-row input')?.focus(), 0);
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault();
      const at = Math.max(0, SECTIONS.indexOf(section));
      setSection(SECTIONS[(at + (e.key === 'PageDown' ? 1 : SECTIONS.length - 1)) % SECTIONS.length]);
    }
  });
  /** Keys inside the grid of columns: Enter walks down a grid column, Alt+arrows move the row, Alt+Delete removes it. */
  const gridKey = (e: React.KeyboardEvent) => {
    const td = (e.target as HTMLElement).closest('td');
    const tr = td?.closest('tr');
    if (!td || !tr || e.ctrlKey || e.metaKey) return;
    const cell = [...tr.children].indexOf(td);
    const index = Number(tr.dataset.index);
    const fieldOf = (row: Element | null | undefined) => row?.children[cell]?.querySelector<HTMLElement>('input:not([disabled]), textarea');
    const focusColumn = (i: number) => setTimeout(() => fieldOf(tr.parentElement?.querySelector(`tr[data-index="${i}"]`))?.focus(), 0);
    if (e.key === 'Enter' && !e.altKey) {
      e.preventDefault();
      let row = e.shiftKey ? tr.previousElementSibling : tr.nextElementSibling;
      while (row && !fieldOf(row)) row = e.shiftKey ? row.previousElementSibling : row.nextElementSibling;
      // After the last column the next thing to do is to add one.
      (fieldOf(row) ?? (e.shiftKey ? null : document.querySelector<HTMLInputElement>('.editor .add-row input')))?.focus();
    } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const to = index + (e.key === 'ArrowUp' ? -1 : 1);
      if (table.columns[to]?.origin !== 'user') return;
      moveColumn(index, to - index);
      focusColumn(to);
    } else if (e.altKey && e.key === 'Delete') {
      e.preventDefault();
      void removeColumns([index]).then((removed) => removed && focusColumn(Math.min(index, table.columns.length - 2)));
    }
  };
  /** Drag and drop of rows: the dragged row and where it would land (index to insert before). */
  const [dragged, setDragged] = useState<number>();
  const [dropAt, setDropAt] = useState<number>();
  // Indices mean nothing once the columns were added, removed or reordered by something else.
  useEffect(() => setPicked(new Set()), [table.uid, table.columns.length]);
  const editable = (i: number) => table.columns[i]?.origin !== 'standard' && table.columns[i]?.origin !== 'historized';
  const pickedList = [...picked].filter(editable).sort((a, b) => a - b);

  /** Moves columns and keeps the same columns ticked at their new places. */
  const moveTo = (indices: number[], before: number) => {
    const next = moveColumns(table.columns, indices, before);
    if (next === table.columns) return;
    const ticked = new Set(pickedList.map((i) => table.columns[i]));
    setColumns(next);
    setPicked(new Set(next.map((c, i) => (ticked.has(c) ? i : -1)).filter((i) => i >= 0)));
  };
  const moveColumn = (index: number, delta: number) => moveTo([index], delta < 0 ? index - 1 : index + 2);
  const bulk = (patch: Partial<Column>) => setColumns(table.columns.map((c, i) => (picked.has(i) && editable(i) ? { ...c, ...patch } : c)));
  const bulkDelete = async () => {
    if (await removeColumns(pickedList.filter(editable))) setPicked(new Set());
  };
  const drop = () => {
    if (dragged !== undefined && dropAt !== undefined) moveTo(picked.has(dragged) ? pickedList : [dragged], dropAt);
    setDragged(undefined);
    setDropAt(undefined);
  };
  const allEditable = table.columns.map((_, i) => i).filter(editable);

  // Follow-up table: the next table of the flow, created with a mapping from this one.
  const [nextType, setNextType] = useState(() => suggestedNextType(table, model) ?? '');
  const [nextName, setNextName] = useState(table.name);
  const nextPreview = useMemo(() => {
    try {
      return nextName.trim() && findTableType(model.standards, nextType) ? deriveTable(table, nextType, nextName, model) : undefined;
    } catch {
      return undefined;
    }
  }, [table, nextType, nextName, model]);
  const nextTaken = !!nextPreview && model.tables.some((t) => t.code === nextPreview.table.code);
  const addColumn = () => {
    if (!newColumn.trim()) return;
    const col = newUserColumn(newColumn.trim(), ctx);
    // Insert before the trailing standard (audit) columns.
    let at = table.columns.length;
    while (at > 0 && table.columns[at - 1].origin === 'standard' && !table.columns[at - 1].pk) at--;
    setColumns([...table.columns.slice(0, at), col, ...table.columns.slice(at)]);
    setNewColumn('');
  };

  const histType = type?.historizedType ? findTableType(model.standards, type.historizedType) : undefined;
  const histCode = histType ? `${histType.codePrefix ?? ''}${baseCodeOf(table, type)}${histType.codeSuffix ?? ''}` : '';
  const histConflict = !table.historizedTable && model.tables.some((t) => t.code === histCode);
  const unknownWords = table.codeLocked ? [] : ctx.glossary.generate(table.name, ctx.naming).unknownWords;
  /** The properties can be folded away, so that the columns start right under the title. */
  const [propsOpen, setPropsOpen] = useFlag('table.props', true);
  const tableAreas = model.areas.filter((a) => table.areas.includes(a.id)).sort((a, b) => table.areas.indexOf(a.id) - table.areas.indexOf(b.id));

  return (
    <div className="editor">
      <div className="editor-head">
        <div>
          <h2>
            {table.name || t('(bez názvu)')} <StatusDot status={table.status} />
          </h2>
          <div className="muted">
            <code title={t('Schéma (vrstva) a kód tabulky v databázi')}>{qualifiedName(table, model)}</code>{' '}
            · {type?.name ?? table.type}
            {table.historizedTable && (
              <>
                {t(' · historie v ')}
                <button className="link" title={t('Historizovaná tabulka; její sloupce se při změně této tabulky synchronizují automaticky')} onClick={() => onSelect(table.historizedTable)}>
                  {table.historizedTable}
                </button>
              </>
            )}
            {table.historizes && (
              <>
                {t(' · historizuje ')}
                <button className="link" title={t('Sloupce „z domény“ se přebírají automaticky, upravujte je ve zdrojové tabulce')} onClick={() => onSelect(table.historizes)}>
                  {table.historizes}
                </button>
              </>
            )}
          </div>
        </div>
        <span className="row">
          {histType && !table.historizedTable && (
            <button
              disabled={histConflict}
              title={histConflict ? t('Tabulka {histCode} už existuje.', { histCode }) : t('Vytvoří tabulku {histCode} ({name}: platnost od–do, příznak aktuální verze). Její sloupce se pak synchronizují automaticky.', { histCode, name: histType.name })}
              onClick={() => store.actions.createHistorized(table.uid!)}
            >
              {t('+ Historie')} {histCode}
            </button>
          )}
          <button className={favourite ? 'favourite on' : 'favourite'} aria-pressed={favourite} title={favourite ? t('Odebrat z oblíbených') : t('Přidat mezi oblíbené: tabulka bude nahoře v seznamu vlevo')} onClick={() => quick.toggleFavourite(table.uid!)}>
            {favourite ? '★' : '☆'}
          </button>
          <button
            title={t('Vytvoří kopii tabulky se stejnými sloupci a vazbami pod novým názvem')}
            onClick={async () => {
              const name = (await ask.prompt(t('Anglický název kopie tabulky:'), `${table.name} Copy`))?.trim();
              if (!name) return;
              const copy = duplicateTable(table, name, ctx);
              if (model.tables.some((t) => t.code === copy.code)) {
                void ask.alert(t('Tabulka s kódem {code} už existuje. Zvolte jiný název.', { code: copy.code }));
                return;
              }
              store.actions.addTables([copy]);
              onOpenUid(copy.uid);
            }}
          >
            {t('Duplikovat')}
          </button>
          <button
            className="danger"
            onClick={async () => {
              const affected = blocking(dependents);
              const detail = affected.length ? `\n\n${t('Na tabulce závisí:')}\n${impactLines(affected)}\n\n${KEPT_BROKEN}` : '';
              if (await ask.confirm(t('Smazat tabulku {code}?', { code: table.code }) + detail, DELETE)) {
                store.actions.deleteTable(table.uid!);
                onSelect(undefined);
              }
            }}
          >
            {t('Smazat')}
          </button>
        </span>
      </div>

      <section className={`props ${propsOpen ? 'open' : ''}`}>
        <button className="props-toggle" aria-expanded={propsOpen} title={propsOpen ? t('Sbalit vlastnosti tabulky') : t('Rozbalit vlastnosti tabulky')} onClick={() => setPropsOpen(!propsOpen)}>
          <span className="caret">{propsOpen ? '▾' : '▸'}</span> {t('Vlastnosti')}
          {!propsOpen && (
            <span className="props-summary">
              {tableAreas.map((a) => (
                <span key={a.id} className="chip on" style={{ background: a.color, borderColor: a.color }}>
                  {a.name}
                </span>
              ))}
              <span className="muted">{table.descriptionCz || table.descriptionEn || t('Bez popisu')}</span>
              {table.note && <span className="warn-text">✎ {table.note}</span>}
            </span>
          )}
        </button>
        {propsOpen && (
          <div className="props-grid">
            <div className="field c3">
              <label>
                {t('Název (anglicky)')}
                <input value={table.name} onChange={(e) => header({ name: e.target.value })} />
              </label>
              <UnknownWords words={unknownWords} model={model} store={store} />
            </div>
            <label className={`c3${marked('code')}`}>
              <span title={table.codeLocked ? t('Kód je zadaný ručně a z názvu se negeneruje.') : t('Kód se generuje z názvu podle glosáře. Přepsáním ho zadáte ručně.')}>
                {t('Kód')} <span className="hint">· {table.codeLocked ? t('zadaný ručně') : t('z glosáře')}</span>
              </span>
              <div className="row tight">
                <input className="mono" value={table.code} onChange={(e) => header({ code: e.target.value.toUpperCase() })} />
                {table.codeLocked && (
                  <button title={t('Kód zase generovat z glosáře')} onClick={() => commit(updateTableHeader({ ...table, codeLocked: false }, {}, ctx, source))}>
                    {t('Z glosáře')}
                  </button>
                )}
              </div>
              {fieldNote('code')}
            </label>
            <label className={`c3${marked('type')}`}>
              {t('Typ tabulky')}
              <select value={table.type} onChange={(e) => header({ type: e.target.value })}>
                {model.standards.tableTypes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.layer})
                  </option>
                ))}
              </select>
              {fieldNote('type')}
            </label>
            <label className="c3">
              {t('Stav')}
              <select value={table.status ?? ''} onChange={(e) => commit({ ...table, status: (e.target.value || undefined) as WorkStatus | undefined })}>
                <option value="">{t('— bez stavu —')}</option>
                {WORK_STATUSES.map((st) => (
                  <option key={st.id} value={st.id}>
                    {t(st.label)}
                  </option>
                ))}
              </select>
            </label>
            <label className={`c6${marked('descriptionEn')}`}>
              {t('Popis anglicky (EN)')}
              <textarea rows={1} lang="en" value={table.descriptionEn ?? ''} onChange={(e) => commit({ ...table, descriptionEn: e.target.value || undefined })} />
              {fieldNote('descriptionEn')}
            </label>
            <label className={`c6${marked('descriptionCz')}`}>
              {t('Popis česky (CZ)')}
              <textarea rows={1} lang="cs" value={table.descriptionCz ?? ''} onChange={(e) => commit({ ...table, descriptionCz: e.target.value || undefined })} />
              {fieldNote('descriptionCz')}
            </label>
            <div className={`field c6${marked('areas')}`}>
              <div className="label">{t('Oblasti')}</div>
              <div className="chips">
                {/* Only the areas of the table are listed; a model can have dozens of them. */}
                {tableAreas.map((a) => (
                  <span key={a.id} className="chip on area-chip" style={{ background: a.color, borderColor: a.color }} title={a.id === main?.id && tableAreas.length > 1 ? t('Hlavní oblast tabulky') : a.description}>
                    {a.id === main?.id && tableAreas.length > 1 ? '★ ' : ''}
                    {a.name}
                    <button className="chip-x" title={t('Odebrat z oblasti {name}', { name: a.name })} onClick={() => commit({ ...table, areas: table.areas.filter((x) => x !== a.id) })}>
                      ✕
                    </button>
                  </span>
                ))}
                {model.areas.length === 0 ? (
                  <span className="muted small">{t('Zatím nejsou žádné oblasti.')}</span>
                ) : (
                  tableAreas.length < model.areas.length && (
                    <select className="add-area" value="" title={t('Zařadit tabulku do další oblasti')} onChange={(e) => e.target.value && commit({ ...table, areas: [...table.areas, e.target.value] })}>
                      <option value="">{t('+ Přidat oblast…')}</option>
                      {model.areas
                        .filter((a) => !table.areas.includes(a.id))
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                  )
                )}
                {main && tableAreas.length > 1 && (
                  <label className="inline" title={t('V diagramu podle oblastí je tabulka zakreslená ve své hlavní oblasti; ostatní oblasti jsou u ní vyznačené tečkou.')}>
                    {t('hlavní')}
                    <select value={main.id} onChange={(e) => commit({ ...table, areas: [e.target.value, ...table.areas.filter((x) => x !== e.target.value)] })}>
                      {tableAreas.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {fieldNote('areas')}
            </div>
            <label className="c6">
              {t('Poznámka pro tým')}
              <input value={table.note ?? ''} placeholder={t('Co zbývá udělat, na co si dát pozor…')} onChange={(e) => commit({ ...table, note: e.target.value || undefined })} />
            </label>
          </div>
        )}
      </section>

      <nav className="sections">
        {(
          [
            ['columns', t('Sloupce ({n})', { n: table.columns.length })],
            ['relations', t('Vazby ({n})', { n: table.relations.length })],
            ['mappings', t('Mappingy ({n})', { n: model.mappings.filter((m) => m.target === table.code).length })],
            ['lineage', t('Tok dat')],
            ['impact', t('Dopad změny ({n})', { n: dependents.length })],
            ['ddl', 'DDL'],
            ['checks', t('Kontrola ({n})', { n: issues.length })],
          ] as const
        ).map(([id, label]) => (
          <button key={id} className={`${section === id ? 'active' : ''} ${id === 'checks' && issues.some((i) => i.level === 'error') ? 'has-error' : id === 'columns' ? sectionLevel(byColumn) : id === 'relations' ? sectionLevel(byRelation) : ''}`} onClick={() => setSection(id)}>
            {label}
          </button>
        ))}
      </nav>

      {section === 'columns' && (
        <>
      <div className="row spread">
        <h3 className="hidden-title">{t('Sloupce')}</h3>
      </div>
      {pickedList.length > 0 && (
        <div className="bulk-bar row">
          <strong>{t('Vybráno {n}', { n: pickedList.length })}</strong>
          <input list="logical-types" placeholder={t('Datový typ')} value={bulkType} onChange={(e) => setBulkType(e.target.value)} />
          <button disabled={!bulkType.trim()} onClick={() => bulk({ type: bulkType.trim() })}>
            {t('Nastavit typ')}
          </button>
          <button onClick={() => bulk({ nullable: true })}>{t('Povolit NULL')}</button>
          <button onClick={() => bulk({ nullable: false })}>NOT NULL</button>
          <button title={t('Posunout vybrané o řádek nahoru')} onClick={() => moveTo(pickedList, Math.max(0, pickedList[0] - 1))}>
            ↑
          </button>
          <button title={t('Posunout vybrané o řádek dolů')} onClick={() => moveTo(pickedList, Math.min(table.columns.length, pickedList[pickedList.length - 1] + 2))}>
            ↓
          </button>
          <button className="danger" onClick={bulkDelete}>
            {t('Smazat')}
          </button>
          <button onClick={() => setPicked(new Set())}>{t('Zrušit výběr')}</button>
        </div>
      )}
      <div className="grid-scroll">
      <table className="grid columns-grid">
        <thead>
          <tr>
            <th className="pick">
              <input
                type="checkbox"
                title={t('Vybrat všechny vlastní sloupce')}
                checked={allEditable.length > 0 && pickedList.length === allEditable.length}
                onChange={(e) => setPicked(new Set(e.target.checked ? allEditable : []))}
              />
            </th>
            {sized('name', t('Název'))}
            {sized('code', t('Kód'))}
            {sized('type', t('Datový typ'))}
            <th title={t('Primární klíč')}>PK</th>
            <th title={t('Business klíč')}>BK</th>
            <th title={t('Povolit NULL')}>{t('Null')}</th>
            {sized('en', t('Popis EN'))}
            {sized('cz', t('Popis CZ'))}
            <th className="usage" title={t('V kolika tabulkách modelu je sloupec se stejným kódem')}>
              {t('Užití')}
            </th>
            <th />
          </tr>
        </thead>
        <tbody onKeyDown={gridKey} onPaste={gridPaste}>
          <StandardRow
            count={table.columns.filter((c) => c.origin === 'standard').length}
            hidden={hideStandard}
            onToggle={setHideStandard}
            colSpan={11}
            title={t('Skryje sloupce, které tabulce dává její typ (klíč, auditní sloupce). Platí i pro diagram a mappingy.')}
          />
          {table.columns.map((c, i) => {
            const fixed = c.origin === 'standard' || c.origin === 'historized';
            if (hideStandard && c.origin === 'standard') return null;
            const unknown = fixed || c.codeLocked ? [] : ctx.glossary.generate(c.name, ctx.naming).unknownWords;
            return (
              <tr
                key={i}
                data-index={i}
                className={`${byColumn.has(c.code) ? `finding-${byColumn.get(c.code)!.level}` : ''} ${fixed ? 'fixed' : ''} ${picked.has(i) ? 'picked' : ''} ${dragged !== undefined && dropAt === i ? 'drop-before' : ''} ${dragged !== undefined && dropAt === i + 1 && i === table.columns.length - 1 ? 'drop-after' : ''}`}
                onDragOver={(e) => {
                  if (dragged === undefined) return;
                  e.preventDefault();
                  const box = e.currentTarget.getBoundingClientRect();
                  setDropAt(e.clientY < box.top + box.height / 2 ? i : i + 1);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  drop();
                }}
              >
                <td className="pick">
                  {!fixed && (
                    <>
                      <span
                        className="drag-handle"
                        draggable
                        title={t('Přetažením změníte pořadí (vybrané sloupce se přesunou společně)')}
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', c.code);
                          setDragged(i);
                        }}
                        onDragEnd={() => {
                          setDragged(undefined);
                          setDropAt(undefined);
                        }}
                      >
                        ⠿
                      </span>
                      <input
                        type="checkbox"
                        checked={picked.has(i)}
                        onChange={(e) => {
                          const next = new Set(picked);
                          if (e.target.checked) next.add(i);
                          else next.delete(i);
                          setPicked(next);
                        }}
                      />
                    </>
                  )}
                </td>
                <td>
                  {fixed ? c.name : <input value={c.name} onChange={(e) => updateColumn(i, { name: e.target.value })} />}
                  {ORIGIN_LABEL[c.origin ?? 'user'] && <span className="badge">{t(ORIGIN_LABEL[c.origin ?? 'user'])}</span>}
                  <FindingMark finding={byRow.get(c.code)} />
                  {!unknown.length && cellNote(cellOf(c, 'name'))}
                  {unknown.length > 0 && (
                    <div>
                      <UnknownWords words={unknown} model={model} store={store} />
                    </div>
                  )}
                </td>
                <td className={cellClass(cellOf(c, 'code'))}>
                  {fixed ? (
                    <code>{c.code}</code>
                  ) : (
                    <input
                      className={c.codeLocked ? 'locked' : ''}
                      title={c.codeLocked ? t('Zadáno ručně') : t('Generováno z glosáře')}
                      value={c.code}
                      onChange={(e) => updateColumn(i, { code: e.target.value.toUpperCase() })}
                    />
                  )}
                  {cellNote(cellOf(c, 'code'))}
                </td>
                <td className={cellClass(cellOf(c, 'type'))}>
                  {fixed ? (
                    c.type
                  ) : (
                    <input list="logical-types" value={c.type} onChange={(e) => updateColumn(i, { type: e.target.value })} />
                  )}
                  {cellNote(cellOf(c, 'type'))}
                </td>
                <td className="center">
                  <input type="checkbox" disabled={fixed} checked={!!c.pk} onChange={(e) => updateColumn(i, { pk: e.target.checked || undefined })} />
                </td>
                <td className="center">
                  <input type="checkbox" disabled={fixed} checked={!!c.bk} onChange={(e) => updateColumn(i, { bk: e.target.checked || undefined })} />
                </td>
                <td className="center">
                  <input type="checkbox" disabled={fixed} checked={c.nullable !== false} onChange={(e) => updateColumn(i, { nullable: e.target.checked })} />
                </td>
                <td className={cellClass(cellOf(c, 'descriptionEn'))}>
                  {fixed ? (
                    <span className="muted small">{c.descriptionEn}</span>
                  ) : (
                    <textarea rows={1} lang="en" placeholder={c.descriptionEn ? undefined : t('⚠ chybí popis')} value={c.descriptionEn ?? ''} onChange={(e) => updateColumn(i, { descriptionEn: e.target.value || undefined })} />
                  )}
                  {/* An empty description says so in the field itself; anything else is written under it. */}
                  {c.descriptionEn ? cellNote(cellOf(c, 'descriptionEn')) : null}
                </td>
                <td className={cellClass(cellOf(c, 'descriptionCz'))}>
                  {fixed ? (
                    <span className="muted small">{c.descriptionCz}</span>
                  ) : (
                    <textarea rows={1} lang="cs" placeholder={c.descriptionCz ? undefined : t('⚠ chybí popis')} value={c.descriptionCz ?? ''} onChange={(e) => updateColumn(i, { descriptionCz: e.target.value || undefined })} />
                  )}
                  {/* An empty description says so in the field itself; anything else is written under it. */}
                  {c.descriptionCz ? cellNote(cellOf(c, 'descriptionCz')) : null}
                </td>
                <td className="usage">
                  <button
                    className="link"
                    title={t('Sloupec {code} je v {n} tabulkách: {tables}. Kliknutím zobrazíte, jak je kde popsaný.', { code: c.code, n: usedIn.get(c.code)?.length ?? 1, tables: (usedIn.get(c.code) ?? []).join(', ') })}
                    onClick={() => onOpenColumn(c.code)}
                  >
                    {usedIn.get(c.code)?.length ?? 1}×
                  </button>
                </td>
                <td className="actions">
                  {!fixed && (
                    <>
                      <button title={t('Nahoru (nebo přetáhněte za úchyt vlevo)')} onClick={() => moveColumn(i, -1)}>
                        ↑
                      </button>
                      <button title={t('Dolů')} onClick={() => moveColumn(i, 1)}>
                        ↓
                      </button>
                      <button title={t('Odebrat')} onClick={() => void removeColumns([i])}>
                        ✕
                      </button>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      <datalist id="logical-types">
        {LOGICAL_TYPES.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <form
        className="row add-row"
        onSubmit={(e) => {
          e.preventDefault();
          addColumn();
        }}
      >
        <input
          placeholder={t('Nový sloupec – anglický název, např. Opening Date')}
          title={t('Více sloupců najednou: zkopírujte v Excelu buňky v pořadí název, kód, typ, PK, BK, Null, popis EN, popis CZ (stačí první sloupce) a vložte je sem.')}
          value={newColumn}
          onChange={(e) => setNewColumn(e.target.value)}
          onPaste={(e) => pasteBlock(e, undefined, 'name')}
        />
        {newColumn.trim() && <code className="small">{ctx.glossary.generate(newColumn, ctx.naming).code}</code>}
        <button type="submit" disabled={!newColumn.trim()}>
          {t('+ Přidat sloupec')}
        </button>
      </form>
      {newColumn.trim() && <UnknownWords words={ctx.glossary.generate(newColumn, ctx.naming).unknownWords} model={model} store={store} />}
      {pasted && <p className="muted small paste-note">{pasted}</p>}
        </>
      )}

      {section === 'relations' && <Relations table={table} model={model} commit={commit} onSelect={onSelect} findings={byRelation} />}

      {section === 'mappings' && (
        <>
      <div className="row mappings-row">
        {model.mappings
          .filter((m) => m.target === table.code)
          .map((m) => (
            <button key={m.uid} className="link" title={t('Otevřít mapping, který tabulku plní')} onClick={() => onOpenMapping(m.uid)}>
              {m.id}
            </button>
          ))}
        <button
          onClick={() => {
            const m = createMapping(table, model);
            store.actions.addMapping(m);
            onOpenMapping(m.uid);
          }}
        >
          {t('+ Nový mapping')}
        </button>
        {model.mappings.some((m) => m.sources.some((s) => s.table === table.code)) && (
          <span className="muted small">
            {t('Zdroj pro:')}{' '}
            {model.mappings
              .filter((m) => m.sources.some((s) => s.table === table.code))
              .map((m) => (
                <button key={m.uid} className="link" onClick={() => onOpenMapping(m.uid)}>
                  {m.id}
                </button>
              ))
              .flatMap((el, i) => (i ? [', ', el] : [el]))}
          </span>
        )}
      </div>
      <form
        className="row add-row next-table"
        onSubmit={(e) => {
          e.preventDefault();
          if (!nextPreview || nextTaken) return;
          store.actions.addTables([nextPreview.table], [nextPreview.mapping]);
          onOpenUid(nextPreview.table.uid);
        }}
      >
        <span className="small">{t('Navazující tabulka:')}</span>
        <select value={nextType} onChange={(e) => setNextType(e.target.value)} title={t('Typ nové tabulky')}>
          {model.standards.tableTypes.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.layer})
            </option>
          ))}
        </select>
        <input className="next-name" placeholder={t('Anglický název nové tabulky')} value={nextName} onChange={(e) => setNextName(e.target.value)} />
        {nextPreview && <code className="small">{nextPreview.table.code}</code>}
        <button
          type="submit"
          disabled={!nextPreview || nextTaken}
          title={t('Vytvoří tabulku s vlastními sloupci této tabulky a mapping, který ji z této tabulky plní (Source SQL a výrazy sloupců jsou předvyplněné).')}
        >
          {t('Vytvořit s mappingem')}
        </button>
        {nextTaken && <span className="warn-text small">{t('Tabulka {code} už existuje.', { code: nextPreview?.table.code ?? '' })}</span>}
      </form>
        </>
      )}

      {ddl && (
        <>
          <p className="muted small">
            {t('Úplný skript tabulky pro výchozí dialekt modelu: CREATE TABLE s primárním klíčem, popisy tabulky a sloupců a cizí klíče z vazeb. Hodnotu klíče generuje databáze (identity); samostatná sekvence vzniká jen v dialektu, který identity nemá (DuckDB). DDL celého modelu, jiné dialekty a jazyk popisů jsou ve Výstupech.')}
          </p>
          <SqlOutput sql={ddl.sql} problems={ddl.problems} dialect={model.manifest.sqlDialect} fileName={`${table.code}.sql`} />
        </>
      )}

      {section === 'lineage' && <ColumnLineage table={table} model={model} onSelect={onSelect} onOpenMapping={onOpenMapping} />}

      {section === 'impact' && <Impact table={table} model={model} dependents={dependents} onSelect={onSelect} onOpenMapping={onOpenMapping} />}

      {section === 'checks' &&
        (issues.length > 0 ? (
          <ul className="issues">
            {issues.map((i, n) => (
              <li key={n} className={i.level}>
                {i.message}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{t('Kontroly u této tabulky nic nenašly.')}</p>
        ))}
    </div>
  );
}

function Relations({ table, model, commit, onSelect, findings }: { table: Table; model: Model; commit: (t: Table) => void; onSelect: (c?: string) => void; findings: Map<string, Finding> }) {
  const [target, setTarget] = useState('');
  const candidates = model.tables.filter((t) => t.code !== table.code && t.columns.some((c) => c.pk));

  const addRelation = () => {
    const parent = model.tables.find((t) => t.code === target);
    if (!parent) return;
    // Reference the parent's primary key; add missing FK columns to this table.
    const pkCols = parent.columns.filter((c) => c.pk);
    const columns = [...table.columns];
    let at = columns.length;
    while (at > 0 && columns[at - 1].origin === 'standard' && !columns[at - 1].pk) at--;
    for (const pk of pkCols) {
      if (!columns.some((c) => c.code === pk.code)) {
        columns.splice(at++, 0, { name: pk.name, code: pk.code, codeLocked: true, type: pk.type, nullable: false, origin: 'user' });
      }
    }
    const rel: Relation = {
      name: `${table.code}_${parent.code}_FK`,
      to: parent.code,
      columns: pkCols.map((c) => ({ from: c.code, to: c.code })),
      cardinality: 'N:1',
    };
    commit({ ...table, columns, relations: [...table.relations, rel] });
    setTarget('');
  };

  const update = (i: number, rel: Relation) => commit({ ...table, relations: table.relations.map((r, j) => (j === i ? rel : r)) });

  return (
    <>
      {table.relations.length > 0 && (
        <table className="grid">
          <thead>
            <tr>
              <th>{t('Název')}</th>
              <th>{t('Na tabulku')}</th>
              <th>{t('Sloupce')}</th>
              <th>{t('Kardinalita')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {table.relations.map((r, i) => (
              <tr key={i} className={findings.has(String(i)) ? `finding-${findings.get(String(i))!.level}` : ''}>
                <td>
                  <input value={r.name ?? ''} onChange={(e) => update(i, { ...r, name: e.target.value || undefined })} />
                </td>
                <td>
                  <button className="link" onClick={() => onSelect(r.to)}>
                    {r.to}
                  </button>
                  <FindingMark finding={findings.get(String(i))} />
                </td>
                <td>
                  <code className="small">{r.columns.map((c) => `${c.from} → ${c.to}`).join(', ')}</code>
                </td>
                <td>
                  <select value={r.cardinality} onChange={(e) => update(i, { ...r, cardinality: e.target.value as Cardinality })}>
                    <option value="N:1">N:1</option>
                    <option value="1:1">1:1</option>
                  </select>
                </td>
                <td className="actions">
                  <button title={t('Odebrat')} onClick={() => commit({ ...table, relations: table.relations.filter((_, j) => j !== i) })}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="row add-row">
        <select value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">{t('Vyberte nadřízenou tabulku…')}</option>
          {candidates.map((t) => (
            <option key={t.code} value={t.code}>
              {t.code} – {t.name}
            </option>
          ))}
        </select>
        <button disabled={!target} onClick={addRelation}>
          {t('+ Přidat vazbu')}
        </button>
        <span className="muted small">{t('Chybějící sloupce cizího klíče se přidají automaticky.')}</span>
      </div>
    </>
  );
}

/** What depends on the table and on each of its columns: what a rename has to follow and what a delete breaks. */
function Impact({ table, model, dependents, onSelect, onOpenMapping }: { table: Table; model: Model; dependents: ImpactItem[]; onSelect: (code?: string) => void; onOpenMapping: (uid?: string) => void }) {
  const byColumn = useMemo(() => table.columns.map((c) => ({ column: c, items: columnImpact(model, table, c.code) })).filter((x) => x.items.length > 0), [model, table]);
  const item = (i: ImpactItem, n: number) => (
    <li key={n}>
      {i.text}
      {i.table && model.tables.some((x) => x.code === i.table) && (
        <button className="link small" title={t('Otevřít tabulku')} onClick={() => onSelect(i.table)}>
          {i.table}
        </button>
      )}
      {i.mapping && (
        <button className="link small" title={t('Otevřít mapping')} onClick={() => onOpenMapping(model.mappings.find((m) => m.id === i.mapping)?.uid)}>
          {i.mapping}
        </button>
      )}
    </li>
  );
  return (
    <>
      <p className="muted small">
        {t('Co na tabulce a jejích sloupcích závisí. Přejmenování se do vazeb, mappingů a historie propíše samo a přepis Source SQL aplikace nabídne; smazání nechá vazby a mappingy rozbité. Před smazáním se na totéž zeptá i dialog.')}
      </p>
      <h3 className="flow-title">{t('Tabulka {code}', { code: table.code })}</h3>
      {dependents.length === 0 ? <p className="muted">{t('Na tabulce nic nezávisí.')}</p> : <ul className="impact-list">{dependents.map(item)}</ul>}
      <h3 className="flow-title">{t('Sloupce')}</h3>
      {byColumn.length === 0 ? (
        <p className="muted">{t('Na žádném sloupci nic nezávisí.')}</p>
      ) : (
        <table className="grid compact impact-grid">
          <thead>
            <tr>
              <th>{t('Sloupec')}</th>
              <th>{t('Co na něm závisí')}</th>
            </tr>
          </thead>
          <tbody>
            {byColumn.map(({ column, items }) => (
              <tr key={column.code}>
                <td>
                  <code>{column.code}</code>
                </td>
                <td>
                  <ul className="impact-list">{items.map(item)}</ul>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

/** The flow of data through the table or one of its columns, and the direct lineage of every column. */
function ColumnLineage({ table, model, onSelect, onOpenMapping }: { table: Table; model: Model; onSelect: (code?: string) => void; onOpenMapping: (uid?: string) => void }) {
  const flows = useMemo(() => tableColumnLineage(table, model), [table, model]);
  const used = flows.filter((f) => f.from.length || f.to.length);
  const [chosen, setChosen] = useState(() => (flowJump?.table === table.code ? flowJump.column : ''));
  const column = table.columns.some((c) => c.code === chosen) ? chosen : '';
  const flow = useMemo(() => dataFlow(model, table.code, column || undefined), [model, table.code, column]);
  const openMapping = (id: string) => onOpenMapping(model.mappings.find((m) => m.id === id)?.uid);
  const ref = (r: { table: string; column: string; mapping: string }, i: number) => (
    <span key={i} className="lineage-ref">
      <button className="link" onClick={() => onSelect(r.table)}>
        {r.table}
      </button>
      <code>.{r.column}</code>{' '}
      <button className="link plain muted small" title={t('Otevřít mapping')} onClick={() => openMapping(r.mapping)}>
        ({r.mapping})
      </button>
    </span>
  );
  return (
    <>
      <div className="row flow-choice">
        <label className="inline">
          {t('Tok dat pro')}
          <select value={column} onChange={(e) => setChosen(e.target.value)}>
            <option value="">{t('celou tabulku')} {table.code}</option>
            {used.map((f) => (
              <option key={f.column} value={f.column}>
                {t('sloupec')} {f.column}
              </option>
            ))}
          </select>
        </label>
        <span className="muted small">{column ? t('Zleva zdroje, vpravo vše, co se z tohoto sloupce plní. Klik na box otevře tabulku, klik na šipku mapping.') : t('Zleva zdroje, vpravo vše, co se z této tabulky plní. Klik na box otevře tabulku, klik na šipku mapping.')}</span>
      </div>
      {flow.nodes.length > 1 ? (
        <FlowGraph
          flow={flow}
          onOpenNode={(n) => {
            flowJump = n.column ? { table: n.table, column: n.column } : undefined;
            if (n.table === table.code) setChosen(n.column ?? '');
            else onSelect(n.table);
          }}
          onOpenMapping={openMapping}
        />
      ) : (
        <p className="muted">{column ? t('Tento sloupec zatím žádný mapping neplní ani nečte.') : t('Tuto tabulku zatím žádný mapping neplní ani nečte.')}</p>
      )}
      <h3 className="flow-title">{t('Sloupce: odkud se plní a co plní')}</h3>
      <p className="muted small">
        {t('Odvozeno z mappingů: výraz cílového sloupce odkazuje na výstup Source SQL a ten na sloupce zdrojových tabulek. Sloupce, které plní vzor plnění (klíče, auditní sloupce), a dotazy s UNION se zde neobjeví.')}
      </p>
      {used.length === 0 ? (
        <p className="muted">{t('Žádný sloupec této tabulky se zatím v mappingu neplní ani nečte.')}</p>
      ) : (
        <table className="grid compact">
          <thead>
            <tr>
              <th>{t('Plní se z')}</th>
              <th>{t('Sloupec')}</th>
              <th>{t('Plní')}</th>
            </tr>
          </thead>
          <tbody>
            {used.map((f) => (
              <tr key={f.column}>
                <td className="small">{f.from.map(ref)}</td>
                <td>
                  <button className={`link ${f.column === column ? 'active' : ''}`} title={t('Zobrazit celý tok tohoto sloupce v grafu nahoře')} onClick={() => setChosen(f.column)}>
                    <code>{f.column}</code>
                  </button>
                </td>
                <td className="small">{f.to.map(ref)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
