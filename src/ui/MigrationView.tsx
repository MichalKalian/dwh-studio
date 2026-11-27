import { useMemo, useState } from 'react';
import { modelChanges } from '../core/compare.ts';
import { migrationSql, suggestRenames } from '../core/migration.ts';
import { renameLabel } from '../core/sqlrewrite.ts';
import { SQL_DIALECTS, type Model, type SqlDialect } from '../core/types.ts';
import { loadModel } from '../core/yamlio.ts';
import { FolderStorage, isFolderAccessSupported } from '../storage/folderStorage.ts';
import { SqlOutput } from './SqlOutput.tsx';
import { ViewBar } from './ViewBar.tsx';
import { t } from '../core/i18n.ts';

interface Props {
  model: Model;
  /** The model as it was loaded or last saved. */
  saved: Model;
}

/** Change script: CREATE and ALTER statements that take a database from another version of the model to this one. */
export function MigrationView({ model, saved }: Props) {
  const [dialect, setDialect] = useState<SqlDialect>(model.manifest.sqlDialect);
  const [other, setOther] = useState<{ label: string; model: Model }>();
  const [drops, setDrops] = useState(false);
  /** Suggested renames the user turned down (by label). */
  const [declined, setDeclined] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string>();
  const baseline = other?.model ?? saved;

  const suggested = useMemo(() => suggestRenames(baseline, model), [baseline, model]);
  const renames = suggested.filter((r) => !declined.has(renameLabel(r)));
  const migration = useMemo(() => migrationSql(baseline, model, dialect, { renames, drops }), [baseline, model, dialect, renames.map(renameLabel).join('|'), drops]);

  const changes = useMemo(() => modelChanges(baseline, model, renames), [baseline, model, renames.map(renameLabel).join('|')]);
  const groups = [...new Set(changes.map((c) => c.group))];

  const pickOther = () => {
    setError(undefined);
    void (async () => {
      try {
        const handle = await window.showDirectoryPicker!({ mode: 'read', id: 'dwh-studio-baseline' });
        const loaded = await loadModel(new FolderStorage(handle));
        setOther({ label: handle.name, model: loaded.model });
        setDeclined(new Set());
      } catch (e) {
        if (!(e instanceof DOMException && e.name === 'AbortError')) setError(e instanceof Error ? e.message : String(e));
      }
    })();
  };

  return (
    <div className="page wide">
      <h2>{t('Porovnání verzí a změnový skript')}</h2>
      <p className="muted">
        {t('Co se v modelu změnilo proti jiné verzi a co je potřeba spustit v databázi postavené podle jiné verze modelu, aby odpovídala té současné: CREATE pro nové tabulky a ALTER pro změněné. Porovnává se struktura tabulek; plnění ani data skript neřeší.')}
      </p>
      <ViewBar>
        <label className="inline">
          {t('Porovnat s')}
          <select value={other ? 'other' : 'saved'} onChange={(e) => e.target.value === 'saved' && setOther(undefined)}>
            <option value="saved">{t('posledním uloženým stavem')}</option>
            {other && <option value="other">{t('složkou „')}{other.label}“</option>}
          </select>
        </label>
        <button
          disabled={!isFolderAccessSupported()}
          onClick={pickOther}
          title={t('Například druhý klon repozitáře nebo git worktree s větví main, podle které je postavená databáze')}
        >
          {t('Jiná složka s modelem…')}
        </button>
        <label className="inline">
          {t('Dialekt')}
          <select value={dialect} onChange={(e) => setDialect(e.target.value as SqlDialect)}>
            {SQL_DIALECTS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label className="inline check" title={t('Vypnuto: DROP TABLE a DROP COLUMN se zapíšou jen jako komentář, aby skript nesmazal data omylem.')}>
          <input type="checkbox" checked={drops} onChange={(e) => setDrops(e.target.checked)} /> {t('včetně mazání (DROP)')}
        </label>
      </ViewBar>
      {error && <p className="warn-text">{error}</p>}

      {suggested.length > 0 && (
        <div className="panel">
          <div className="label">{t('Přejmenování (odškrtnuté se vygeneruje jako smazání a nové vytvoření, tedy se ztrátou dat)')}</div>
          <div className="chips">
            {suggested.map((r) => {
              const label = renameLabel(r);
              return (
                <label key={label} className="inline check">
                  <input
                    type="checkbox"
                    checked={!declined.has(label)}
                    onChange={(e) => {
                      const next = new Set(declined);
                      if (e.target.checked) next.delete(label);
                      else next.add(label);
                      setDeclined(next);
                    }}
                  />
                  <code>{label}</code>
                </label>
              );
            })}
          </div>
        </div>
      )}

      <h3>{t('Co se změnilo (')}{changes.length})</h3>
      {changes.length === 0 ? (
        <p className="muted">{t('Model je stejný jako')} {other ? t('ve složce „{label}“', { label: other.label }) : t('poslední uložený stav')}.</p>
      ) : (
        groups.map((g) => (
          <div key={g}>
            <div className="label">{t(g)}</div>
            <ul className="check-issues">
              {changes
                .filter((c) => c.group === g)
                .map((c, i) => (
                  <li key={i}>
                    <code>{c.object}</code> {c.text}
                  </li>
                ))}
            </ul>
          </div>
        ))
      )}

      <h3>{t('Změnový skript (')}{migration.summary.length} {t('změn struktury)')}</h3>
      {migration.summary.length === 0 ? (
        <p className="muted">{t('Struktura tabulek je stejná jako')} {other ? t('ve složce „{label}“', { label: other.label }) : t('v posledním uloženém stavu')}.</p>
      ) : (
        <>
          <SqlOutput sql={migration.sql} problems={migration.problems} dialect={dialect} fileName={`zmeny-${dialect}.sql`} />
        </>
      )}
    </div>
  );
}
