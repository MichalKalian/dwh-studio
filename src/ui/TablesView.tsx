import { useEffect, useMemo, useRef, useState } from 'react';
import { DELETE, ask } from './ask.tsx';
import { groupByLayer } from '../core/layers.ts';
import { createContext as createModelContext, createTable, findTableType, updateTableHeader } from '../core/tables.ts';
import { WORK_STATUSES, type WorkStatus } from '../core/types.ts';
import type { Model } from '../core/types.ts';
import type { Issue } from '../core/validate.ts';
import { blocking, impactLines, tableImpact } from '../core/impact.ts';
import { ImportDialog } from './ImportDialog.tsx';
import { useKeys } from './shortcuts.tsx';
import { LayerHeading, listKeyDown, useFolded } from './LayerList.tsx';
import { StatusDot, StatusFilter, matchesStatus } from './StatusFields.tsx';
import { TableEditor } from './TableEditor.tsx';
import { UnknownWords } from './UnknownWords.tsx';
import type { ModelStore } from './useModelStore.ts';
import { SideResizer } from './Resize.tsx';
import { ViewBar } from './ViewBar.tsx';
import { useFlag } from './prefs.ts';
import { useQuickTables } from './quick.ts';
import { useCommands } from './commands.ts';
import { t, tp } from '../core/i18n.ts';

interface Props {
  model: Model;
  store: ModelStore;
  issues: Issue[];
  /** uid of the selected table. */
  selected?: string;
  onSelect: (uid?: string) => void;
  /** Opens a mapping (by uid) in the mappings view. */
  onOpenMapping: (uid?: string) => void;
  /** Opens the usage of a column (by code) in the columns view. */
  onOpenColumn: (code: string) => void;
}

export function TablesView({ model, store, issues, selected, onSelect, onOpenMapping, onOpenColumn }: Props) {
  const [query, setQuery] = useState('');
  const [area, setArea] = useState('');
  const [status, setStatus] = useState('');
  /** Tables ticked for a bulk action (by uid); undefined = the ticks are not shown. */
  const [picked, setPicked] = useState<Set<string>>();
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);

  const layers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = model.tables.filter(
      (t) => (!area || t.areas.includes(area)) && matchesStatus(t.status, status) && (!q || t.name.toLowerCase().includes(q) || t.code.toLowerCase().includes(q)),
    );
    return groupByLayer(filtered, (t) => t, model);
  }, [model, query, area, status]);

  const [folded, toggleLayer] = useFolded('tables');
  const [hideSide, setHideSide] = useFlag('hideSidebar');
  // Favourite and recently opened tables stand above the layers; a filter shows only what it found.
  const quick = useQuickTables(store.session?.storage.label, model.manifest.name);
  const { visit } = quick;
  useEffect(() => {
    if (selected) visit(selected);
  }, [selected, visit]);
  // The list must not move under the hands: while the user walks it (clicks, arrow keys), the recent tables
  // stay as they were; they catch up when a table is opened from elsewhere or the view is opened again.
  const list = useRef<HTMLElement>(null);
  const [shownRecent, setShownRecent] = useState(quick.recent);
  useEffect(() => {
    if (!list.current?.contains(document.activeElement)) setShownRecent(quick.recent);
  }, [quick.recent]);
  const filtering = !!(query.trim() || area || status);
  const quickGroups = filtering
    ? []
    : [
        { code: '_favourites', name: t('Oblíbené'), uids: quick.favourites },
        { code: '_recent', name: t('Naposledy otevřené'), uids: shownRecent },
      ]
        .map((g) => ({ ...g, items: g.uids.flatMap((uid) => model.tables.find((x) => x.uid === uid) ?? []) }))
        .filter((g) => g.items.length > 0);
  // A search shows what it found, whatever is folded.
  const hidden = (layer: string) => folded.has(layer) && !query.trim();
  const shown = layers.reduce((n, l) => n + l.items.length, 0);
  // Recommendations (missing descriptions…) are not counted here; they would mark every table.
  const issueCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const i of issues) if (i.table && i.level !== 'info') counts.set(i.table, (counts.get(i.table) ?? 0) + 1);
    return counts;
  }, [issues]);
  const issueCount = (code: string) => issueCounts.get(code) ?? 0;
  const withError = useMemo(() => new Set(issues.filter((i) => i.level === 'error').map((i) => i.table)), [issues]);
  const table = model.tables.find((t) => t.uid === selected);
  const tableIssues = useMemo(() => issues.filter((i) => i.table === table?.code), [issues, table?.code]);
  const selectCode = (code?: string) => onSelect(code ? model.tables.find((t) => t.code === code)?.uid : undefined);

  useKeys((e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code === 'KeyN') {
      e.preventDefault();
      setCreating(true);
    } else if (e.code === 'KeyI') {
      e.preventDefault();
      setImporting(true);
    }
  });

  useCommands({ 'new-table': () => setCreating(true), 'import-tables': () => setImporting(true) });

  /** A row of the list; the open table is filled only at its place in the layers, not in the groups above them. */
  const row = (it: Model['tables'][number], inLayer = true) => (
    <div key={it.uid} className="table-row">
      {picked && (
        <input
          type="checkbox"
          aria-label={t('Vybrat {code}', { code: it.code })}
          checked={picked.has(it.uid!)}
          onChange={(e) => {
            const next = new Set(picked);
            if (e.target.checked) next.add(it.uid!);
            else next.delete(it.uid!);
            setPicked(next);
          }}
        />
      )}
    <button className={`table-item ${inLayer && it.uid === selected ? 'active' : ''}`} onClick={() => onSelect(it.uid)}>
      <span className="code">{it.code}</span>
      <StatusDot status={it.status} />
      <span className="name">{it.name}</span>
      {issueCount(it.code) > 0 && <span className={`badge ${withError.has(it.code) ? 'err' : 'warn'}`}>{issueCount(it.code)}</span>}
    </button>
    </div>
  );

  return (
    <div className="split">
      {importing && <ImportDialog model={model} store={store} defaultArea={area} onClose={() => setImporting(false)} onCreated={onSelect} />}
      <ViewBar>
        <input placeholder={t('Hledat tabulku…')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <select value={area} onChange={(e) => setArea(e.target.value)} title={t('Filtr podle oblasti')}>
          <option value="">{t('Všechny oblasti')}</option>
          {model.areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <StatusFilter value={status} onChange={setStatus} />
        <span className="hint">{shown === model.tables.length ? `${shown} ${tp(shown, 'tabulka', 'tabulky', 'tabulek')}` : t('{shown} z {n} tabulek', { shown, n: model.tables.length })}</span>
      </ViewBar>
      <ViewBar align="right">
        <button className={picked ? 'active-toggle' : ''} onClick={() => setPicked(picked ? undefined : new Set())} title={t('Vybrat více tabulek a upravit je najednou')}>
          {t('Hromadně')}
        </button>
        <button onClick={() => setImporting(true)} title={t('Vytvořit tabulky ze sešitu Excelu (více tabulek i s vazbami), z CREATE TABLE nebo ze seznamu sloupců')}>
          {t('Import…')}
        </button>
        <button className={creating ? 'primary active-toggle' : 'primary'} onClick={() => setCreating(!creating)}>
          {t('+ Nová tabulka')}
        </button>
      </ViewBar>
      {(creating || picked) && (
        <ViewBar className="wide">
        {creating && (
          <NewTableForm
            model={model}
            store={store}
            defaultArea={area}
            onCancel={() => setCreating(false)}
            onCreate={(name, type, areas) => {
              const it = createTable(name, type, createModelContext(model), areas);
              if (model.tables.some((x) => x.code === it.code)) {
                void ask.alert(t('Tabulka s kódem {code} už existuje.', { code: it.code }));
                return;
              }
              store.actions.addTable(it);
              setCreating(false);
              onSelect(it.uid);
            }}
          />
        )}
        {!creating && picked && (
          <BulkBar
            model={model}
            tables={model.tables.filter((t) => picked.has(t.uid!))}
            onAll={() => setPicked(new Set(layers.flatMap((l) => l.items.map((t) => t.uid!))))}
            onApply={(tables) => store.actions.updateTables(tables)}
            onDelete={(uids) => {
              store.actions.deleteTables(uids);
              setPicked(new Set());
            }}
          />
        )}
        </ViewBar>
      )}
      <aside className="sidebar">
        <nav className="table-list" ref={list} onKeyDown={listKeyDown}>
          {layers.length === 0 && <p className="muted small pad">{t('Žádné tabulky.')}</p>}
          {quickGroups.map((g) => (
            <div key={g.code} className="quick-group">
              <LayerHeading layer={{ code: g.name, name: g.name }} count={g.items.length} folded={folded.has(g.code)} onToggle={() => toggleLayer(g.code)} />
              {(folded.has(g.code) ? [] : g.items).map((it) => row(it, false))}
            </div>
          ))}
          {layers.map(({ layer, items }) => (
            <div key={layer.code}>
              <LayerHeading layer={layer} count={items.length} folded={hidden(layer.code)} onToggle={() => toggleLayer(layer.code)} />
              {(hidden(layer.code) ? [] : items).map((it) => row(it))}
            </div>
          ))}
        </nav>
        <SideResizer />
      </aside>
      <section className="content">
        {table ? (
          <TableEditor
            key={table.uid}
            table={table}
            model={model}
            store={store}
            issues={tableIssues}
            onSelect={selectCode}
            onOpenMapping={onOpenMapping}
            onOpenUid={onSelect}
            onOpenColumn={onOpenColumn}
          />
        ) : (
          <div className="empty">
            <p>{t('Vyberte tabulku vlevo nebo založte novou.')}</p>
            {hideSide && (
              <p>
                <button onClick={() => setHideSide(false)}>{t('Zobrazit seznam vlevo (Alt+B)')}</button>
              </p>
            )}
            <p className="muted small">
              {t('{tables} tabulek · {areas} oblastí · {terms} pojmů v glosáři', { tables: model.tables.length, areas: model.areas.length, terms: model.glossary.terms.length })}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

function NewTableForm({
  model,
  store,
  defaultArea,
  onCreate,
  onCancel,
}: {
  model: Model;
  store: ModelStore;
  defaultArea: string;
  onCreate: (name: string, type: string, areas: string[]) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState(model.standards.tableTypes.find((t) => t.id === 'domain')?.id ?? model.standards.tableTypes[0]?.id ?? '');
  const ctx = useMemo(() => createModelContext(model), [model]);
  const tt = findTableType(model.standards, type);
  const preview = name.trim() && tt ? createTable(name, type, ctx).code : '';
  const unknown = name.trim() ? ctx.glossary.generate(name, ctx.naming).unknownWords : [];

  return (
    <form
      className="new-table"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && type) onCreate(name.trim(), type, defaultArea ? [defaultArea] : []);
      }}
    >
      <input placeholder={t('Anglický název, např. Customer Account')} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <select value={type} onChange={(e) => setType(e.target.value)}>
        {model.standards.tableTypes.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name} ({t.layer})
          </option>
        ))}
      </select>
      {preview && (
        <div className="small">
          {t('Kód:')} <code>{preview}</code>
          {unknown.length > 0 && (
            <div>
              <UnknownWords words={unknown} model={model} store={store} />
            </div>
          )}
        </div>
      )}
      <div className="row">
        <button className="primary" type="submit" disabled={!name.trim()}>
          {t('Vytvořit')}
        </button>
        <button type="button" onClick={onCancel}>
          {t('Zrušit')}
        </button>
      </div>
    </form>
  );
}

/** Actions over the ticked tables: areas, type, status, delete. */
function BulkBar({ model, tables, onAll, onApply, onDelete }: { model: Model; tables: Model['tables']; onAll: () => void; onApply: (tables: Model['tables']) => void; onDelete: (uids: string[]) => void }) {
  const ctx = useMemo(() => createModelContext(model), [model]);
  const none = tables.length === 0;
  const pick = (label: string, options: { id: string; name: string }[], apply: (id: string) => void) => (
    <select value="" disabled={none} onChange={(e) => e.target.value && apply(e.target.value)}>
      <option value="">{label}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
  return (
    <div className="bulk-tables">
      <div className="row tight">
        <strong className="small">{t('Vybráno {n}', { n: tables.length })}</strong>
        <button className="link plain small" onClick={onAll}>
          {t('vybrat vše zobrazené')}
        </button>
      </div>
      {pick(t('Přidat do oblasti…'), model.areas, (id) => onApply(tables.filter((t) => !t.areas.includes(id)).map((t) => ({ ...t, areas: [...t.areas, id] }))))}
      {pick(t('Odebrat z oblasti…'), model.areas, (id) => onApply(tables.filter((t) => t.areas.includes(id)).map((t) => ({ ...t, areas: t.areas.filter((a) => a !== id) }))))}
      {pick(
        t('Nastavit stav…'),
        [...WORK_STATUSES.map((s) => ({ id: s.id as string, name: s.label })), { id: 'none', name: t('Bez stavu') }],
        (id) => onApply(tables.map((t) => ({ ...t, status: id === 'none' ? undefined : (id as WorkStatus) }))),
      )}
      {pick(
        t('Změnit typ…'),
        model.standards.tableTypes.map((t) => ({ id: t.id, name: `${t.name} (${t.layer})` })),
        // Generated history tables keep their type: it follows from the table they historize.
        (id) => onApply(tables.filter((t) => !t.historizes && t.type !== id).map((t) => updateTableHeader(t, { type: id }, ctx))),
      )}
      <button
        className="danger"
        disabled={none}
        onClick={async () => {
          // Dependencies inside the selection go with it; what stays in the model and would break is listed.
          const going = new Set(tables.map((x) => x.code));
          const affected = tables.flatMap((x) =>
            blocking(tableImpact(model, x))
              .filter((i) => i.kind !== 'data' && !(i.table && going.has(i.table)))
              .map((i) => ({ ...i, text: `${x.code}: ${i.text}` })),
          );
          const detail = affected.length ? `\n\n${t('Na tabulkách závisí:')}\n${impactLines(affected)}\n\n${t('Vazby a mappingy se nesmažou: zůstanou v modelu rozbité a ohlásí je Kontrola.')}` : '';
          if (await ask.confirm(t('Smazat {n} vybraných tabulek?', { n: tables.length }) + detail, DELETE)) onDelete(tables.map((x) => x.uid!));
        }}
      >
        {t('Smazat vybrané')}
      </button>
    </div>
  );
}
