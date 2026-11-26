import { useMemo, useState } from 'react';
import { importTable, parseImport } from '../core/importer.ts';
import { createContext, findTableType } from '../core/tables.ts';
import type { Model } from '../core/types.ts';
import { Modal } from './Modal.tsx';
import type { ModelStore } from './useModelStore.ts';

interface Props {
  model: Model;
  store: ModelStore;
  defaultArea: string;
  onClose: () => void;
  /** Called with the uid of the first created table. */
  onCreated: (uid?: string) => void;
}

/** Creates tables from pasted CREATE TABLE statements or from a pasted list of columns. */
export function ImportDialog({ model, store, defaultArea, onClose, onCreated }: Props) {
  const types = model.standards.tableTypes;
  const [text, setText] = useState('');
  const [type, setType] = useState(types.find((t) => t.id === 'stage')?.id ?? types[0]?.id ?? '');
  const [name, setName] = useState('');
  const [area, setArea] = useState(defaultArea);
  const isStage = !!findTableType(model.standards, type)?.mandatoryColumns.some((c) => c.role === 'load_ts');
  /** undefined = follow the type: staging keeps the source names, other types use the glossary. */
  const [keep, setKeep] = useState<boolean>();
  const keepCodes = keep ?? isStage;

  const parsed = useMemo(() => parseImport(text, name), [text, name]);
  const isList = parsed.length === 1 && !/create\s+(or\s+replace\s+)?[\w\s]*table/i.test(text);
  const imported = useMemo(() => {
    const ctx = createContext(model);
    return parsed.map((p) => importTable(p, { type, areas: area ? [area] : [], keepCodes }, ctx));
  }, [parsed, type, area, keepCodes, model]);
  const taken = (code: string, index: number) => model.tables.some((t) => t.code === code) || imported.findIndex((x) => x.table.code === code) !== index;
  const usable = imported.filter((x, i) => !taken(x.table.code, i));

  return (
    <Modal title="Import tabulek" onClose={onClose} wide>
      <p className="muted small">
        Vložte příkazy <code>CREATE TABLE</code> (i více najednou), nebo seznam sloupců zkopírovaný třeba z Excelu: název, datový typ, případně
        NOT NULL a popis. Datové typy se převedou na logické, povinné sloupce doplní typ tabulky.
      </p>
      <textarea
        className="csv import-text"
        rows={9}
        autoFocus
        spellCheck={false}
        placeholder={'CREATE TABLE CRM.CUSTOMER (\n  ID NUMBER(10) NOT NULL,\n  NAME VARCHAR2(100)\n);\n\nnebo\n\nID\tNUMBER(10)\tNOT NULL\nNAME\tVARCHAR2(100)'}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="row import-options">
        <label className="inline">
          Typ tabulek
          <select value={type} onChange={(e) => setType(e.target.value)}>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.layer})
              </option>
            ))}
          </select>
        </label>
        <label className="inline">
          Oblast
          <select value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">žádná</option>
            {model.areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="inline check" title="Zapnuto: kódy tabulky a sloupců zůstanou jako ve zdroji (vhodné pro staging). Vypnuto: kódy se vygenerují z názvů podle glosáře.">
          <input type="checkbox" checked={keepCodes} onChange={(e) => setKeep(e.target.checked)} /> ponechat názvy ze zdroje jako kódy
        </label>
        {isList && (
          <label className="inline">
            Název tabulky
            <input placeholder="např. Customer Address" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
      </div>

      {text.trim() && imported.length === 0 && <p className="warn-text small">V textu jsem nenašel žádnou tabulku ani sloupce.</p>}
      {imported.length > 0 && (
        <div className="change-list">
          <table className="grid compact">
            <thead>
              <tr>
                <th>Kód</th>
                <th>Název</th>
                <th>Sloupce ze zdroje</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {imported.map((x, i) => {
                const own = x.table.columns.filter((c) => c.origin !== 'standard');
                return (
                  <tr key={i} className={taken(x.table.code, i) ? 'orphan' : ''}>
                    <td>
                      <code>{x.table.code}</code>
                    </td>
                    <td>{x.table.name}</td>
                    <td className="small">
                      {own.length}: {own.slice(0, 6).map((c) => `${c.code} ${c.type}`).join(', ')}
                      {own.length > 6 ? '…' : ''}
                    </td>
                    <td className="small">
                      {taken(x.table.code, i) && <span className="warn-text">kód už existuje, přeskočí se</span>}
                      {x.unknownTypes.length > 0 && <span className="warn-text"> neznámé typy: {x.unknownTypes.join(', ')}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="row modal-actions">
        <button
          className="primary"
          disabled={usable.length === 0 || (isList && !name.trim())}
          onClick={() => {
            store.actions.addTables(usable.map((x) => x.table));
            onCreated(usable[0].table.uid);
            onClose();
          }}
        >
          Vytvořit {usable.length} {usable.length === 1 ? 'tabulku' : usable.length < 5 && usable.length > 0 ? 'tabulky' : 'tabulek'}
        </button>
        <button onClick={onClose}>Zrušit</button>
        {isList && !name.trim() && imported.length > 0 && <span className="muted small">Doplňte název tabulky.</span>}
      </div>
    </Modal>
  );
}
