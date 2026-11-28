import { tj } from './rich.tsx';
import { useFlag } from './prefs.ts';
import { activeScheme } from '../core/layers.ts';
import { DEFAULT_MAPPING_TEMPLATE, mappingIdFor } from '../core/mappings.ts';
import { SQL_DIALECTS, type Model, type SqlDialect } from '../core/types.ts';
import { TABLE_TYPES_FILE } from '../core/yamlio.ts';
import { LayerSchemesEditor } from './LayerSchemesEditor.tsx';
import { TableTypesEditor } from './TableTypesEditor.tsx';
import type { ModelStore } from './useModelStore.ts';
import { t } from '../core/i18n.ts';

export function StandardsView({ model, store }: { model: Model; store: ModelStore }) {
  return (
    <div className="page">
      <h2>{t('Standardy')}</h2>
      <p className="muted">
        {tj('Členění vrstev a typy tabulek s povinnými sloupci jsou standardy modelu. Upravují se zde a ukládají do {file} v repozitáři modelu.', { file: <code>{TABLE_TYPES_FILE}</code> })}
      </p>
      <LayerSchemesEditor model={model} store={store} />

      <TableTypesEditor model={model} store={store} />
    </div>
  );
}

export function SettingsView({ model, store }: { model: Model; store: ModelStore }) {
  const [pullRequests, setPullRequests] = useFlag('pullRequests');
  const m = model.manifest;
  const set = (patch: Partial<typeof m>) => store.actions.setManifest({ ...m, ...patch });
  const scheme = activeScheme(model);
  const exampleTarget = model.mappings[0]?.target ?? model.tables[0]?.code ?? 'CUST';
  const exampleId = mappingIdFor({ target: exampleTarget, pattern: model.mappings[0]?.pattern ?? 'merge' }, model);
  return (
    <div className="page wide">
      <h2>{t('Nastavení modelu')}</h2>
      <table className="grid property-grid">
        <thead>
          <tr>
            <th>{t('Vlastnost')}</th>
            <th>{t('Hodnota')}</th>
            <th>{t('Význam')}</th>
          </tr>
        </thead>
        <tbody>
          <tr className="group">
            <th colSpan={3} scope="colgroup">
              {t('Model')}
            </th>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-name">{t('Název modelu')}</label>
            </th>
            <td className="value">
              <input id="set-name" value={m.name} onChange={(e) => set({ name: e.target.value })} />
            </td>
            <td className="meaning">{t('Zobrazuje se v horní liště a v dokumentaci.')}</td>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-description">{t('Popis')}</label>
            </th>
            <td className="value">
              <textarea id="set-description" rows={2} value={m.description ?? ''} onChange={(e) => set({ description: e.target.value || undefined })} />
            </td>
            <td className="meaning">{t('Záhlaví dokumentace modelu.')}</td>
          </tr>

          <tr className="group">
            <th colSpan={3} scope="colgroup">
              {t('SQL a vrstvy')}
            </th>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-dialect">{t('Výchozí SQL dialekt')}</label>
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
            <td className="meaning">{t('Použije se pro mappingy a generované SQL; mapping si ho může přepsat.')}</td>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-scheme">{t('Členění vrstev')}</label>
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
              {tj('Vrstva je schéma v databázi: změna přesune tabulky do jiných schémat (DDL, plnění, názvy mappingů). Odkazy {reference} v Source SQL se přepíšou samy.', { reference: <code>{t('schéma.tabulka')}</code> })}
            </td>
          </tr>
          <tr>
            <th scope="row">{t('Schémata')}</th>
            <td className="value">
              <code>{(scheme?.layers ?? []).map((l) => l.code).join(' · ')}</code>
            </td>
            <td className="meaning">{t('Vyplývá ze zvoleného členění; upravuje se ve Standardech.')}</td>
          </tr>

          <tr className="group">
            <th colSpan={3} scope="colgroup">
              {t('Pojmenování')}
            </th>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-separator">{t('Oddělovač zkratek v kódu')}</label>
            </th>
            <td className="value">
              <input id="set-separator" className="short mono" value={m.naming.separator} maxLength={3} onChange={(e) => set({ naming: { ...m.naming, separator: e.target.value } })} />
            </td>
            <td className="meaning">{t('Spojuje zkratky z glosáře do kódu tabulky a sloupce.')}</td>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-max">{t('Maximální délka kódu')}</label>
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
            <td className="meaning">{t('Delší kód hlásí Kontrola jako varování.')}</td>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-template">{t('Standard pojmenování mappingů')}</label>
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
                    {t('Výchozí')}
                  </button>
                )}
              </div>
            </td>
            <td className="meaning">
              {tj('Zástupné symboly: {layer} vrstva (schéma), {table} kód tabulky, {pattern} vzor plnění (FULL, INC, MERGE, SCD2). Například {example}. Mappingy s ručně zadaným ID se nepřejmenují.', {
                layer: <code>{'{layer}'}</code>,
                table: <code>{'{table}'}</code>,
                pattern: <code>{'{pattern}'}</code>,
                example: <code>{exampleId}</code>,
              })}
            </td>
          </tr>

          <tr className="group">
            <th colSpan={3} scope="colgroup">
              {t('Ukládání')}
            </th>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-autosave">{t('Ukládat i vygenerované SQL')}</label>
            </th>
            <td className="value">
              <input id="set-autosave" type="checkbox" checked={!!m.autoSaveSql} onChange={(e) => set({ autoSaveSql: e.target.checked || undefined })} />
            </td>
            <td className="meaning">
              {tj('Při každém uložení modelu se přepíše složka {folder} (DDL po tabulkách, plnění po mappinzích), aby SQL v gitu odpovídalo modelu.', { folder: <code>generated/{m.sqlDialect}/</code> })}
            </td>
          </tr>
          <tr className="group">
            <th colSpan={3} scope="colgroup">
              Git
            </th>
          </tr>
          <tr>
            <th scope="row">
              <label htmlFor="set-pr">{t('Nabízet pull request')}</label>
            </th>
            <td className="value">
              <input id="set-pr" type="checkbox" checked={pullRequests} onChange={(e) => setPullRequests(e.target.checked)} />
            </td>
            <td className="meaning">
              {t('V horní liště vedle větve bude odkaz, který otevře stránku pro založení pull requestu z aktuální větve (GitHub, Azure DevOps). Aplikace sama nic neodesílá; commit a push děláte v gitu. Volba platí pro tento prohlížeč.')}
            </td>
          </tr>
          <tr>
            <th scope="row">{t('Formát modelu')}</th>
            <td className="value">
              {m.savedWith ? t('verze {format} · uloženo v DWH Studio {app}', { format: m.formatVersion, app: m.savedWith }) : t('verze {format}', { format: m.formatVersion })}
            </td>
            <td className="meaning">
              {tj('Uloženo v souboru {file}.', { file: <code>dwh-model.yaml</code> })}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
