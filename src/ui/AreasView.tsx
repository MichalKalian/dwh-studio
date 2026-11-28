import { useState } from 'react';
import { DELETE, ask } from './ask.tsx';
import { AREA_COLORS } from '../core/palette.ts';
import type { Area, Model } from '../core/types.ts';
import type { ModelStore } from './useModelStore.ts';
import { ViewBar } from './ViewBar.tsx';
import { t } from '../core/i18n.ts';

const COLORS = AREA_COLORS;

function slug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function AreasView({ model, store, onOpenTable }: { model: Model; store: ModelStore; onOpenTable: (uid?: string) => void }) {
  const [editing, setEditing] = useState<{ area: Area; oldId?: string }>();

  const save = () => {
    if (!editing) return;
    const area = { ...editing.area, id: editing.area.id || slug(editing.area.name) };
    if (!area.id || !area.name.trim()) return;
    if (area.id !== editing.oldId && model.areas.some((a) => a.id === area.id)) {
      void ask.alert(t('Oblast s ID „{id}“ už existuje.', { id: area.id }));
      return;
    }
    store.actions.saveArea(area, editing.oldId);
    setEditing(undefined);
  };

  return (
    <div className="page">
      <ViewBar>
        <span className="hint">
          {t('{areas} oblastí · {tables} tabulek bez oblasti', { areas: model.areas.length, tables: model.tables.filter((x) => x.areas.length === 0).length })}
        </span>
      </ViewBar>
      <ViewBar align="right">
        <button className="primary" disabled={!!editing} onClick={() => setEditing({ area: { id: '', name: '', color: COLORS[model.areas.length % COLORS.length] } })}>
          {t('+ Nová oblast')}
        </button>
      </ViewBar>
      <h2>{t('Oblasti')}</h2>
      <p className="muted">{t('Oblast seskupuje tabulky (např. Zákazník, Účty, Pojistné smlouvy). Jedna tabulka může patřit do více oblastí.')}</p>

      {editing && (
        <div className="panel form-panel">
          <div className="grid-form">
            <label>
              {t('Název')}
              <input
                autoFocus
                value={editing.area.name}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    area: { ...editing.area, name: e.target.value, id: editing.oldId ? editing.area.id : slug(e.target.value) },
                  })
                }
              />
            </label>
            <label>
              {t('ID (název souboru)')}
              <input value={editing.area.id} onChange={(e) => setEditing({ ...editing, area: { ...editing.area, id: slug(e.target.value) } })} />
            </label>
            <label>
              {t('Barva')}
              <input type="color" value={editing.area.color ?? '#64748b'} onChange={(e) => setEditing({ ...editing, area: { ...editing.area, color: e.target.value } })} />
            </label>
            <label className="span2">
              {t('Popis')}
              <input
                value={editing.area.description ?? ''}
                onChange={(e) => setEditing({ ...editing, area: { ...editing.area, description: e.target.value || undefined } })}
              />
            </label>
          </div>
          <div className="row">
            <button className="primary" onClick={save}>
              {t('Uložit')}
            </button>
            <button onClick={() => setEditing(undefined)}>{t('Zrušit')}</button>
          </div>
        </div>
      )}

      <div className="area-grid">
        {model.areas.map((a) => {
          const tables = model.tables.filter((t) => t.areas.includes(a.id));
          return (
            <div key={a.id} className="area-card" style={{ borderTopColor: a.color }}>
              <div className="row spread">
                <strong>{a.name}</strong>
                <span className="muted small">{a.id}</span>
              </div>
              {a.description && <p className="small">{a.description}</p>}
              <div className="chips">
                {tables.map((t) => (
                  <button key={t.uid} className="chip" onClick={() => onOpenTable(t.uid)}>
                    {t.code}
                  </button>
                ))}
                {tables.length === 0 && <span className="muted small">{t('Žádné tabulky')}</span>}
              </div>
              <div className="row">
                <button onClick={() => setEditing({ area: { ...a }, oldId: a.id })}>{t('Upravit')}</button>
                <button
                  className="danger"
                  onClick={async () => {
                    if (await ask.confirm(t('Smazat oblast „{name}“? Tabulky zůstanou, jen se z oblasti odeberou.', { name: a.name }), DELETE)) store.actions.deleteArea(a.id);
                  }}
                >
                  {t('Smazat')}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
