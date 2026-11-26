import { useMemo, useState } from 'react';
import { columnsCsv, modelDocHtml, tablesCsv } from '../core/docs.ts';
import type { Model } from '../core/types.ts';
import { downloadFile } from './SqlOutput.tsx';

/** Documentation of the model for people outside the tool: an HTML data dictionary and CSV lists. */
export function DocsView({ model }: { model: Model }) {
  const [sql, setSql] = useState(true);
  const [glossary, setGlossary] = useState(false);
  const html = useMemo(() => modelDocHtml(model, { sql, glossary }), [model, sql, glossary]);
  const base = model.manifest.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_|_$/g, '') || 'model';

  return (
    <div className="page wide docs">
      <h2>Dokumentace modelu</h2>
      <p className="muted">
        Datový slovník pro lidi, kteří s nástrojem nepracují: tabulky po vrstvách se sloupci, popisy, vazbami a plněním. HTML je jeden soubor,
        který lze poslat, vytisknout nebo uložit jako PDF. Seznamy v CSV se otevřou v Excelu.
      </p>
      <div className="panel row">
        <button className="primary" onClick={() => downloadFile(`${base}-dokumentace.html`, html, 'text/html')}>
          Stáhnout HTML
        </button>
        <button onClick={() => downloadFile(`${base}-sloupce.csv`, columnsCsv(model), 'text/csv')} title="Jeden řádek na každý sloupec každé tabulky">
          Sloupce (CSV)
        </button>
        <button onClick={() => downloadFile(`${base}-tabulky.csv`, tablesCsv(model), 'text/csv')} title="Jeden řádek na tabulku, s mappingy a zdroji">
          Tabulky (CSV)
        </button>
        <label className="inline check">
          <input type="checkbox" checked={sql} onChange={(e) => setSql(e.target.checked)} /> včetně Source SQL
        </label>
        <label className="inline check">
          <input type="checkbox" checked={glossary} onChange={(e) => setGlossary(e.target.checked)} /> včetně glosáře
        </label>
      </div>
      <iframe className="doc-preview" title="Náhled dokumentace" srcDoc={html} sandbox="" />
    </div>
  );
}
