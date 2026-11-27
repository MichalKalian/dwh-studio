import { useState } from 'react';
import { csvToGrid, defaultGridHeader, gridToCsv, pasteIntoGrid, type Grid } from '../core/testdata.ts';
import type { Model, Table } from '../core/types.ts';
import { t } from '../core/i18n.ts';

interface Props {
  table: Table;
  model: Model;
  csv: string;
  onChange: (csv: string) => void;
}

/**
 * Test data of one table as a grid of cells. The data stays a CSV text in the model; the grid
 * reads it and writes it back. The last row is always an empty one to type or paste into.
 */
export function TestDataGrid({ table, model, csv, onChange }: Props) {
  const stored = csvToGrid(csv);
  // A header kept only here until the first value is typed, so that an empty grid stores nothing.
  const [draftHeader, setDraftHeader] = useState<string[]>();
  const header = stored.header.length ? stored.header : (draftHeader ?? defaultGridHeader(table, model));
  const grid: Grid = { header, rows: stored.header.length ? stored.rows : [] };
  const columns = new Map(table.columns.map((c) => [c.code.toUpperCase(), c]));
  const missing = table.columns.filter((c) => !header.some((h) => h.toUpperCase() === c.code.toUpperCase()));

  const commit = (next: Grid) => {
    const text = gridToCsv(next);
    // Header without rows is kept as a draft only: a CSV with nothing but a header is of no use.
    if (next.rows.some((r) => r.some((c) => c !== ''))) {
      setDraftHeader(undefined);
      onChange(text);
    } else {
      setDraftHeader(next.header);
      onChange('');
    }
  };
  const setCell = (row: number, col: number, value: string) => {
    const rows = grid.rows.map((r) => [...r]);
    (rows[row] ??= header.map(() => ''))[col] = value;
    commit({ header, rows });
  };

  return (
    <div className="result-scroll data-grid">
      <table className="grid compact">
        <thead>
          <tr>
            {header.map((h, col) => {
              const column = columns.get(h.toUpperCase());
              return (
                <th key={col} className={column ? '' : 'unknown'} title={column ? `${column.name} · ${column.type}` : t('Sloupec v tabulce není')}>
                  {h}
                  <span className="muted type"> {column?.type}</span>
                  <button
                    className="mini"
                    title={t('Odebrat sloupec z testovacích dat')}
                    onClick={() => commit({ header: header.filter((_, i) => i !== col), rows: grid.rows.map((r) => r.filter((_, i) => i !== col)) })}
                  >
                    ✕
                  </button>
                </th>
              );
            })}
            <th className="add-column">
              {missing.length > 0 && (
                <select value="" title={t('Přidat sloupec tabulky do testovacích dat')} onChange={(e) => e.target.value && commit({ header: [...header, e.target.value], rows: grid.rows.map((r) => [...r, '']) })}>
                  <option value="">{t('+ sloupec')}</option>
                  {missing.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                </select>
              )}
            </th>
          </tr>
        </thead>
        <tbody>
          {[...grid.rows, header.map(() => '')].map((row, r) => (
            <tr key={r} className={r === grid.rows.length ? 'new-row' : ''}>
              {header.map((_, col) => (
                <td key={col}>
                  <input
                    spellCheck={false}
                    value={row[col] ?? ''}
                    placeholder={r === grid.rows.length && col === 0 ? t('nový řádek…') : ''}
                    onChange={(e) => setCell(r, col, e.target.value)}
                    onPaste={(e) => {
                      const text = e.clipboardData.getData('text');
                      // A single value is pasted by the browser; a block of cells fills the grid.
                      if (!/[\t\n]/.test(text.replace(/\n+$/, ''))) return;
                      e.preventDefault();
                      commit(pasteIntoGrid(grid, { row: r, col }, text));
                    }}
                  />
                </td>
              ))}
              <td className="actions">
                {r < grid.rows.length && (
                  <button title={t('Smazat řádek')} onClick={() => commit({ header, rows: grid.rows.filter((_, i) => i !== r) })}>
                    ✕
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
