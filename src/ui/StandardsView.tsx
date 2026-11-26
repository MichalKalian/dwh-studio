import { COLUMN_ROLES, SQL_DIALECTS, type Model, type SqlDialect } from '../core/types.ts';
import { TABLE_TYPES_FILE } from '../core/yamlio.ts';
import type { ModelStore } from './useModelStore.ts';

export function StandardsView({ model }: { model: Model }) {
  return (
    <div className="page">
      <h2>Standardy typů tabulek</h2>
      <p className="muted">
        Typy tabulek a jejich povinné sloupce jsou uložené v <code>{TABLE_TYPES_FILE}</code> v repozitáři modelu. Upravíte je přímo v
        YAML a model znovu načtete. Zástupné symboly jako <code>{'{base_code}'}</code> se nahradí kódem tabulky. Role říká generátoru SQL, co do sloupce patří
        (časové razítko, ID dávky, platnost, hash…).
      </p>
      {model.standards.tableTypes.map((t) => (
        <div key={t.id} className="panel">
          <div className="row spread">
            <strong>
              {t.name} <span className="muted">({t.id})</span>
            </strong>
            <span className="small">
              vrstva <b>{t.layer}</b> · schéma <code>{t.schema}</code>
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
              {t.historizedType && <> · lze historizovat → {t.historizedType}</>}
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
                <th>Popis</th>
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
                  <td className="small">{c.role ? (COLUMN_ROLES.find((r) => r.id === c.role)?.label ?? c.role) : ''}</td>
                  <td className="small muted">{c.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

export function SettingsView({ model, store }: { model: Model; store: ModelStore }) {
  const m = model.manifest;
  const set = (patch: Partial<typeof m>) => store.actions.setManifest({ ...m, ...patch });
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
        <label className="span2">
          Popis
          <textarea rows={2} value={m.description ?? ''} onChange={(e) => set({ description: e.target.value || undefined })} />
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
      </div>
      <p className="muted small">
        Formát modelu: verze {m.formatVersion}
        {m.savedWith && <> · naposledy uloženo DWH Studio {m.savedWith}</>}
      </p>
    </div>
  );
}
