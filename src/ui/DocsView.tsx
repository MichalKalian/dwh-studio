import { useEffect, useMemo, useRef, useState } from 'react';
import { ask } from './ask.tsx';
import type { ColumnDisplay } from '../core/diagram.ts';
import { columnsCsv, modelDocHtml, scopeLabel, scopeModel, tablesCsv, type DocScope } from '../core/docs.ts';
import { modelLayers, tableLayer } from '../core/layers.ts';
import type { Model } from '../core/types.ts';
import { downloadFile } from './SqlOutput.tsx';
import { ViewBar } from './ViewBar.tsx';
import { t } from '../core/i18n.ts';

const fileName = (text: string) => text.replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_|_$/g, '');

/** Documentation of the model for people outside the tool: an HTML data dictionary with the diagram and CSV lists. */
export function DocsView({ model }: { model: Model }) {
  const [sql, setSql] = useState(true);
  const [glossary, setGlossary] = useState(false);
  const [draft, setDraft] = useState(false);
  const [diagramColumns, setDiagramColumns] = useState<ColumnDisplay>('keys');
  /** `all`, `layer:<code>` or `area:<id>`. */
  const [scopeKey, setScopeKey] = useState('all');
  const layers = useMemo(() => modelLayers(model).filter((l) => model.tables.some((t) => tableLayer(t, model).code === l.code)), [model]);
  const scope = useMemo<DocScope>(() => {
    const [kind, id] = [scopeKey.slice(0, scopeKey.indexOf(':')), scopeKey.slice(scopeKey.indexOf(':') + 1)];
    // A layer or an area that no longer exists (renamed, another layer scheme) falls back to the whole model.
    if (kind === 'layer' && layers.some((l) => l.code === id)) return { kind: 'layer', code: id };
    if (kind === 'area' && model.areas.some((a) => a.id === id)) return { kind: 'area', id };
    return { kind: 'all' };
  }, [scopeKey, layers, model.areas]);
  const date = new Date().toLocaleDateString('cs-CZ');
  const html = useMemo(() => modelDocHtml(model, { sql, glossary, draft, scope, diagramColumns, date }), [model, sql, glossary, draft, scope, diagramColumns, date]);
  const scoped = useMemo(() => scopeModel(model, scope), [model, scope]);
  const base = [fileName(model.manifest.name) || 'model', fileName(scopeLabel(model, scope))].filter(Boolean).join('-');

  /** Address of the document last opened in a new window; released when replaced or when the view closes. */
  const opened = useRef<string>(undefined);
  useEffect(() => () => void (opened.current && URL.revokeObjectURL(opened.current)), []);
  const openInWindow = () => {
    if (opened.current) URL.revokeObjectURL(opened.current);
    // A blob address works from a file:// page and needs no server; the window keeps the document as it was when opened.
    opened.current = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    if (!window.open(opened.current, '_blank')) void ask.alert(t('Prohlížeč nové okno zablokoval. Povolte pro tuto stránku vyskakovací okna, nebo dokumentaci stáhněte.'));
  };

  return (
    <div className="page wide docs">
      <h2>{t('Dokumentace modelu')}</h2>
      <p className="muted">
        {t('Datový slovník pro lidi, kteří s nástrojem nepracují: diagram, tabulky po vrstvách se sloupci, popisy, vazbami a plněním. HTML je jeden soubor, který lze poslat, vytisknout nebo uložit jako PDF. Jako návrh je označený k připomínkám a obsahuje stavy a poznámky.')}
      </p>
      <ViewBar className="docs">
        <label className="inline">
          {t('Rozsah')}{' '}
          <select value={scope.kind === 'all' ? 'all' : scopeKey} onChange={(e) => setScopeKey(e.target.value)} title={t('Celý model, jedna vrstva nebo jedna oblast')}>
            <option value="all">{t('Celý model')}</option>
            <optgroup label={t('Vrstva')}>
              {layers.map((l) => (
                <option key={l.code} value={`layer:${l.code}`}>
                  {l.code}
                  {l.name !== l.code ? ` – ${l.name}` : ''}
                </option>
              ))}
            </optgroup>
            {model.areas.length > 0 && (
              <optgroup label={t('Oblast')}>
                {model.areas.map((a) => (
                  <option key={a.id} value={`area:${a.id}`}>
                    {a.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <label className="inline">
          {t('Diagram')}{' '}
          <select value={diagramColumns} onChange={(e) => setDiagramColumns(e.target.value as ColumnDisplay)} title={t('Které sloupce ukazují tabulky v diagramu')}>
            <option value="keys">{t('jen klíče')}</option>
            <option value="all">{t('všechny sloupce')}</option>
            <option value="none">{t('jen názvy tabulek')}</option>
          </select>
        </label>
        <label className="inline check" title={t('Označí dokument jako návrh k připomínkám a doplní stavy rozpracovanosti a poznámky pro tým')}>
          <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} /> {t('jako návrh')}
        </label>
        <label className="inline check">
          <input type="checkbox" checked={sql} onChange={(e) => setSql(e.target.checked)} /> {t('včetně Source SQL')}
        </label>
        <label className="inline check">
          <input type="checkbox" checked={glossary} onChange={(e) => setGlossary(e.target.checked)} /> {t('včetně glosáře')}
        </label>
        <span className="hint">
          {scoped.tables.length} {t('tabulek ·')} {scoped.mappings.length} {t('mappingů')}
        </span>
      </ViewBar>
      <ViewBar align="right">
        <button className="primary" onClick={() => downloadFile(`${base}-${draft ? 'navrh' : 'dokumentace'}.html`, html, 'text/html')}>
          {t('Stáhnout HTML')}
        </button>
        <button onClick={openInWindow} title={t('Otevře dokumentaci na nové kartě prohlížeče, odkud ji lze číst, vytisknout nebo uložit jako PDF')}>
          {t('Otevřít v novém okně')}
        </button>
        <button onClick={() => downloadFile(`${base}-sloupce.csv`, columnsCsv(scoped), 'text/csv')} title={t('Jeden řádek na každý sloupec každé tabulky ve zvoleném rozsahu')}>
          {t('Sloupce (CSV)')}
        </button>
        <button onClick={() => downloadFile(`${base}-tabulky.csv`, tablesCsv(scoped), 'text/csv')} title={t('Jeden řádek na tabulku ve zvoleném rozsahu, s mappingy a zdroji')}>
          {t('Tabulky (CSV)')}
        </button>
      </ViewBar>
      {/* Scripts are allowed for the links inside the document; without allow-same-origin the frame still cannot reach the application. */}
      <iframe className="doc-preview" title={t('Náhled dokumentace')} srcDoc={html} sandbox="allow-scripts" />
    </div>
  );
}
