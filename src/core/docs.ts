import { foreignKeyColumns } from './diagram.ts';
import { modelLayers, schemaOf, tableLayer } from './layers.ts';
import { lineageEdges } from './lineage.ts';
import { qualifiedName } from './sqlgen.ts';
import { findTableType } from './tables.ts';
import { LOAD_PATTERNS, SQL_DIALECTS, type Model, type Table } from './types.ts';

/** Documentation of the model for people who do not use the tool: a data dictionary as HTML and as CSV. */

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const anchor = (code: string) => `t-${code.replace(/[^A-Za-z0-9_-]/g, '_')}`;
const patternLabel = (id: string) => LOAD_PATTERNS.find((p) => p.id === id)?.label ?? id;

const STYLE = `
  body { font: 14px/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif; color: #1c2430; margin: 0; }
  main { max-width: 1100px; margin: 0 auto; padding: 24px; }
  h1 { font-size: 26px; margin: 0 0 4px; } h2 { font-size: 20px; margin: 36px 0 8px; border-bottom: 2px solid #dde1e7; padding-bottom: 4px; }
  h3 { font-size: 16px; margin: 28px 0 4px; } h4 { font-size: 13px; margin: 14px 0 4px; color: #6b7482; text-transform: uppercase; letter-spacing: .04em; }
  p { margin: 4px 0; } .muted { color: #6b7482; } code, .code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12.5px; }
  table { border-collapse: collapse; width: 100%; margin: 6px 0; } th, td { text-align: left; padding: 4px 8px; border: 1px solid #dde1e7; vertical-align: top; }
  th { background: #f6f7f9; font-size: 12px; } td.flag { white-space: nowrap; font-size: 11px; font-weight: 700; }
  .tag { display: inline-block; font-size: 11px; padding: 1px 7px; border-radius: 10px; background: #eef0f3; margin-right: 4px; color: #fff; }
  pre { background: #f6f7f9; border: 1px solid #dde1e7; border-radius: 6px; padding: 8px 10px; overflow: auto; font-size: 12px; }
  nav > ul { columns: 3; padding-left: 18px; } nav ul ul { padding-left: 16px; } nav > ul > li { break-inside: avoid; margin-bottom: 6px; } a { color: #1d4ed8; text-decoration: none; } a:hover { text-decoration: underline; }
  .table { break-inside: avoid-page; } @media print { main { max-width: none; padding: 0; } a { color: inherit; } }
`;

function tableSection(t: Table, model: Model, options: DocOptions): string {
  const type = findTableType(model.standards, t.type);
  const fk = foreignKeyColumns(t);
  const edges = lineageEdges(model);
  const loadedBy = model.mappings.filter((m) => m.target === t.code);
  const feeds = [...new Set(edges.filter((e) => e.from === t.code).map((e) => e.to))];
  const link = (code: string) => (model.tables.some((x) => x.code === code) ? `<a href="#${anchor(code)}" class="code">${escapeHtml(code)}</a>` : `<span class="code">${escapeHtml(code)}</span>`);
  const areas = t.areas.map((id) => model.areas.find((a) => a.id === id)).filter((a) => !!a);
  const rows = t.columns
    .map((c) => {
      const flags = [c.pk ? 'PK' : '', c.bk ? 'BK' : '', fk.has(c.code) ? 'FK' : ''].filter(Boolean).join(' ');
      return `<tr><td class="code">${escapeHtml(c.code)}</td><td>${escapeHtml(c.name)}</td><td class="code">${escapeHtml(c.type)}</td><td class="flag">${flags}</td><td>${c.nullable === false ? 'NOT NULL' : ''}</td><td>${escapeHtml(c.descriptionEn ?? '')}</td><td>${escapeHtml(c.descriptionCz ?? '')}</td></tr>`;
    })
    .join('\n');
  const relations = t.relations.map((r) => `<li>${link(r.to)} <span class="muted">(${r.cardinality}; ${escapeHtml(r.columns.map((c) => `${c.from} → ${c.to}`).join(', '))})</span></li>`).join('');
  const mappings = loadedBy
    .map((m) => {
      const sources = m.sources.map((s) => link(s.table)).join(', ') || '<span class="muted">neuvedeny</span>';
      const sql = options.sql && m.sourceSql.trim() ? `<pre>${escapeHtml(m.sourceSql.trim())}</pre>` : '';
      return `<p><span class="code">${escapeHtml(m.id)}</span> · ${escapeHtml(patternLabel(m.pattern))} · zdroje: ${sources}${m.description ? ` · ${escapeHtml(m.description)}` : ''}</p>${sql}`;
    })
    .join('\n');
  return `<section class="table" id="${anchor(t.code)}">
<h3><span class="code">${escapeHtml(qualifiedName(t, model))}</span> – ${escapeHtml(t.name)}</h3>
<p>${type ? `<span class="tag" style="background:${escapeHtml(type.color ?? '#64748b')}">${escapeHtml(type.name)}</span>` : ''}${areas.map((a) => `<span class="tag" style="background:${escapeHtml(a.color ?? '#64748b')}">${escapeHtml(a.name)}</span>`).join('')}</p>
${t.descriptionEn ? `<p>${escapeHtml(t.descriptionEn)}</p>` : ''}${t.descriptionCz ? `<p>${escapeHtml(t.descriptionCz)}</p>` : ''}
<table><thead><tr><th>Sloupec</th><th>Název</th><th>Typ</th><th>Klíč</th><th>Null</th><th>Popis EN</th><th>Popis CZ</th></tr></thead><tbody>
${rows}
</tbody></table>
${relations ? `<h4>Vazby</h4><ul>${relations}</ul>` : ''}
${mappings ? `<h4>Plnění</h4>${mappings}` : ''}
${feeds.length ? `<h4>Plní tabulky</h4><p>${feeds.map(link).join(', ')}</p>` : ''}
</section>`;
}

export interface DocOptions {
  /** Include the Source SQL of mappings. */
  sql?: boolean;
  /** Include the glossary at the end. */
  glossary?: boolean;
}

/** A self-contained HTML page describing the model: layers, tables with columns, relations and loads. */
export function modelDocHtml(model: Model, options: DocOptions = { sql: true }): string {
  const layers = modelLayers(model);
  const byLayer = layers
    .map((layer) => ({ layer, tables: model.tables.filter((t) => tableLayer(t, model).code === layer.code) }))
    .filter((g) => g.tables.length > 0);
  const dialect = SQL_DIALECTS.find((d) => d.id === model.manifest.sqlDialect)?.label ?? model.manifest.sqlDialect;
  const toc = byLayer
    .map((g) => `<li><b>${escapeHtml(g.layer.code)}</b><ul>${g.tables.map((t) => `<li><a href="#${anchor(t.code)}" class="code">${escapeHtml(t.code)}</a> ${escapeHtml(t.name)}</li>`).join('')}</ul></li>`)
    .join('\n');
  const areas = model.areas
    .map((a) => `<tr><td>${escapeHtml(a.name)}</td><td>${escapeHtml(a.description ?? '')}</td><td>${model.tables.filter((t) => t.areas.includes(a.id)).map((t) => `<a href="#${anchor(t.code)}" class="code">${escapeHtml(t.code)}</a>`).join(', ')}</td></tr>`)
    .join('\n');
  const glossary = options.glossary
    ? `<h2>Glosář</h2><table><thead><tr><th>Pojem</th><th>Zkratka</th><th>Popis</th></tr></thead><tbody>${model.glossary.terms
        .map((t) => `<tr><td>${escapeHtml(t.en)}</td><td class="code">${escapeHtml(t.abbr)}</td><td>${escapeHtml(t.description ?? '')}</td></tr>`)
        .join('\n')}</tbody></table>`
    : '';
  return `<!doctype html>
<html lang="cs">
<head>
<meta charset="utf-8">
<title>${escapeHtml(model.manifest.name)} – dokumentace modelu</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${escapeHtml(model.manifest.name)}</h1>
${model.manifest.description ? `<p>${escapeHtml(model.manifest.description)}</p>` : ''}
<p class="muted">${model.tables.length} tabulek · ${model.mappings.length} mappingů · ${model.areas.length} oblastí · SQL dialekt ${escapeHtml(dialect)}</p>
<h2>Obsah</h2>
<nav><ul>
${toc}
</ul></nav>
${areas ? `<h2>Oblasti</h2><table><thead><tr><th>Oblast</th><th>Popis</th><th>Tabulky</th></tr></thead><tbody>${areas}</tbody></table>` : ''}
${byLayer.map((g) => `<h2>${escapeHtml(g.layer.code)}${g.layer.name !== g.layer.code ? ` – ${escapeHtml(g.layer.name)}` : ''}</h2>\n${g.tables.map((t) => tableSection(t, model, options)).join('\n')}`).join('\n')}
${glossary}
</main>
</body>
</html>
`;
}

/** CSV for a spreadsheet: semicolons and a byte order mark, which Excel opens correctly with Czech settings. */
function csv(rows: string[][]): string {
  const cell = (v: string) => (/[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return `﻿${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
}

/** One row per column of every table: the data dictionary as a flat list. */
export function columnsCsv(model: Model): string {
  const rows = [['Vrstva', 'Schéma', 'Tabulka', 'Název tabulky', 'Typ tabulky', 'Pořadí', 'Sloupec', 'Název sloupce', 'Datový typ', 'PK', 'BK', 'FK na', 'NOT NULL', 'Popis EN', 'Popis CZ']];
  for (const t of model.tables) {
    const type = findTableType(model.standards, t.type)?.name ?? t.type;
    t.columns.forEach((c, i) => {
      const target = t.relations.flatMap((r) => r.columns.filter((rc) => rc.from === c.code).map((rc) => `${r.to}.${rc.to}`)).join(', ');
      rows.push([tableLayer(t, model).code, schemaOf(t, model) ?? '', t.code, t.name, type, String(i + 1), c.code, c.name, c.type, c.pk ? 'PK' : '', c.bk ? 'BK' : '', target, c.nullable === false ? 'NOT NULL' : '', c.descriptionEn ?? '', c.descriptionCz ?? '']);
    });
  }
  return csv(rows);
}

/** One row per table, with what loads it. */
export function tablesCsv(model: Model): string {
  const rows = [['Vrstva', 'Schéma', 'Tabulka', 'Název', 'Typ', 'Oblasti', 'Sloupců', 'Popis EN', 'Popis CZ', 'Mappingy', 'Zdroje']];
  for (const t of model.tables) {
    const mappings = model.mappings.filter((m) => m.target === t.code);
    rows.push([
      tableLayer(t, model).code,
      schemaOf(t, model) ?? '',
      t.code,
      t.name,
      findTableType(model.standards, t.type)?.name ?? t.type,
      t.areas.map((id) => model.areas.find((a) => a.id === id)?.name ?? id).join(', '),
      String(t.columns.length),
      t.descriptionEn ?? '',
      t.descriptionCz ?? '',
      mappings.map((m) => `${m.id} (${patternLabel(m.pattern)})`).join(', '),
      [...new Set(mappings.flatMap((m) => m.sources.map((s) => s.table)))].join(', '),
    ]);
  }
  return csv(rows);
}
