import { tj } from './rich.tsx';
import { useMemo, useRef, useState } from 'react';
import { parseImport } from '../core/importer.ts';
import { findTableType } from '../core/tables.ts';
import type { Model } from '../core/types.ts';
import { importTemplate, importWorkbook, parseWorkbook, type ParsedWorkbook } from '../core/workbook.ts';
import { readXlsx, writeXlsx } from '../core/xlsx.ts';
import { Modal } from './Modal.tsx';
import { downloadFile } from './SqlOutput.tsx';
import type { ModelStore } from './useModelStore.ts';
import { t, tp } from '../core/i18n.ts';

interface Props {
  model: Model;
  store: ModelStore;
  defaultArea: string;
  onClose: () => void;
  /** Called with the uid of the first created table. */
  onCreated: (uid?: string) => void;
}

/** Creates tables from an Excel workbook, from pasted CREATE TABLE statements or from a pasted list of columns. */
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

  /** A loaded workbook replaces the pasted text. */
  const [file, setFile] = useState<{ name: string; workbook: ParsedWorkbook }>();
  const [fileError, setFileError] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const loadFile = async (picked: File | undefined) => {
    if (!picked) return;
    try {
      // A workbook of table definitions has kilobytes; a huge file is a mistake or an attempt to choke the browser.
      if (picked.size > 50 * 1024 * 1024) throw new Error(t('Soubor je větší než 50 MB.'));
      const workbook = parseWorkbook(await readXlsx(new Uint8Array(await picked.arrayBuffer())));
      setFile({ name: picked.name, workbook });
      setFileError(workbook.tables.length ? '' : t('V sešitu jsem nenašel žádnou tabulku. Zkuste šablonu, ukazuje očekávané záhlaví listů.'));
    } catch (e) {
      setFile(undefined);
      setFileError(t('Soubor {name} se nepodařilo přečíst: {p1}', { name: picked.name, p1: e instanceof Error ? e.message : String(e) }));
    }
  };

  const parsed = useMemo<ParsedWorkbook>(() => file?.workbook ?? { tables: parseImport(text, name), relations: [], notes: [] }, [file, text, name]);
  const isList = !file && parsed.tables.length === 1 && !/create\s+(or\s+replace\s+)?[\w\s]*table/i.test(text);
  // In a workbook every table may have its own type, so "keep the names" follows the type of each table unless chosen.
  const { tables: imported, notes } = useMemo(
    () => importWorkbook(parsed, { type, areas: area ? [area] : [], keepCodes: file ? keep : keepCodes }, model),
    [parsed, type, area, file, keep, keepCodes, model],
  );
  const usable = imported.filter((x) => !x.taken);
  const relationCount = usable.reduce((n, x) => n + x.table.relations.length, 0);

  return (
    <Modal title={t('Import tabulek')} onClose={onClose} wide>
      <p className="muted small">
        {t('Načtěte sešit Excelu s více tabulkami a vazbami mezi nimi, nebo vložte příkazy')} <code>CREATE TABLE</code> {t('(i více najednou) či seznam sloupců zkopírovaný třeba z Excelu: název, datový typ, případně NOT NULL a popis. Datové typy se převedou na logické, povinné sloupce doplní typ tabulky.')}
      </p>
      <div className="row import-file">
        <button className="primary" onClick={() => picker.current?.click()}>
          {t('Načíst sešit .xlsx…')}
        </button>
        <input
          ref={picker}
          type="file"
          accept=".xlsx"
          hidden
          onChange={(e) => {
            void loadFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button
          onClick={() => downloadFile('dwh-studio-import.xlsx', writeXlsx(importTemplate()), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}
          title={t('Sešit s listy Tabulky, Sloupce a Vazby a malým příkladem, který přepíšete svými tabulkami')}
        >
          {t('Stáhnout šablonu')}
        </button>
        {file && (
          <>
            <span className="import-file-name">
              {tj('{file}: {tables} tabulek, {relations} vazeb', { file: <b>{file.name}</b>, tables: parsed.tables.length, relations: parsed.relations.length })}
            </span>
            <button onClick={() => setFile(undefined)}>{t('Zrušit soubor')}</button>
          </>
        )}
      </div>
      {fileError && <p className="warn-text small">{fileError}</p>}
      {!file && (
        <textarea
          className="csv import-text"
          rows={9}
          autoFocus
          spellCheck={false}
          placeholder={t('CREATE TABLE CRM.CUSTOMER (\n  ID NUMBER(10) NOT NULL,\n  NAME VARCHAR2(100)\n);\n\nnebo\n\nID	NUMBER(10)	NOT NULL\nNAME	VARCHAR2(100)')}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      )}
      <div className="row import-options">
        <label className="inline">
          {file ? t('Výchozí typ tabulek') : t('Typ tabulek')}
          <select value={type} onChange={(e) => setType(e.target.value)}>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.layer})
              </option>
            ))}
          </select>
        </label>
        <label className="inline">
          {t('Oblast')}
          <select value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">{t('žádná')}</option>
            {model.areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="inline check" title={t('Zapnuto: kódy tabulky a sloupců zůstanou jako ve zdroji (vhodné pro staging). Vypnuto: kódy se vygenerují z názvů podle glosáře.')}>
          <input type="checkbox" checked={keepCodes} onChange={(e) => setKeep(e.target.checked)} /> {t('ponechat názvy ze zdroje jako kódy')}
        </label>
        {isList && (
          <label className="inline">
            {t('Název tabulky')}
            <input placeholder={t('např. Customer Address')} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
      </div>

      {!file && text.trim() && imported.length === 0 && <p className="warn-text small">{t('V textu jsem nenašel žádnou tabulku ani sloupce.')}</p>}
      {imported.length > 0 && (
        <div className="change-list">
          <table className="grid compact">
            <thead>
              <tr>
                <th>{t('Kód')}</th>
                <th>{t('Název')}</th>
                <th>{t('Sloupce ze zdroje')}</th>
                {file && <th>{t('Vazby')}</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {imported.map((x, i) => {
                const own = x.table.columns.filter((c) => c.origin !== 'standard');
                return (
                  <tr key={i} className={x.taken ? 'orphan' : ''}>
                    <td>
                      <code>{x.table.code}</code>
                    </td>
                    <td>{x.table.name}</td>
                    <td className="small">
                      {own.length}: {own.slice(0, 6).map((c) => `${c.code} ${c.type}`).join(', ')}
                      {own.length > 6 ? '…' : ''}
                    </td>
                    {file && <td className="small">{x.table.relations.map((r) => `${r.columns.map((c) => c.from).join(', ')} → ${r.to}`).join('; ')}</td>}
                    <td className="small">
                      {x.taken && <span className="warn-text">{t('kód už existuje, přeskočí se')}</span>}
                      {x.unknownTypes.length > 0 && <span className="warn-text"> {t('neznámé typy:')} {x.unknownTypes.join(', ')}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {notes.length > 0 && (
        <ul className="warn-text small import-notes">
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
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
          {t('Vytvořit {n} {tables}', { n: usable.length, tables: tp(usable.length, 'tabulku', 'tabulky', 'tabulek') })}
          {relationCount > 0 && t(' a {n} {relations}', { n: relationCount, relations: tp(relationCount, 'vazbu', 'vazby', 'vazeb') })}
        </button>
        <button onClick={onClose}>{t('Zrušit')}</button>
        {isList && !name.trim() && imported.length > 0 && <span className="muted small">{t('Doplňte název tabulky.')}</span>}
      </div>
    </Modal>
  );
}
