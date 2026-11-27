import { useState } from 'react';
import { DELETE, ask } from './ask.tsx';
import { activeScheme, assignBaseLayer, baseLayers, schemeIdFor, schemeProblems } from '../core/layers.ts';
import type { LayerScheme, Model, SchemeLayer } from '../core/types.ts';
import type { ModelStore } from './useModelStore.ts';
import { ViewBar } from './ViewBar.tsx';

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
    const name = 'Nové členění';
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
        <button onClick={startNew} disabled={!!draft} title="Založí nové členění vrstev jako kopii aktivního">
          + Nové členění vrstev
        </button>
      </ViewBar>
      <h3>Členění vrstev</h3>
      <p className="muted small">
        Vrstva je schéma v databázi. Členění určuje, do kterého schématu patří tabulky jednotlivých typů; kód vrstvy je název schématu. Podle
        aktivního členění se generuje DDL i plnění.
      </p>
      <table className="grid compact">
        <thead>
          <tr>
            <th>Členění</th>
            <th>Vrstvy = schémata (a vrstvy typů tabulek, které do nich patří)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {schemes.map((s) => (
            <tr key={s.id}>
              <td>
                {s.name} <span className="muted small">({s.id})</span>
                {s.id === active?.id && <span className="badge">aktivní</span>}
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
                  <button disabled={!!draft} title="Tabulky se přesunou do schémat tohoto členění" onClick={() => store.actions.setManifest({ ...model.manifest, layerScheme: s.id })}>
                    Použít
                  </button>
                )}
                <button disabled={!!draft} onClick={() => setDraft({ isNew: false, scheme: { ...s, layers: s.layers.map((l) => ({ ...l, includes: [...(l.includes ?? [])] })) } })}>
                  Upravit
                </button>
                <button
                  className="danger"
                  disabled={!!draft || schemes.length <= 1}
                  title={schemes.length <= 1 ? 'Poslední členění nelze smazat' : undefined}
                  onClick={async () => {
                    const note = s.id === active?.id ? ' Je aktivní; tabulky se přesunou do schémat jiného členění.' : '';
                    if (await ask.confirm(`Smazat členění „${s.name}“?${note}`, DELETE)) store.actions.deleteLayerScheme(s.id);
                  }}
                >
                  Smazat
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
              Název členění
              <input autoFocus value={draft.scheme.name} onChange={(e) => update({ ...draft.scheme, name: e.target.value })} />
            </label>
            <label>
              ID
              <input value={draft.scheme.id} disabled />
              <span className="muted small">{draft.isNew ? 'Vznikne z názvu.' : 'ID uloženého členění se nemění.'}</span>
            </label>
          </div>
          <table className="grid compact">
            <thead>
              <tr>
                <th>Kód vrstvy = název schématu</th>
                <th>Název</th>
                <th>Vrstvy typů tabulek v tomto schématu</th>
                <th title="Počet tabulek modelu, které do schématu připadnou">Tabulek</th>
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
                            title={on ? `${b} patří do tohoto schématu` : `Přesunout ${b} do tohoto schématu`}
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
                    <button title="Nahoru" onClick={() => moveLayer(i, -1)}>
                      ↑
                    </button>
                    <button title="Dolů" onClick={() => moveLayer(i, 1)}>
                      ↓
                    </button>
                    <button title="Odebrat vrstvu" onClick={() => update({ ...draft.scheme, layers: draft.scheme.layers.filter((_, j) => j !== i) })}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row">
            <button onClick={() => update({ ...draft.scheme, layers: [...draft.scheme.layers, { code: '', name: '', includes: [] }] })}>+ Přidat vrstvu</button>
            <span className="muted small">Každá vrstva typů tabulek ({bases.join(', ')}) patří právě do jednoho schématu; kliknutím ji přesunete.</span>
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
              Toto členění je aktivní: uložením se tabulky přesunou do nových schémat, mappingy se přejmenují a odkazy <code>schéma.tabulka</code>{' '}
              v Source SQL se přepíšou.
            </p>
          )}
          <div className="row">
            <button className="primary" disabled={problems.length > 0} onClick={() => save(false)}>
              Uložit členění
            </button>
            {!editingActive && (
              <button disabled={problems.length > 0} onClick={() => save(true)} title="Uloží členění a hned ho použije pro model">
                Uložit a použít
              </button>
            )}
            <button onClick={() => setDraft(undefined)}>Zrušit</button>
          </div>
        </div>
      )}
    </>
  );
}
