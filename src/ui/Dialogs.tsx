import { useEffect, useMemo, useRef, useState } from 'react';
import { searchModel, type SearchHit, type SearchKind } from '../core/search.ts';
import { pendingSqlChanges, renameLabel, type Rename } from '../core/sqlrewrite.ts';
import type { Model } from '../core/types.ts';
import { fileChanges, type FileMap } from '../core/yamlio.ts';
import { DiffCount, DiffView, Modal } from './Modal.tsx';

const STATUS_LABEL = { added: 'nový', modified: 'změněný', deleted: 'smazaný' } as const;

/** What saving will write: every new, changed and removed file with its diff. */
export function ChangesDialog({ model, snapshot, canSave, onSave, onClose }: { model: Model; snapshot: FileMap; canSave: boolean; onSave: () => void; onClose: () => void }) {
  const changes = useMemo(() => fileChanges(model, snapshot), [model, snapshot]);
  const [open, setOpen] = useState<string | undefined>(changes.length === 1 ? changes[0].path : undefined);
  return (
    <Modal title={`Neuložené změny (${changes.length} souborů)`} onClose={onClose} wide>
      {changes.length === 0 && <p className="muted">Model je uložený, žádné změny.</p>}
      <div className="change-list">
        {changes.map((c) => (
          <div key={c.path} className="change">
            <button className="change-head" onClick={() => setOpen(open === c.path ? undefined : c.path)}>
              <span>{open === c.path ? '▾' : '▸'}</span>
              <code>{c.path}</code>
              <span className={`badge ${c.status === 'deleted' ? 'err' : c.status === 'added' ? 'info' : ''}`}>{STATUS_LABEL[c.status]}</span>
              <DiffCount before={c.before} after={c.after} />
            </button>
            {open === c.path && <DiffView before={c.before} after={c.after} />}
          </div>
        ))}
      </div>
      <div className="row modal-actions">
        {canSave && (
          <button
            className="primary"
            disabled={changes.length === 0}
            onClick={() => {
              onSave();
              onClose();
            }}
          >
            Uložit do složky
          </button>
        )}
        <button onClick={onClose}>Zavřít</button>
        {!canSave && <span className="muted small">Demo model se neukládá; takto by vypadaly soubory po uložení.</span>}
      </div>
    </Modal>
  );
}

/** Preview of rewriting the Source SQL of mappings after tables or columns were renamed. */
export function RenamesDialog({ model, renames, onResolve, onClose }: { model: Model; renames: Rename[]; onResolve: (apply: boolean) => void; onClose: () => void }) {
  const changes = useMemo(() => pendingSqlChanges(model, renames), [model, renames]);
  return (
    <Modal title="Přepsat Source SQL po přejmenování" onClose={onClose} wide>
      <p className="muted small">
        Přejmenováno: {renames.map(renameLabel).join(', ')}. Přepíšou se odkazy na tabulky a sloupce zapsané s tabulkou nebo jejím aliasem (
        <code>S.EMAIL</code>). Samostatné názvy sloupců, řetězce a komentáře zůstanou beze změny.
      </p>
      <div className="change-list">
        {changes.map((c) => (
          <div key={c.mapping.uid} className="change">
            <div className="change-head static">
              <code>{c.mapping.id}</code>
              <DiffCount before={c.before} after={c.after} />
            </div>
            <DiffView before={c.before} after={c.after} />
          </div>
        ))}
      </div>
      <div className="row modal-actions">
        <button
          className="primary"
          onClick={() => {
            onResolve(true);
            onClose();
          }}
        >
          Přepsat SQL v {changes.length} {changes.length === 1 ? 'mappingu' : 'mappinzích'}
        </button>
        <button
          title="SQL zůstane, jak je, a upozornění zmizí"
          onClick={() => {
            onResolve(false);
            onClose();
          }}
        >
          Nepřepisovat
        </button>
        <button onClick={onClose}>Později</button>
      </div>
    </Modal>
  );
}

const KIND_LABEL: Record<SearchKind, string> = { view: 'Záložka', table: 'Tabulka', column: 'Sloupec', mapping: 'Mapping', term: 'Glosář', area: 'Oblast' };

/** "Go to anything": tables, columns, mappings, areas, glossary terms and tabs. */
export function SearchPalette({ model, views, onPick, onClose }: { model: Model; views: { id: string; label: string }[]; onPick: (hit: SearchHit) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const hits = useMemo(() => searchModel(model, query, views, 40), [model, query, views]);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const pick = (hit?: SearchHit) => {
    if (!hit) return;
    onPick(hit);
    onClose();
  };

  return (
    <Modal onClose={onClose}>
      <input
        className="search-input"
        autoFocus
        placeholder="Hledat tabulku, sloupec, mapping, pojem nebo záložku…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(hits.length - 1, a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(hits[active]);
          }
        }}
      />
      <div className="search-results" ref={list}>
        {hits.map((h, i) => (
          <button key={`${h.kind}-${h.title}-${i}`} className={`search-hit ${i === active ? 'active' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => pick(h)}>
            <span className="kind">{KIND_LABEL[h.kind]}</span>
            <span className="title">{h.title}</span>
            <span className="detail">{h.detail}</span>
          </button>
        ))}
        {hits.length === 0 && <p className="muted small pad">Nic nenalezeno.</p>}
      </div>
      <p className="muted small search-hint">↑↓ výběr · Enter otevřít · Esc zavřít</p>
    </Modal>
  );
}
