import { activeScheme } from '../core/layers.ts';
import { DEFAULT_MAPPING_TEMPLATE, mappingIdFor } from '../core/mappings.ts';
import { SQL_DIALECTS, type Model, type SqlDialect } from '../core/types.ts';
import { TABLE_TYPES_FILE } from '../core/yamlio.ts';
import { LayerSchemesEditor } from './LayerSchemesEditor.tsx';
import { TableTypesEditor } from './TableTypesEditor.tsx';
import type { ModelStore } from './useModelStore.ts';

export function StandardsView({ model, store }: { model: Model; store: ModelStore }) {
  return (
    <div className="page">
      <h2>Standardy</h2>
      <p className="muted">
        Členění vrstev a typy tabulek s povinnými sloupci jsou standardy modelu. Upravují se zde a ukládají do{' '}
        <code>{TABLE_TYPES_FILE}</code> v repozitáři modelu.
      </p>
      <LayerSchemesEditor model={model} store={store} />

      <TableTypesEditor model={model} store={store} />
    </div>
  );
}

export function SettingsView({ model, store }: { model: Model; store: ModelStore }) {
  const m = model.manifest;
  const set = (patch: Partial<typeof m>) => store.actions.setManifest({ ...m, ...patch });
  const exampleTarget = model.mappings[0]?.target ?? model.tables[0]?.code ?? 'CUST';
  const exampleId = mappingIdFor({ target: exampleTarget, pattern: model.mappings[0]?.pattern ?? 'merge' }, model);
  return (
    <div className="page">
      <h2>Nastavení modelu</h2>
      <div className="grid-form panel">
        <label>
          Název modelu
          <input value={m.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label>
          Výchozí SQL dialekt
          <select value={m.sqlDialect} onChange={(e) => set({ sqlDialect: e.target.value as SqlDialect })}>
            {SQL_DIALECTS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
          <span className="muted small">Použije se pro mappingy a generované SQL; mapping si ho může přepsat.</span>
        </label>
        <label>
          Členění vrstev
          <select value={activeScheme(model)?.id ?? ''} onChange={(e) => set({ layerScheme: e.target.value })}>
            {model.standards.layerSchemes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <span className="muted small">
            Vrstva je schéma v databázi: změna přesune tabulky do jiných schémat (DDL, plnění, názvy mappingů). Odkazy <code>schéma.tabulka</code>{' '}
            v Source SQL se přepíšou samy.
          </span>
        </label>
        <label className="span2">
          Popis
          <textarea rows={2} value={m.description ?? ''} onChange={(e) => set({ description: e.target.value || undefined })} />
        </label>
        <label>
          Standard pojmenování mappingů
          <div className="row tight">
            <input
              spellCheck={false}
              value={m.naming.mappingTemplate}
              onChange={(e) => set({ naming: { ...m.naming, mappingTemplate: e.target.value } })}
              onBlur={(e) => !e.target.value.trim() && set({ naming: { ...m.naming, mappingTemplate: DEFAULT_MAPPING_TEMPLATE } })}
            />
            {m.naming.mappingTemplate !== DEFAULT_MAPPING_TEMPLATE && (
              <button type="button" onClick={() => set({ naming: { ...m.naming, mappingTemplate: DEFAULT_MAPPING_TEMPLATE } })}>
                Výchozí
              </button>
            )}
          </div>
          <span className="muted small">
            Zástupné symboly: <code>{'{layer}'}</code> vrstva (schéma), <code>{'{table}'}</code> kód tabulky,{' '}
            <code>{'{pattern}'}</code> vzor plnění (FULL, INC, MERGE, SCD2). Například <code>{exampleId}</code>. Mappingy s ručně zadaným ID
            se nepřejmenují.
          </span>
        </label>
        <label>
          Oddělovač zkratek v kódu
          <input value={m.naming.separator} maxLength={3} onChange={(e) => set({ naming: { ...m.naming, separator: e.target.value } })} />
        </label>
        <label>
          Maximální délka kódu
          <input
            type="number"
            min={1}
            value={m.naming.maxLength}
            onChange={(e) => set({ naming: { ...m.naming, maxLength: Number(e.target.value) || 30 } })}
          />
        </label>
        <label className="span2 inline check" title="Při každém uložení modelu se přepíše složka generated/<dialekt>/ (DDL po tabulkách, plnění po mappinzích), aby SQL v gitu odpovídalo modelu.">
          <input type="checkbox" checked={!!m.autoSaveSql} onChange={(e) => set({ autoSaveSql: e.target.checked || undefined })} /> při uložení modelu zapsat i vygenerované SQL do{' '}
          <code>generated/{m.sqlDialect}/</code>
        </label>
      </div>
      <p className="muted small">
        Formát modelu: verze {m.formatVersion}
        {m.savedWith && <> · naposledy uloženo DWH Studio {m.savedWith}</>}
      </p>
    </div>
  );
}
