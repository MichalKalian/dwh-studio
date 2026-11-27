import { useState } from 'react';
import { DELETE, ask } from './ask.tsx';
import { activeScheme, baseLayers, schemaOf } from '../core/layers.ts';
import { cleanTableType, newTableType, tablesOfType, typeDeletionBlock, typeIdFor, typeProblems } from '../core/rebuild.ts';
import { COLUMN_ROLES, type ColumnRole, type ColumnTemplate, type Model, type TableType } from '../core/types.ts';
import { LOGICAL_TYPES } from './TableEditor.tsx';
import type { ModelStore } from './useModelStore.ts';
import { ViewBar } from './ViewBar.tsx';

interface Draft {
  type: TableType;
  /** True for a type that is not in the model yet; its id follows the name. */
  isNew: boolean;
}

const roleLabel = (role?: ColumnRole) => (role ? (COLUMN_ROLES.find((r) => r.id === role)?.label ?? role) : '');
const copyType = (t: TableType): TableType => ({ ...t, mandatoryColumns: t.mandatoryColumns.map((c) => ({ ...c })) });

/**
 * Table types with their mandatory columns. A type is edited as a draft and saved at once,
 * because saving rebuilds every table of the type (codes, standard columns, references).
 */
export function TableTypesEditor({ model, store }: { model: Model; store: ModelStore }) {
  const [draft, setDraft] = useState<Draft>();
  const types = model.standards.tableTypes;

  const update = (type: TableType) => draft && setDraft({ ...draft, type: draft.isNew ? { ...type, id: typeIdFor(type.name, model) } : type });
  const save = () => {
    if (!draft || typeProblems(draft.type, model).length) return;
    store.actions.saveTableType(cleanTableType(draft.type));
    setDraft(undefined);
  };

  return (
    <>
      <ViewBar align="right">
        <button disabled={!!draft} onClick={() => setDraft({ isNew: true, type: newTableType(model) })}>
          + Nový typ tabulky
        </button>
      </ViewBar>
      <h3>Typy tabulek</h3>
      <p className="muted small">
        Typ určuje vrstvu tabulky, prefix a sufix jejího kódu a povinné (standardní) sloupce. Zástupné symboly v názvu a kódu sloupce:{' '}
        <code>{'{base_code}'}</code> kód tabulky bez prefixu a sufixu, <code>{'{code}'}</code> celý kód, <code>{'{name}'}</code> název tabulky,{' '}
        <code>{'{source_base_code}'}</code> a <code>{'{source_name}'}</code> totéž pro tabulku, kterou historizovaná tabulka historizuje. Role
        říká generátoru SQL, co do sloupce patří.
      </p>
      {draft?.isNew && <TypeForm draft={draft} model={model} onChange={update} onSave={save} onCancel={() => setDraft(undefined)} />}
      {types.map((t) =>
        draft && !draft.isNew && draft.type.id === t.id ? (
          <TypeForm key={t.id} draft={draft} model={model} onChange={update} onSave={save} onCancel={() => setDraft(undefined)} />
        ) : (
          <TypePanel
            key={t.id}
            type={t}
            model={model}
            disabled={!!draft}
            onEdit={() => setDraft({ isNew: false, type: copyType(t) })}
            onCopy={() => setDraft({ isNew: true, type: newTableType(model, t) })}
            onDelete={async () => {
              if (await ask.confirm(`Smazat typ tabulky „${t.name}“?`, DELETE)) store.actions.deleteTableType(t.id);
            }}
          />
        ),
      )}
      <datalist id="template-types">
        {LOGICAL_TYPES.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
    </>
  );
}

function TypePanel({ type: t, model, disabled, onEdit, onCopy, onDelete }: { type: TableType; model: Model; disabled: boolean; onEdit: () => void; onCopy: () => void; onDelete: () => void }) {
  const used = tablesOfType(model, t.id).length;
  const block = typeDeletionBlock(model, t.id);
  return (
    <div className="panel">
      <div className="row spread">
        <strong>
          <span className="swatch" style={{ background: t.color ?? '#475569' }} /> {t.name} <span className="muted">({t.id})</span>
        </strong>
        <span className="small">
          vrstva <b>{t.layer}</b> · schéma <code>{schemaOf({ type: t.id } as Parameters<typeof schemaOf>[0], model)}</code>
          {t.codePrefix && (
            <>
              {' '}
              · prefix <code>{t.codePrefix}</code>
            </>
          )}
          {t.codeSuffix && (
            <>
              {' '}
              · sufix <code>{t.codeSuffix}</code>
            </>
          )}
          {t.historizedType && <> · lze historizovat → {t.historizedType}</>} · {used} tabulek
        </span>
        <span className="row">
          <button disabled={disabled} onClick={onEdit}>
            Upravit
          </button>
          <button disabled={disabled} onClick={onCopy} title="Založí nový typ jako kopii tohoto">
            Kopie
          </button>
          <button className="danger" disabled={disabled || !!block} title={block} onClick={onDelete}>
            Smazat
          </button>
        </span>
      </div>
      {t.description && <p className="small">{t.description}</p>}
      <table className="grid compact">
        <thead>
          <tr>
            <th>Pozice</th>
            <th>Název</th>
            <th>Kód</th>
            <th>Typ</th>
            <th>PK</th>
            <th>Null</th>
            <th title="Význam sloupce pro generované SQL">Role</th>
            <th>Popis EN</th>
            <th>Popis CZ</th>
          </tr>
        </thead>
        <tbody>
          {t.mandatoryColumns.map((c, i) => (
            <tr key={i}>
              <td className="small">{c.position === 'start' ? 'začátek' : 'konec'}</td>
              <td>{c.name}</td>
              <td>
                <code>{c.code}</code>
              </td>
              <td>{c.type}</td>
              <td className="center">{c.pk ? '✓' : ''}</td>
              <td className="center">{c.nullable ? '✓' : ''}</td>
              <td className="small">{roleLabel(c.role)}</td>
              <td className="small muted">{c.descriptionEn}</td>
              <td className="small muted">{c.descriptionCz}</td>
            </tr>
          ))}
          {t.mandatoryColumns.length === 0 && (
            <tr>
              <td colSpan={9} className="muted small">
                Typ nemá žádné povinné sloupce.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function TypeForm({ draft, model, onChange, onSave, onCancel }: { draft: Draft; model: Model; onChange: (t: TableType) => void; onSave: () => void; onCancel: () => void }) {
  const t = draft.type;
  const set = (patch: Partial<TableType>) => onChange({ ...t, ...patch });
  const setColumn = (index: number, patch: Partial<ColumnTemplate>) => set({ mandatoryColumns: t.mandatoryColumns.map((c, i) => (i === index ? { ...c, ...patch } : c)) });
  const moveColumn = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= t.mandatoryColumns.length) return;
    const columns = [...t.mandatoryColumns];
    [columns[index], columns[target]] = [columns[target], columns[index]];
    set({ mandatoryColumns: columns });
  };

  const problems = typeProblems(t, model);
  const used = draft.isNew ? 0 : tablesOfType(model, t.id).length;
  const layers = baseLayers(model.standards);
  const scheme = activeScheme(model);
  const layerPlaced = !scheme || scheme.layers.some((l) => (l.includes ?? []).includes(t.layer.trim()));
  const others = model.standards.tableTypes.filter((x) => x.id !== t.id);

  return (
    <div className="panel form-panel type-editor">
      <div className="grid-form">
        <label>
          Název typu
          <input autoFocus value={t.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label>
          ID
          <input value={t.id} disabled />
          <span className="muted small">{draft.isNew ? 'Vznikne z názvu.' : 'ID uloženého typu se nemění.'}</span>
        </label>
        <label>
          Barva v diagramu
          <input type="color" value={t.color ?? '#475569'} onChange={(e) => set({ color: e.target.value })} />
        </label>
        <label>
          Vrstva
          <input list="type-layers" spellCheck={false} value={t.layer} onChange={(e) => set({ layer: e.target.value.toUpperCase() })} />
          <datalist id="type-layers">
            {layers.map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
          {layerPlaced ? (
            <span className="muted small">Schéma v databázi určuje členění vrstev.</span>
          ) : (
            <span className="warn-text small">Vrstva není v aktivním členění vrstev. Po uložení ji tam zařaďte, jinak kontrola modelu ohlásí chybu.</span>
          )}
        </label>
        <label>
          Prefix kódu tabulky
          <input spellCheck={false} placeholder="např. D_" value={t.codePrefix ?? ''} onChange={(e) => set({ codePrefix: e.target.value.toUpperCase() || undefined })} />
        </label>
        <label>
          Sufix kódu tabulky
          <input spellCheck={false} placeholder="např. _H" value={t.codeSuffix ?? ''} onChange={(e) => set({ codeSuffix: e.target.value.toUpperCase() || undefined })} />
        </label>
        <label className="span2">
          Popis
          <input value={t.description ?? ''} onChange={(e) => set({ description: e.target.value || undefined })} />
        </label>
        <label>
          Historizace do typu
          <select value={t.historizedType ?? ''} onChange={(e) => set({ historizedType: e.target.value || undefined })}>
            <option value="">— tabulky tohoto typu se nehistorizují —</option>
            {others.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          {t.historizedType && (
            <input
              placeholder="Sufix názvu historie, např. History"
              value={t.historizedNameSuffix ?? ''}
              onChange={(e) => set({ historizedNameSuffix: e.target.value || undefined })}
            />
          )}
        </label>
      </div>

      <div className="grid-scroll">
      <table className="grid compact type-columns">
        <thead>
          <tr>
            <th>Pozice</th>
            <th>Název (anglicky)</th>
            <th>Kód</th>
            <th>Typ</th>
            <th title="Primární klíč">PK</th>
            <th title="Povolit NULL">Null</th>
            <th title="Význam sloupce pro generované SQL">Role</th>
            <th>Popis EN</th>
            <th>Popis CZ</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {t.mandatoryColumns.map((c, i) => (
            <tr key={i}>
              <td>
                <select value={c.position} onChange={(e) => setColumn(i, { position: e.target.value as ColumnTemplate['position'] })} title="Před sloupci uživatele, nebo za nimi">
                  <option value="start">začátek</option>
                  <option value="end">konec</option>
                </select>
              </td>
              <td>
                <input value={c.name} onChange={(e) => setColumn(i, { name: e.target.value })} />
              </td>
              <td>
                <input spellCheck={false} value={c.code} onChange={(e) => setColumn(i, { code: e.target.value })} />
              </td>
              <td>
                <input list="template-types" className="narrow" value={c.type} onChange={(e) => setColumn(i, { type: e.target.value })} />
              </td>
              <td className="center">
                <input type="checkbox" checked={!!c.pk} onChange={(e) => setColumn(i, { pk: e.target.checked || undefined, ...(e.target.checked ? { nullable: false } : {}) })} />
              </td>
              <td className="center">
                <input type="checkbox" checked={!!c.nullable} disabled={!!c.pk} onChange={(e) => setColumn(i, { nullable: e.target.checked })} />
              </td>
              <td>
                <select value={c.role ?? ''} onChange={(e) => setColumn(i, { role: (e.target.value || undefined) as ColumnRole | undefined })}>
                  <option value="">—</option>
                  {COLUMN_ROLES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <textarea rows={1} lang="en" value={c.descriptionEn ?? ''} onChange={(e) => setColumn(i, { descriptionEn: e.target.value || undefined })} />
              </td>
              <td>
                <textarea rows={1} lang="cs" value={c.descriptionCz ?? ''} onChange={(e) => setColumn(i, { descriptionCz: e.target.value || undefined })} />
              </td>
              <td className="actions">
                <button title="Nahoru" onClick={() => moveColumn(i, -1)}>
                  ↑
                </button>
                <button title="Dolů" onClick={() => moveColumn(i, 1)}>
                  ↓
                </button>
                <button title="Odebrat sloupec" onClick={() => set({ mandatoryColumns: t.mandatoryColumns.filter((_, j) => j !== i) })}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <div className="row">
        <button onClick={() => set({ mandatoryColumns: [...t.mandatoryColumns, { name: '', code: '', type: 'string(100)', nullable: false, position: 'end' }] })}>
          + Přidat sloupec
        </button>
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
      {used > 0 && problems.length === 0 && (
        <p className="warn-text small">
          Typ používá {used} tabulek. Uložením se jim přegenerují standardní sloupce a kódy podle prefixu a sufixu; vazby, mappingy, diagramy
          a testovací data se přizpůsobí. Odebraný sloupec z tabulek zmizí i s výrazy v mappingech.
        </p>
      )}
      <div className="row">
        <button className="primary" disabled={problems.length > 0} onClick={onSave}>
          Uložit typ
        </button>
        <button onClick={onCancel}>Zrušit</button>
      </div>
    </div>
  );
}
