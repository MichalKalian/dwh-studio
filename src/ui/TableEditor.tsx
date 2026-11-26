import { useMemo, useState } from 'react';
import {
  baseCodeOf,
  createContext as createModelContext,
  findTableType,
  newUserColumn,
  updateTableHeader,
} from '../core/tables.ts';
import { mainArea } from '../core/diagram.ts';
import { createMapping } from '../core/mappings.ts';
import { qualifiedName, tableDdl } from '../core/sqlgen.ts';
import type { Cardinality, Column, Model, Relation, Table } from '../core/types.ts';
import type { Issue } from '../core/validate.ts';
import { useFlag } from './prefs.ts';
import { SqlOutput } from './SqlOutput.tsx';
import { UnknownWords } from './UnknownWords.tsx';
import type { ModelStore } from './useModelStore.ts';

export const LOGICAL_TYPES = ['string(50)', 'string(100)', 'string(200)', 'text', 'integer', 'bigint', 'decimal(18,2)', 'decimal(38,10)', 'date', 'timestamp', 'boolean'];

interface Props {
  table: Table;
  model: Model;
  store: ModelStore;
  issues: Issue[];
  onSelect: (code?: string) => void;
  onOpenMapping: (uid?: string) => void;
}

const ORIGIN_LABEL: Record<string, string> = { standard: 'standard', historized: 'z domény', user: '' };

export function TableEditor({ table, model, store, issues, onSelect, onOpenMapping }: Props) {
  const ctx = useMemo(() => createModelContext(model), [model]);
  const type = findTableType(model.standards, table.type);
  const source = table.historizes ? model.tables.find((t) => t.code === table.historizes) : undefined;
  const [newColumn, setNewColumn] = useState('');
  const [showDdl, setShowDdl] = useState(false);
  const main = mainArea(table, model);
  const [hideStandard, setHideStandard] = useFlag('hideStandardColumns');
  const ddl = useMemo(() => (showDdl ? tableDdl(table, model, model.manifest.sqlDialect) : undefined), [showDdl, table, model]);

  const commit = (next: Table) => store.actions.updateTable(next);
  const header = (changes: { name?: string; type?: string; code?: string }) => commit(updateTableHeader(table, changes, ctx, source));

  const setColumns = (columns: Column[]) => commit({ ...table, columns });
  const updateColumn = (index: number, patch: Partial<Column>) => {
    const cols = table.columns.map((c, i) => {
      if (i !== index) return c;
      const next = { ...c, ...patch };
      if (patch.name !== undefined && !c.codeLocked) next.code = ctx.glossary.generate(patch.name, ctx.naming).code;
      if (patch.code !== undefined) next.codeLocked = true;
      return next;
    });
    setColumns(cols);
  };
  const moveColumn = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= table.columns.length) return;
    const cols = [...table.columns];
    [cols[index], cols[target]] = [cols[target], cols[index]];
    setColumns(cols);
  };
  const addColumn = () => {
    if (!newColumn.trim()) return;
    const col = newUserColumn(newColumn.trim(), ctx);
    // Insert before the trailing standard (audit) columns.
    let at = table.columns.length;
    while (at > 0 && table.columns[at - 1].origin === 'standard' && !table.columns[at - 1].pk) at--;
    setColumns([...table.columns.slice(0, at), col, ...table.columns.slice(at)]);
    setNewColumn('');
  };

  const histType = type?.historizedType ? findTableType(model.standards, type.historizedType) : undefined;
  const histCode = histType ? `${histType.codePrefix ?? ''}${baseCodeOf(table, type)}${histType.codeSuffix ?? ''}` : '';
  const histConflict = !table.historizedTable && model.tables.some((t) => t.code === histCode);
  const unknownWords = table.codeLocked ? [] : ctx.glossary.generate(table.name, ctx.naming).unknownWords;

  return (
    <div className="editor">
      <div className="editor-head">
        <div>
          <h2>{table.name || '(bez názvu)'}</h2>
          <div className="muted">
            <code title="Schéma (vrstva) a kód tabulky v databázi">{qualifiedName(table, model)}</code>{' '}
            · {type?.name ?? table.type}
          </div>
        </div>
        <button
          className="danger"
          onClick={() => {
            if (confirm(`Smazat tabulku ${table.code}?`)) {
              store.actions.deleteTable(table.uid!);
              onSelect(undefined);
            }
          }}
        >
          Smazat
        </button>
      </div>

      <div className="grid-form">
        <div className="field">
          <label>
            Název (anglicky)
            <input value={table.name} onChange={(e) => header({ name: e.target.value })} />
          </label>
          <UnknownWords words={unknownWords} model={model} store={store} />
        </div>
        <label>
          Kód
          <div className="row tight">
            <input value={table.code} onChange={(e) => header({ code: e.target.value.toUpperCase() })} />
            {table.codeLocked && (
              <button title="Kód zase generovat z glosáře" onClick={() => commit(updateTableHeader({ ...table, codeLocked: false }, {}, ctx, source))}>
                Z glosáře
              </button>
            )}
          </div>
          <span className="muted small">{table.codeLocked ? 'Kód je zadaný ručně.' : 'Generováno z glosáře.'}</span>
        </label>
        <label>
          Typ tabulky
          <select value={table.type} onChange={(e) => header({ type: e.target.value })}>
            {model.standards.tableTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.layer})
              </option>
            ))}
          </select>
        </label>
        <div className="pair">
          <label>
            Popis anglicky (EN)
            <textarea rows={2} lang="en" value={table.descriptionEn ?? ''} onChange={(e) => commit({ ...table, descriptionEn: e.target.value || undefined })} />
          </label>
          <label>
            Popis česky (CZ)
            <textarea rows={2} lang="cs" value={table.descriptionCz ?? ''} onChange={(e) => commit({ ...table, descriptionCz: e.target.value || undefined })} />
          </label>
        </div>
        <div className="pair one">
          <div className="label">Oblasti</div>
          <div className="chips">
            {model.areas.map((a) => {
              const on = table.areas.includes(a.id);
              return (
                <button
                  key={a.id}
                  className={`chip ${on ? 'on' : ''}`}
                  style={on ? { background: a.color, borderColor: a.color } : undefined}
                  onClick={() => commit({ ...table, areas: on ? table.areas.filter((x) => x !== a.id) : [...table.areas, a.id] })}
                  title={a.id === main?.id && table.areas.length > 1 ? 'Hlavní oblast tabulky' : a.description}
                >
                  {a.id === main?.id && table.areas.length > 1 ? '★ ' : ''}
                  {a.name}
                </button>
              );
            })}
            {model.areas.length === 0 && <span className="muted small">Zatím nejsou žádné oblasti.</span>}
            {main && table.areas.filter((id) => model.areas.some((a) => a.id === id)).length > 1 && (
              <label className="inline" title="V diagramu podle oblastí je tabulka zakreslená ve své hlavní oblasti; ostatní oblasti jsou u ní vyznačené tečkou.">
                hlavní
                <select value={main.id} onChange={(e) => commit({ ...table, areas: [e.target.value, ...table.areas.filter((x) => x !== e.target.value)] })}>
                  {model.areas
                    .filter((a) => table.areas.includes(a.id))
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </div>
        </div>
      </div>

      {histType && (
        <div className="panel">
          {table.historizedTable ? (
            <>
              Historizovaná tabulka:{' '}
              <button className="link" onClick={() => onSelect(table.historizedTable)}>
                {table.historizedTable}
              </button>{' '}
              <span className="muted small">– sloupce se při změně této tabulky synchronizují automaticky.</span>
            </>
          ) : (
            <>
              <button disabled={histConflict} onClick={() => store.actions.createHistorized(table.uid!)}>
                Vytvořit historizovanou tabulku {histCode}
              </button>{' '}
              {histConflict ? (
                <span className="warn-text small">Tabulka {histCode} už existuje.</span>
              ) : (
                <span className="muted small">({histType.name}: platnost od–do, příznak aktuální verze)</span>
              )}
            </>
          )}
        </div>
      )}
      {table.historizes && (
        <div className="panel">
          Historizuje tabulku{' '}
          <button className="link" onClick={() => onSelect(table.historizes)}>
            {table.historizes}
          </button>
          . <span className="muted small">Sloupce „z domény“ se přebírají automaticky, upravujte je ve zdrojové tabulce.</span>
        </div>
      )}

      <div className="row spread">
        <h3>Sloupce</h3>
        <label className="inline check small" title="Skryje sloupce, které tabulce dává její typ (klíč, auditní sloupce). Platí i pro diagram a mappingy.">
          <input type="checkbox" checked={hideStandard} onChange={(e) => setHideStandard(e.target.checked)} /> Skrýt standardní sloupce
          {hideStandard && <span className="muted"> ({table.columns.filter((c) => c.origin === 'standard').length} skryto)</span>}
        </label>
      </div>
      <table className="grid">
        <thead>
          <tr>
            <th>Název</th>
            <th>Kód</th>
            <th>Datový typ</th>
            <th title="Primární klíč">PK</th>
            <th title="Business klíč">BK</th>
            <th title="Povolit NULL">Null</th>
            <th>Popis EN</th>
            <th>Popis CZ</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {table.columns.map((c, i) => {
            const fixed = c.origin === 'standard' || c.origin === 'historized';
            if (hideStandard && c.origin === 'standard') return null;
            const unknown = fixed || c.codeLocked ? [] : ctx.glossary.generate(c.name, ctx.naming).unknownWords;
            return (
              <tr key={i} className={fixed ? 'fixed' : ''}>
                <td>
                  {fixed ? c.name : <input value={c.name} onChange={(e) => updateColumn(i, { name: e.target.value })} />}
                  {ORIGIN_LABEL[c.origin ?? 'user'] && <span className="badge">{ORIGIN_LABEL[c.origin ?? 'user']}</span>}
                  {unknown.length > 0 && (
                    <div>
                      <UnknownWords words={unknown} model={model} store={store} />
                    </div>
                  )}
                </td>
                <td>
                  {fixed ? (
                    <code>{c.code}</code>
                  ) : (
                    <input
                      className={c.codeLocked ? 'locked' : ''}
                      title={c.codeLocked ? 'Zadáno ručně' : 'Generováno z glosáře'}
                      value={c.code}
                      onChange={(e) => updateColumn(i, { code: e.target.value.toUpperCase() })}
                    />
                  )}
                </td>
                <td>
                  {fixed ? (
                    c.type
                  ) : (
                    <input list="logical-types" value={c.type} onChange={(e) => updateColumn(i, { type: e.target.value })} />
                  )}
                </td>
                <td className="center">
                  <input type="checkbox" disabled={fixed} checked={!!c.pk} onChange={(e) => updateColumn(i, { pk: e.target.checked || undefined })} />
                </td>
                <td className="center">
                  <input type="checkbox" disabled={fixed} checked={!!c.bk} onChange={(e) => updateColumn(i, { bk: e.target.checked || undefined })} />
                </td>
                <td className="center">
                  <input type="checkbox" disabled={fixed} checked={c.nullable !== false} onChange={(e) => updateColumn(i, { nullable: e.target.checked })} />
                </td>
                <td>
                  {fixed ? (
                    <span className="muted small">{c.descriptionEn}</span>
                  ) : (
                    <input lang="en" value={c.descriptionEn ?? ''} onChange={(e) => updateColumn(i, { descriptionEn: e.target.value || undefined })} />
                  )}
                </td>
                <td>
                  {fixed ? (
                    <span className="muted small">{c.descriptionCz}</span>
                  ) : (
                    <input lang="cs" value={c.descriptionCz ?? ''} onChange={(e) => updateColumn(i, { descriptionCz: e.target.value || undefined })} />
                  )}
                </td>
                <td className="actions">
                  {!fixed && (
                    <>
                      <button title="Nahoru" onClick={() => moveColumn(i, -1)}>
                        ↑
                      </button>
                      <button title="Dolů" onClick={() => moveColumn(i, 1)}>
                        ↓
                      </button>
                      <button title="Odebrat" onClick={() => setColumns(table.columns.filter((_, j) => j !== i))}>
                        ✕
                      </button>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <datalist id="logical-types">
        {LOGICAL_TYPES.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <form
        className="row add-row"
        onSubmit={(e) => {
          e.preventDefault();
          addColumn();
        }}
      >
        <input placeholder="Nový sloupec – anglický název, např. Opening Date" value={newColumn} onChange={(e) => setNewColumn(e.target.value)} />
        {newColumn.trim() && <code className="small">{ctx.glossary.generate(newColumn, ctx.naming).code}</code>}
        <button type="submit" disabled={!newColumn.trim()}>
          + Přidat sloupec
        </button>
      </form>
      {newColumn.trim() && <UnknownWords words={ctx.glossary.generate(newColumn, ctx.naming).unknownWords} model={model} store={store} />}

      <Relations table={table} model={model} commit={commit} onSelect={onSelect} />

      <h3>Mappingy</h3>
      <div className="row">
        {model.mappings
          .filter((m) => m.target === table.code)
          .map((m) => (
            <button key={m.uid} className="link" title="Otevřít mapping, který tabulku plní" onClick={() => onOpenMapping(m.uid)}>
              {m.id}
            </button>
          ))}
        <button
          onClick={() => {
            const m = createMapping(table, model);
            store.actions.addMapping(m);
            onOpenMapping(m.uid);
          }}
        >
          + Nový mapping
        </button>
        {model.mappings.some((m) => m.sources.some((s) => s.table === table.code)) && (
          <span className="muted small">
            Zdroj pro:{' '}
            {model.mappings
              .filter((m) => m.sources.some((s) => s.table === table.code))
              .map((m) => (
                <button key={m.uid} className="link" onClick={() => onOpenMapping(m.uid)}>
                  {m.id}
                </button>
              ))
              .flatMap((el, i) => (i ? [', ', el] : [el]))}
          </span>
        )}
      </div>

      <h3>
        <button className="link plain" onClick={() => setShowDdl(!showDdl)}>
          {showDdl ? '▾' : '▸'} DDL
        </button>
      </h3>
      {ddl && (
        <>
          <p className="muted small">CREATE TABLE pro výchozí dialekt modelu. DDL celého modelu a jiné dialekty jsou na záložce SQL.</p>
          <SqlOutput sql={ddl.sql} problems={ddl.problems} dialect={model.manifest.sqlDialect} fileName={`${table.code}.sql`} />
        </>
      )}

      {issues.length > 0 && (
        <>
          <h3>Kontrola</h3>
          <ul className="issues">
            {issues.map((i, n) => (
              <li key={n} className={i.level}>
                {i.message}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function Relations({ table, model, commit, onSelect }: { table: Table; model: Model; commit: (t: Table) => void; onSelect: (c?: string) => void }) {
  const [target, setTarget] = useState('');
  const candidates = model.tables.filter((t) => t.code !== table.code && t.columns.some((c) => c.pk));

  const addRelation = () => {
    const parent = model.tables.find((t) => t.code === target);
    if (!parent) return;
    // Reference the parent's primary key; add missing FK columns to this table.
    const pkCols = parent.columns.filter((c) => c.pk);
    const columns = [...table.columns];
    let at = columns.length;
    while (at > 0 && columns[at - 1].origin === 'standard' && !columns[at - 1].pk) at--;
    for (const pk of pkCols) {
      if (!columns.some((c) => c.code === pk.code)) {
        columns.splice(at++, 0, { name: pk.name, code: pk.code, codeLocked: true, type: pk.type, nullable: false, origin: 'user' });
      }
    }
    const rel: Relation = {
      name: `${table.code}_${parent.code}_FK`,
      to: parent.code,
      columns: pkCols.map((c) => ({ from: c.code, to: c.code })),
      cardinality: 'N:1',
    };
    commit({ ...table, columns, relations: [...table.relations, rel] });
    setTarget('');
  };

  const update = (i: number, rel: Relation) => commit({ ...table, relations: table.relations.map((r, j) => (j === i ? rel : r)) });

  return (
    <>
      <h3>Vazby</h3>
      {table.relations.length > 0 && (
        <table className="grid">
          <thead>
            <tr>
              <th>Název</th>
              <th>Na tabulku</th>
              <th>Sloupce</th>
              <th>Kardinalita</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {table.relations.map((r, i) => (
              <tr key={i}>
                <td>
                  <input value={r.name ?? ''} onChange={(e) => update(i, { ...r, name: e.target.value || undefined })} />
                </td>
                <td>
                  <button className="link" onClick={() => onSelect(r.to)}>
                    {r.to}
                  </button>
                </td>
                <td>
                  <code className="small">{r.columns.map((c) => `${c.from} → ${c.to}`).join(', ')}</code>
                </td>
                <td>
                  <select value={r.cardinality} onChange={(e) => update(i, { ...r, cardinality: e.target.value as Cardinality })}>
                    <option value="N:1">N:1</option>
                    <option value="1:1">1:1</option>
                  </select>
                </td>
                <td className="actions">
                  <button title="Odebrat" onClick={() => commit({ ...table, relations: table.relations.filter((_, j) => j !== i) })}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="row add-row">
        <select value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Vyberte nadřízenou tabulku…</option>
          {candidates.map((t) => (
            <option key={t.code} value={t.code}>
              {t.code} – {t.name}
            </option>
          ))}
        </select>
        <button disabled={!target} onClick={addRelation}>
          + Přidat vazbu
        </button>
        <span className="muted small">Chybějící sloupce cizího klíče se přidají automaticky.</span>
      </div>
    </>
  );
}
