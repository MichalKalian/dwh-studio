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
  const scheme = activeScheme(model);
  const exampleTarget = model.mappings[0]?.target ?? model.tables[0]?.code ?? 'CUST';
  const exampleId = mappingIdFor({ target: exampleTarget, pattern: model.mappings[0]?.pattern ?? 'merge' }, model);
  return (
    <div className="page wide">
      <h2>Nastavení modelu</h2>
      <table className="grid property-grid">
        <thead>
          <tr>
            <th>Vlastnost</th>
            <th>Hodnota</th>
            <th>Význam</th>
          </tr>
        </thead>
        <tbody>
          <tr className="group">
            <th colSpan={3} scope="colgroup">
              Model
            </th>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-name">Název modelu</label>
            </th>
            <td className="value">
              <input id="set-name" value={m.name} onChange={(e) => set({ name: e.target.value })} />
            </td>
            <td className="meaning">Zobrazuje se v horní liště a v dokumentaci.</td>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-description">Popis</label>
            </th>
            <td className="value">
              <textarea id="set-description" rows={2} value={m.description ?? ''} onChange={(e) => set({ description: e.target.value || undefined })} />
            </td>
            <td className="meaning">Záhlaví dokumentace modelu.</td>
          </tr>

          <tr className="group">
            <th colSpan={3} scope="colgroup">
              SQL a vrstvy
            </th>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-dialect">Výchozí SQL dialekt</label>
            </th>
            <td className="value">
              <select id="set-dialect" value={m.sqlDialect} onChange={(e) => set({ sqlDialect: e.target.value as SqlDialect })}>
                {SQL_DIALECTS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </td>
            <td className="meaning">Použije se pro mappingy a generované SQL; mapping si ho může přepsat.</td>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-scheme">Členění vrstev</label>
            </th>
            <td className="value">
              <select id="set-scheme" value={scheme?.id ?? ''} onChange={(e) => set({ layerScheme: e.target.value })}>
                {model.standards.layerSchemes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </td>
            <td className="meaning">
              Vrstva je schéma v databázi: změna přesune tabulky do jiných schémat (DDL, plnění, názvy mappingů). Odkazy <code>schéma.tabulka</code> v
              Source SQL se přepíšou samy.
            </td>
          </tr>
          <tr>
            <th scope="row">Schémata</th>
            <td className="value">
              <code>{(scheme?.layers ?? []).map((l) => l.code).join(' · ')}</code>
            </td>
            <td className="meaning">Vyplývá ze zvoleného členění; upravuje se ve Standardech.</td>
          </tr>

          <tr className="group">
            <th colSpan={3} scope="colgroup">
              Pojmenování
            </th>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-separator">Oddělovač zkratek v kódu</label>
            </th>
            <td className="value">
              <input id="set-separator" className="short mono" value={m.naming.separator} maxLength={3} onChange={(e) => set({ naming: { ...m.naming, separator: e.target.value } })} />
            </td>
            <td className="meaning">Spojuje zkratky z glosáře do kódu tabulky a sloupce.</td>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-max">Maximální délka kódu</label>
            </th>
            <td className="value">
              <input
                id="set-max"
                className="short"
                type="number"
                min={1}
                value={m.naming.maxLength}
                onChange={(e) => set({ naming: { ...m.naming, maxLength: Number(e.target.value) || 30 } })}
              />
            </td>
            <td className="meaning">Delší kód hlásí Kontrola jako varování.</td>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-template">Standard pojmenování mappingů</label>
            </th>
            <td className="value">
              <div className="row tight">
                <input
                  id="set-template"
                  className="mono"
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
            </td>
            <td className="meaning">
              Zástupné symboly: <code>{'{layer}'}</code> vrstva (schéma), <code>{'{table}'}</code> kód tabulky, <code>{'{pattern}'}</code> vzor plnění
              (FULL, INC, MERGE, SCD2). Například <code>{exampleId}</code>. Mappingy s ručně zadaným ID se nepřejmenují.
            </td>
          </tr>

          <tr className="group">
            <th colSpan={3} scope="colgroup">
              Ukládání
            </th>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-autosave">Ukládat i vygenerované SQL</label>
            </th>
            <td className="value">
              <input id="set-autosave" type="checkbox" checked={!!m.autoSaveSql} onChange={(e) => set({ autoSaveSql: e.target.checked || undefined })} />
            </td>
            <td className="meaning">
              Při každém uložení modelu se přepíše složka <code>generated/{m.sqlDialect}/</code> (DDL po tabulkách, plnění po mappinzích), aby SQL v gitu
              odpovídalo modelu.
            </td>
          </tr>
          <tr>
            <th scope="row">Formát modelu</th>
            <td className="value">
              verze {m.formatVersion}
              {m.savedWith && <> · uloženo v DWH Studio {m.savedWith}</>}
            </td>
            <td className="meaning">
              Uloženo v souboru <code>dwh-model.yaml</code>.
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
