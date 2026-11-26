import { useMemo, useState } from 'react';
import { groupByLayer } from '../core/layers.ts';
import { createContext as createModelContext, createTable, findTableType } from '../core/tables.ts';
import type { Model } from '../core/types.ts';
import type { Issue } from '../core/validate.ts';
import { ImportDialog } from './ImportDialog.tsx';
import { TableEditor } from './TableEditor.tsx';
import { UnknownWords } from './UnknownWords.tsx';
import type { ModelStore } from './useModelStore.ts';

interface Props {
  model: Model;
  store: ModelStore;
  issues: Issue[];
  /** uid of the selected table. */
  selected?: string;
  onSelect: (uid?: string) => void;
  /** Opens a mapping (by uid) in the mappings view. */
  onOpenMapping: (uid?: string) => void;
}

export function TablesView({ model, store, issues, selected, onSelect, onOpenMapping }: Props) {
  const [query, setQuery] = useState('');
  const [area, setArea] = useState('');
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);

  const layers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = model.tables.filter(
      (t) => (!area || t.areas.includes(area)) && (!q || t.name.toLowerCase().includes(q) || t.code.toLowerCase().includes(q)),
    );
    return groupByLayer(filtered, (t) => t, model);
  }, [model, query, area]);

  // Recommendations (missing descriptions…) are not counted here; they would mark every table.
  const issueCount = (code: string) => issues.filter((i) => i.table === code && i.level !== 'info').length;
  const table = model.tables.find((t) => t.uid === selected);
  const selectCode = (code?: string) => onSelect(code ? model.tables.find((t) => t.code === code)?.uid : undefined);

  return (
    <div className="split">
      {importing && <ImportDialog model={model} store={store} defaultArea={area} onClose={() => setImporting(false)} onCreated={onSelect} />}
      <aside className="sidebar">
        <div className="sidebar-tools">
          <input placeholder="Hledat tabulku…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">Všechny oblasti</option>
            {model.areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <div className="row tight">
            <button className="primary grow" onClick={() => setCreating(true)}>
              + Nová tabulka
            </button>
            <button onClick={() => setImporting(true)} title="Vytvořit tabulky z CREATE TABLE nebo ze seznamu sloupců (např. z Excelu)">
              Import…
            </button>
          </div>
        </div>
        {creating && (
          <NewTableForm
            model={model}
            store={store}
            defaultArea={area}
            onCancel={() => setCreating(false)}
            onCreate={(name, type, areas) => {
              const t = createTable(name, type, createModelContext(model), areas);
              if (model.tables.some((x) => x.code === t.code)) {
                alert(`Tabulka s kódem ${t.code} už existuje.`);
                return;
              }
              store.actions.addTable(t);
              setCreating(false);
              onSelect(t.uid);
            }}
          />
        )}
        <nav className="table-list">
          {layers.length === 0 && <p className="muted small">Žádné tabulky.</p>}
          {layers.map(({ layer, items }) => (
            <div key={layer.code}>
              <div className="layer" title={layer.name}>
                {layer.code}
                {layer.name !== layer.code && <span className="layer-name"> {layer.name}</span>}
              </div>
              {items.map((t) => (
                <button key={t.uid} className={`table-item ${t.uid === selected ? 'active' : ''}`} onClick={() => onSelect(t.uid)}>
                  <span className="code">{t.code}</span>
                  <span className="name">{t.name}</span>
                  {issueCount(t.code) > 0 && <span className="badge warn">{issueCount(t.code)}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <section className="content">
        {table ? (
          <TableEditor
            key={table.uid}
            table={table}
            model={model}
            store={store}
            issues={issues.filter((i) => i.table === table.code)}
            onSelect={selectCode}
            onOpenMapping={onOpenMapping}
            onOpenUid={onSelect}
          />
        ) : (
          <div className="empty">
            <p>Vyberte tabulku vlevo nebo založte novou.</p>
            <p className="muted small">
              {model.tables.length} tabulek · {model.areas.length} oblastí · {model.glossary.terms.length} pojmů v glosáři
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
      <input placeholder="Anglický název, např. Customer Account" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <select value={type} onChange={(e) => setType(e.target.value)}>
        {model.standards.tableTypes.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name} ({t.layer})
          </option>
        ))}
      </select>
      {preview && (
        <div className="small">
          Kód: <code>{preview}</code>
          {unknown.length > 0 && (
            <div>
              <UnknownWords words={unknown} model={model} store={store} />
            </div>
          )}
        </div>
      )}
      <div className="row">
        <button className="primary" type="submit" disabled={!name.trim()}>
          Vytvořit
        </button>
        <button type="button" onClick={onCancel}>
          Zrušit
        </button>
      </div>
    </form>
  );
}
