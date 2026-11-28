import { tj } from './rich.tsx';
import { useState } from 'react';
import { DELETE, ask } from './ask.tsx';
import { activeScheme, assignBaseLayer, baseLayers, schemeIdFor, schemeProblems } from '../core/layers.ts';
import type { LayerScheme, Model, SchemeLayer } from '../core/types.ts';
import type { ModelStore } from './useModelStore.ts';
import { ViewBar } from './ViewBar.tsx';
import { t } from '../core/i18n.ts';

interface Draft {
  scheme: LayerScheme;
  /** True for a scheme that is not in the model yet; its id follows the name. */
  isNew: boolean;
}

/**
 * List and editor of layer schemes. A scheme is edited as a draft and saved at once: its layer
 * codes are schema names, so every change moves tables and rewrites references in Source SQL.
 */
export function LayerSchemesEditor({ model, store }: { model: Model; store: ModelStore }) {
  const [draft, setDraft] = useState<Draft>();
  const schemes = model.standards.layerSchemes;
  const active = activeScheme(model);
  const bases = baseLayers(model.standards);
  const tablesIn = (layer: SchemeLayer) =>
    model.tables.filter((t) => (layer.includes ?? []).includes(model.standards.tableTypes.find((tt) => tt.id === t.type)?.layer ?? '')).length;

  const startNew = () => {
    const source = active ?? schemes[0];
    const name = t('Nové členění');
    setDraft({
      isNew: true,
      scheme: { id: schemeIdFor(name, schemes.map((s) => s.id)), name, layers: (source?.layers ?? []).map((l) => ({ ...l, includes: [...(l.includes ?? [])] })) },
    });
  };

  const update = (scheme: LayerScheme) => draft && setDraft({ ...draft, scheme: draft.isNew ? { ...scheme, id: schemeIdFor(scheme.name, schemes.map((s) => s.id)) } : scheme });
  const setLayer = (index: number, patch: Partial<SchemeLayer>) => draft && update({ ...draft.scheme, layers: draft.scheme.layers.map((l, i) => (i === index ? { ...l, ...patch } : l)) });
  const moveLayer = (index: number, delta: number) => {
    if (!draft) return;
    const target = index + delta;
    if (target < 0 || target >= draft.scheme.layers.length) return;
    const layers = [...draft.scheme.layers];
    [layers[index], layers[target]] = [layers[target], layers[index]];
    update({ ...draft.scheme, layers });
  };

  const problems = draft ? schemeProblems(draft.scheme, model.standards) : [];
  const editingActive = !!draft && !draft.isNew && draft.scheme.id === active?.id;
  const save = (activate: boolean) => {
    if (!draft || problems.length) return;
    const clean: LayerScheme = { ...draft.scheme, name: draft.scheme.name.trim(), layers: draft.scheme.layers.map((l) => ({ ...l, code: l.code.trim(), name: l.name.trim() || l.code.trim() })) };
    store.actions.saveLayerScheme(clean, activate);
    setDraft(undefined);
  };

  return (
    <>
      <ViewBar align="right">
        <button onClick={startNew} disabled={!!draft} title={t('Založí nové členění vrstev jako kopii aktivního')}>
          {t('+ Nové členění vrstev')}
        </button>
      </ViewBar>
      <h3>{t('Členění vrstev')}</h3>
      <p className="muted small">
        {t('Vrstva je schéma v databázi. Členění určuje, do kterého schématu patří tabulky jednotlivých typů; kód vrstvy je název schématu. Podle aktivního členění se generuje DDL i plnění.')}
      </p>
      <table className="grid compact">
        <thead>
          <tr>
            <th>{t('Členění')}</th>
            <th>{t('Vrstvy = schémata (a vrstvy typů tabulek, které do nich patří)')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {schemes.map((s) => (
            <tr key={s.id}>
              <td>
                {s.name} <span className="muted small">({s.id})</span>
                {s.id === active?.id && <span className="badge">{t('aktivní')}</span>}
              </td>
              <td className="small">
                {s.layers.map((l, i) => (
                  <span key={i} className="scheme-layer">
                    <b>{l.code}</b> {l.name !== l.code ? `${l.name} ` : ''}
                    <span className="muted">← {(l.includes ?? []).join(', ') || 'nic'}</span>
                  </span>
                ))}
              </td>
              <td className="actions">
                {s.id !== active?.id && (
                  <button disabled={!!draft} title={t('Tabulky se přesunou do schémat tohoto členění')} onClick={() => store.actions.setManifest({ ...model.manifest, layerScheme: s.id })}>
                    {t('Použít')}
                  </button>
                )}
                <button disabled={!!draft} onClick={() => setDraft({ isNew: false, scheme: { ...s, layers: s.layers.map((l) => ({ ...l, includes: [...(l.includes ?? [])] })) } })}>
                  {t('Upravit')}
                </button>
                <button
                  className="danger"
                  disabled={!!draft || schemes.length <= 1}
                  title={schemes.length <= 1 ? t('Poslední členění nelze smazat') : undefined}
                  onClick={async () => {
                    const note = s.id === active?.id ? t(' Je aktivní; tabulky se přesunou do schémat jiného členění.') : '';
                    if (await ask.confirm(t('Smazat členění „{name}“?{note}', { name: s.name, note }), DELETE)) store.actions.deleteLayerScheme(s.id);
                  }}
                >
                  {t('Smazat')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {draft && (
        <div className="panel form-panel scheme-editor">
          <div className="grid-form">
            <label>
              {t('Název členění')}
              <input autoFocus value={draft.scheme.name} onChange={(e) => update({ ...draft.scheme, name: e.target.value })} />
            </label>
            <label>
              ID
              <input value={draft.scheme.id} disabled />
              <span className="muted small">{draft.isNew ? t('Vznikne z názvu.') : t('ID uloženého členění se nemění.')}</span>
            </label>
          </div>
          <table className="grid compact">
            <thead>
              <tr>
                <th>{t('Kód vrstvy = název schématu')}</th>
                <th>{t('Název')}</th>
                <th>{t('Vrstvy typů tabulek v tomto schématu')}</th>
                <th title={t('Počet tabulek modelu, které do schématu připadnou')}>{t('Tabulek')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {draft.scheme.layers.map((l, i) => (
                <tr key={i}>
                  <td>
                    <input spellCheck={false} value={l.code} onChange={(e) => setLayer(i, { code: e.target.value.toUpperCase() })} />
                  </td>
                  <td>
                    <input value={l.name} onChange={(e) => setLayer(i, { name: e.target.value })} />
                  </td>
                  <td>
                    <div className="chips">
                      {bases.map((b) => {
                        const on = (l.includes ?? []).includes(b);
                        return (
                          <button
                            key={b}
                            type="button"
                            className={`chip ${on ? 'on base-on' : ''}`}
                            title={on ? t('{b} patří do tohoto schématu', { b }) : t('Přesunout {b} do tohoto schématu', { b })}
                            onClick={() => !on && update(assignBaseLayer(draft.scheme, b, i))}
                          >
                            {b}
                          </button>
                        );
                      })}
                    </div>
                  </td>
                  <td>{tablesIn(l)}</td>
                  <td className="actions">
                    <button title={t('Nahoru')} onClick={() => moveLayer(i, -1)}>
                      ↑
                    </button>
                    <button title={t('Dolů')} onClick={() => moveLayer(i, 1)}>
                      ↓
                    </button>
                    <button title={t('Odebrat vrstvu')} onClick={() => update({ ...draft.scheme, layers: draft.scheme.layers.filter((_, j) => j !== i) })}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row">
            <button onClick={() => update({ ...draft.scheme, layers: [...draft.scheme.layers, { code: '', name: '', includes: [] }] })}>{t('+ Přidat vrstvu')}</button>
            <span className="muted small">{t('Každá vrstva typů tabulek ({layers}) patří právě do jednoho schématu; kliknutím ji přesunete.', { layers: bases.join(', ') })}</span>
          </div>
          {problems.length > 0 && (
            <ul className="issues">
              {problems.map((p, i) => (
                <li key={i} className="error">
                  {p}
                </li>
              ))}
            </ul>
          )}
          {editingActive && problems.length === 0 && (
            <p className="warn-text small">
              {tj('Toto členění je aktivní: uložením se tabulky přesunou do nových schémat, mappingy se přejmenují a odkazy {reference} v Source SQL se přepíšou.', { reference: <code>{t('schéma.tabulka')}</code> })}
            </p>
          )}
          <div className="row">
            <button className="primary" disabled={problems.length > 0} onClick={() => save(false)}>
              {t('Uložit členění')}
            </button>
            {!editingActive && (
              <button disabled={problems.length > 0} onClick={() => save(true)} title={t('Uloží členění a hned ho použije pro model')}>
                {t('Uložit a použít')}
              </button>
            )}
            <button onClick={() => setDraft(undefined)}>{t('Zrušit')}</button>
          </div>
        </div>
      )}
    </>
  );
}
