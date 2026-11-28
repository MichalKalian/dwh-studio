import { useMemo, useState } from 'react';
import { mergeGlossary, parseGlossary, planGlossaryImport, type ImportStatus } from '../core/glossaryio.ts';
import type { Model } from '../core/types.ts';
import { Modal } from './Modal.tsx';
import type { ModelStore } from './useModelStore.ts';
import { t, tx } from '../core/i18n.ts';

const STATUS: Record<ImportStatus, string> = { new: tx('nový'), same: tx('beze změny'), changed: tx('jiná zkratka'), conflict: tx('zkratka je obsazená'), duplicate: tx('v importu vícekrát') };

/** Import of glossary terms from a CSV file or from cells pasted from a spreadsheet. */
export function GlossaryImport({ model, store, onClose }: { model: Model; store: ModelStore; onClose: () => void }) {
  const [text, setText] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [regenerate, setRegenerate] = useState(false);
  const terms = model.glossary.terms;
  const imported = useMemo(() => parseGlossary(text), [text]);
  const plan = useMemo(() => planGlossaryImport(terms, imported), [terms, imported]);
  const merged = useMemo(() => mergeGlossary(terms, imported, overwrite), [terms, imported, overwrite]);
  const count = (s: ImportStatus) => plan.filter((r) => r.status === s).length;

  return (
    <Modal title={t('Import glosáře')} onClose={onClose} wide>
      <p className="muted small">
        {t('Vložte buňky zkopírované z Excelu nebo obsah CSV: anglický pojem, zkratka, případně doména a popis. První řádek může být záhlaví (pojem, zkratka, doména, popis v libovolném pořadí).')}
      </p>
      <div className="row import-options">
        <input
          type="file"
          accept=".csv,.tsv,.txt"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void file.text().then(setText);
          }}
        />
        <span className="muted small">{t('Soubor .xlsx přímo načíst nejde; v Excelu ho uložte jako CSV, nebo buňky zkopírujte.')}</span>
      </div>
      <textarea className="csv import-text" rows={7} autoFocus spellCheck={false} placeholder={t('Wallet	WLLT	banking	Digitální peněženka\nLoyalty	LYL')} value={text} onChange={(e) => setText(e.target.value)} />
      {text.trim() && imported.length === 0 && <p className="warn-text small">{t('V textu jsem nenašel žádný pojem se zkratkou.')}</p>}
      {plan.length > 0 && (
        <>
          <p className="small">
            {t('{added} nových · {changed} s jinou zkratkou · {same} beze změny', { added: count('new'), changed: count('changed'), same: count('same') })}
            {count('conflict') + count('duplicate') > 0 && <span className="warn-text">{t(' · {n} se přeskočí', { n: count('conflict') + count('duplicate') })}</span>}
          </p>
          <div className="change-list">
            <table className="grid compact">
              <thead>
                <tr>
                  <th>{t('Pojem')}</th>
                  <th>{t('Zkratka')}</th>
                  <th>{t('Doména')}</th>
                  <th>{t('Stav')}</th>
                </tr>
              </thead>
              <tbody>
                {plan
                  .filter((r) => r.status !== 'same')
                  .slice(0, 300)
                  .map((r, i) => (
                    <tr key={i} className={r.status === 'conflict' || r.status === 'duplicate' ? 'orphan' : ''}>
                      <td>{r.term.en}</td>
                      <td>
                        <code>{r.term.abbr}</code>
                      </td>
                      <td className="small">{r.term.domain}</td>
                      <td className="small">
                        {t(STATUS[r.status])}
                        {r.status === 'changed' && t(' (v glosáři {detail})', { detail: r.detail ?? '' })}
                        {r.status === 'conflict' && t(' (používá ji „{detail}“)', { detail: r.detail ?? '' })}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="row import-options">
        <label className="inline check" title={t('Pojmům, které už v glosáři jsou, se zkratka přepíše tou z importu.')}>
          <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> {t('přepsat zkratky existujících pojmů')}
        </label>
        <label className="inline check" title={t('Po importu přegeneruje kódy tabulek a sloupců, které nejsou zadané ručně.')}>
          <input type="checkbox" checked={regenerate} onChange={(e) => setRegenerate(e.target.checked)} /> {t('přegenerovat kódy v modelu')}
        </label>
      </div>
      <div className="row modal-actions">
        <button
          className="primary"
          disabled={merged.added + merged.updated === 0}
          onClick={() => {
            store.actions.setGlossary(merged.terms);
            if (regenerate) store.actions.regenerateAllCodes();
            onClose();
          }}
        >
          {merged.updated ? t('Importovat ({added} nových, {updated} změněných)', { added: merged.added, updated: merged.updated }) : t('Importovat ({added} nových)', { added: merged.added })}
        </button>
        <button onClick={onClose}>{t('Zrušit')}</button>
      </div>
    </Modal>
  );
}
