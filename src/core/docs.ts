import {
  ALL_DIAGRAM,
  AREAS_DIAGRAM,
  areaGroups,
  diagramTables,
  foreignKeyColumns,
  groupBoxes,
  layoutByAreas,
  layoutDiagram,
  layoutGrid,
  type ColumnDisplay,
} from './diagram.ts';
import { diagramSvg, type SvgDiagram } from './diagramsvg.ts';
import { modelLayers, schemaOf, tableLayer } from './layers.ts';
import { lineageEdges } from './lineage.ts';
import { FALLBACK_COLOR } from './palette.ts';
import { csvText, safeColor } from './safe.ts';
import { qualifiedName } from './sqlgen.ts';
import { findTableType } from './tables.ts';
import { LOAD_PATTERNS, SQL_DIALECTS, WORK_STATUSES, type Model, type Table, type WorkStatus } from './types.ts';

/**
 * Documentation of the model for people who do not use the tool: a data dictionary as HTML (with
 * the diagram drawn in) and as CSV. It covers the whole model, one layer or one area, and can be
 * marked as a draft sent out for comments.
 */

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = (code: string) => code.replace(/[^A-Za-z0-9_-]/g, '_');
const anchor = (code: string) => `t-${slug(code)}`;
const patternLabel = (id: string) => LOAD_PATTERNS.find((p) => p.id === id)?.label ?? id;
const statusLabel = (id: WorkStatus) => WORK_STATUSES.find((s) => s.id === id)?.label ?? id;
const plural = (n: number, one: string, few: string, many: string) => `${n} ${n === 1 ? one : n > 1 && n < 5 ? few : many}`;

/** What the documentation covers. A layer is given by its code in the active layer scheme. */
export type DocScope = { kind: 'all' } | { kind: 'layer'; code: string } | { kind: 'area'; id: string };

export interface DocOptions {
  /** Include the Source SQL of mappings. */
  sql?: boolean;
  /** Include the glossary at the end. */
  glossary?: boolean;
  /** Only one layer or one area; the whole model unless given. */
  scope?: DocScope;
  /** A draft for comments: marked as such, with the work status and team notes of tables and mappings. */
  draft?: boolean;
  /** Columns shown in the boxes of the diagram; keys unless given. */
  diagramColumns?: ColumnDisplay;
  /** Date printed in the header. The text is not generated here, so the same model gives the same document. */
  date?: string;
}

const inScope = (t: Table, model: Model, scope: DocScope) =>
  scope.kind === 'all' || (scope.kind === 'layer' ? tableLayer(t, model).code === scope.code : t.areas.includes(scope.id));

/** The model cut down to a layer or an area: its tables and the mappings that load them. */
export function scopeModel(model: Model, scope: DocScope = { kind: 'all' }): Model {
  if (scope.kind === 'all') return model;
  const tables = model.tables.filter((t) => inScope(t, model, scope));
  const codes = new Set(tables.map((t) => t.code));
  return { ...model, tables, mappings: model.mappings.filter((m) => codes.has(m.target)) };
}

/** Name of the scope for headings and file names; empty for the whole model. */
export function scopeLabel(model: Model, scope: DocScope = { kind: 'all' }): string {
  if (scope.kind === 'layer') {
    const layer = modelLayers(model).find((l) => l.code === scope.code);
    return `Vrstva ${scope.code}${layer && layer.name !== layer.code ? ` – ${layer.name}` : ''}`;
  }
  if (scope.kind === 'area') return `Oblast ${model.areas.find((a) => a.id === scope.id)?.name ?? scope.id}`;
  return '';
}

/**
 * The diagram drawn into the documentation. An area uses its own diagram (with the tables it refers
 * to), the whole model the diagram by areas or, when only that one was arranged by hand, the plain
 * diagram of the model. A layer has no diagram of its own, so it is laid out anew, framed by areas.
 */
export function docDiagram(model: Model, scope: DocScope = { kind: 'all' }, columns: ColumnDisplay = 'keys'): SvgDiagram {
  const display = { columns };
  const stored = (id: string) => model.diagrams.find((d) => d.id === id)?.nodes;
  const plain = (tables: Table[], positions: SvgDiagram['positions'], external = new Set<string>()): SvgDiagram => ({
    boxes: tables.map((table) => ({ key: table.code, table })),
    positions,
    groups: [],
    external,
    display,
  });
  if (scope.kind === 'area') {
    const { tables, external } = diagramTables(model, scope.id, true);
    return plain(tables, layoutDiagram(model, tables, stored(scope.id), display), external);
  }
  const tables = scopeModel(model, scope).tables;
  if (scope.kind === 'layer') {
    if (model.areas.length === 0) return plain(tables, layoutGrid(tables, display));
    const groups = areaGroups(model, tables);
    return { boxes: groupBoxes(groups), positions: layoutByAreas(model, tables, [], display, false, (group) => layoutGrid(group, display)), groups, external: new Set(), display };
  }
  if (model.areas.length === 0 || (stored(ALL_DIAGRAM)?.length && !stored(AREAS_DIAGRAM)?.length)) return plain(tables, layoutDiagram(model, tables, stored(ALL_DIAGRAM), display));
  const groups = areaGroups(model, tables);
  return { boxes: groupBoxes(groups), positions: layoutByAreas(model, tables, stored(AREAS_DIAGRAM), display), groups, external: new Set(), display };
}

const STYLE = `
  :root { --text: #1c2430; --muted: #6b7482; --border: #dde1e7; --soft: #f6f7f9; --accent: #2a528a; --draft: #8a5a1c; }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; scroll-padding-top: 16px; } h2, .table { scroll-margin-top: 16px; }
  body { font: 14px/1.5 system-ui, -apple-system, 'Segoe UI', sans-serif; color: var(--text); margin: 0; background: #fff; }
  .layout { display: grid; grid-template-columns: 270px minmax(0, 1fr); max-width: 1500px; margin: 0 auto; }
  aside { position: sticky; top: 0; align-self: start; height: 100vh; overflow: auto; padding: 22px 16px 22px 22px; border-right: 1px solid var(--border); background: var(--soft); font-size: 13px; }
  aside .brand { font-weight: 700; font-size: 15px; line-height: 1.3; } aside .sub { color: var(--muted); margin-bottom: 14px; }
  aside ul { list-style: none; margin: 0; padding: 0; } aside li { margin: 0; }
  aside a { display: block; padding: 2px 8px; border-radius: 5px; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  aside a:hover { background: #e9eef5; text-decoration: none; }
  aside .top > li > a { font-weight: 600; margin-top: 6px; } aside ul ul a { padding-left: 18px; } aside ul ul a span { color: var(--muted); }
  main { padding: 28px 36px 60px; min-width: 0; position: relative; }
  header .eyebrow { text-transform: uppercase; letter-spacing: .08em; font-size: 11.5px; font-weight: 700; color: var(--accent); }
  h1 { font-size: 30px; line-height: 1.2; margin: 2px 0 2px; } header .scope { font-size: 18px; color: var(--muted); margin: 0 0 6px; }
  .meta { display: flex; flex-wrap: wrap; gap: 8px; margin: 14px 0 0; padding: 0; list-style: none; }
  .meta li { border: 1px solid var(--border); border-radius: 8px; padding: 6px 12px; background: var(--soft); } .meta b { display: block; font-size: 17px; line-height: 1.2; } .meta span { font-size: 11.5px; color: var(--muted); }
  .banner { margin: 18px 0 0; padding: 10px 14px; border: 1px solid var(--border); border-left: 4px solid var(--draft); border-radius: 4px; background: var(--soft); }
  h2 { font-size: 21px; margin: 44px 0 10px; padding-bottom: 6px; border-bottom: 2px solid var(--border); }
  h2 small { font-size: 13px; font-weight: 400; color: var(--muted); margin-left: 6px; }
  h3 { font-size: 16px; margin: 0 0 6px; } h4 { font-size: 11.5px; margin: 16px 0 4px; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; }
  p { margin: 4px 0; } .muted { color: var(--muted); } code, .code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12.5px; }
  a { color: var(--accent); text-decoration: none; } a:hover { text-decoration: underline; }
  table { border-collapse: collapse; width: 100%; margin: 6px 0; font-size: 13px; }
  th, td { text-align: left; padding: 5px 9px; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); border-bottom: 2px solid var(--border); white-space: nowrap; }
  tbody tr:nth-child(even) { background: #fafbfc; } tr.std td { color: var(--muted); }
  td.flag { white-space: nowrap; } td.flag b { display: inline-block; font-size: 10px; line-height: 15px; padding: 0 5px; border-radius: 3px; margin-right: 3px; border: 1px solid var(--border); color: var(--muted); background: #fff; }
  td.flag .k-pk { border-color: var(--text); color: var(--text); }
  td.nn { white-space: nowrap; font-size: 11px; color: var(--muted); } td .cz { color: var(--muted); }
  .tag { display: inline-block; font-size: 11.5px; padding: 0 8px; border-radius: 4px; border: 1px solid var(--border); background: var(--soft); margin-right: 4px; white-space: nowrap; }
  .tag i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 6px; }
  .status { display: inline-block; font-size: 11.5px; padding: 0 8px; border-radius: 4px; border: 1px solid var(--border); margin-right: 4px; background: #fff; }
  .status.draft { color: #8a5a1c; border-color: #dcc9a6; } .status.ready { color: #2a528a; border-color: #c5d0e0; } .status.approved { color: #3d6b5f; border-color: #bcd3cc; } .status.none { color: var(--muted); }
  .note { margin: 8px 0; padding: 6px 10px; border-left: 3px solid var(--draft); background: var(--soft); font-size: 13px; }
  .table { margin: 18px 0; padding: 16px 18px; border: 1px solid var(--border); border-radius: 10px; break-inside: avoid-page; background: #fff; }
  .diagram { margin: 10px 0 6px; border: 1px solid var(--border); border-radius: 10px; background: #f8f9fb; overflow: auto; padding: 8px; }
  .diagram svg { display: block; max-width: 100%; height: auto; margin: 0 auto; } .diagram a:hover { text-decoration: none; opacity: .85; }
  .legend { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 12px; color: var(--muted); } .legend i { display: inline-block; width: 11px; height: 11px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; }
  pre { background: var(--soft); border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; overflow: auto; font-size: 12px; margin: 4px 0 8px; }
  details summary { cursor: pointer; color: var(--muted); font-size: 12px; }
  body.draft::before { content: 'NÁVRH'; position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-30deg); font-size: 22vw; font-weight: 800; letter-spacing: .05em; color: rgba(28, 36, 48, .045); pointer-events: none; z-index: 5; }
  @media print, (max-width: 900px) {
    .layout { display: block; } aside { position: static; height: auto; border-right: 0; border-bottom: 1px solid var(--border); padding: 16px 20px; }
    aside .top { columns: 3; } aside .top > li { break-inside: avoid; } main { padding: 20px; }
  }
  @media print {
    body { font-size: 12px; } aside { background: none; } main { padding: 0; } a { color: inherit; } h2 { break-after: avoid; }
    .diagram { overflow: visible; background: none; } .diagram > div { min-width: 0 !important; } tbody tr:nth-child(even) { background: none; }
  }
`;

/**
 * Links inside the document. A browser follows `#anchor` by itself only in a saved file: in the
 * preview frame and in a window opened from the application the address of the page is not the
 * address the link resolves against, so the click would go nowhere. The script scrolls instead.
 */
const SCRIPT = `
document.addEventListener('click', function (event) {
  var link = event.target instanceof Element ? event.target.closest('a') : null;
  var href = link && (link.getAttribute('href') || link.getAttribute('xlink:href'));
  if (!href || href.charAt(0) !== '#') return;
  var target = document.getElementById(href.slice(1));
  if (!target) return;
  event.preventDefault();
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
`;

interface DocContext {
  model: Model;
  options: DocOptions;
  /** Codes of the documented tables; only these have a chapter to link to. */
  codes: Set<string>;
  /** Codes of the tables each table feeds through mappings. */
  feeds: Map<string, string[]>;
  /** Codes of the tables that refer to each table. */
  referencedBy: Map<string, string[]>;
}

function link(code: string, ctx: DocContext): string {
  return ctx.codes.has(code) ? `<a href="#${anchor(code)}" class="code">${escapeHtml(code)}</a>` : `<span class="code">${escapeHtml(code)}</span>`;
}

// Only a known status becomes a class; anything else in the YAML is shown as text at most.
const statusTag = (status: WorkStatus | undefined) => (status ? `<span class="status${WORK_STATUSES.some((s) => s.id === status) ? ` ${status}` : ''}">${escapeHtml(statusLabel(status))}</span>` : '');
const tag = (name: string, color: string | undefined) => `<span class="tag"><i style="background:${safeColor(color, FALLBACK_COLOR)}"></i>${escapeHtml(name)}</span>`;

function descriptionCell(en: string | undefined, cz: string | undefined): string {
  if (en && cz) return `${escapeHtml(en)}<div class="cz">${escapeHtml(cz)}</div>`;
  return escapeHtml(en ?? cz ?? '');
}

function tableSection(t: Table, ctx: DocContext): string {
  const { model, options } = ctx;
  const type = findTableType(model.standards, t.type);
  const fk = foreignKeyColumns(t);
  const loadedBy = model.mappings.filter((m) => m.target === t.code);
  const areas = t.areas.map((id) => model.areas.find((a) => a.id === id)).filter((a) => !!a);
  const rows = t.columns
    .map((c) => {
      const flags = [c.pk ? '<b class="k-pk">PK</b>' : '', c.bk ? '<b class="k-bk">BK</b>' : '', fk.has(c.code) ? '<b class="k-fk">FK</b>' : ''].join('');
      return `<tr${c.origin === 'standard' ? ' class="std"' : ''}><td class="code">${escapeHtml(c.code)}</td><td>${escapeHtml(c.name)}</td><td class="code">${escapeHtml(c.type)}</td><td class="flag">${flags}</td><td class="nn">${c.nullable === false ? 'NOT NULL' : ''}</td><td>${descriptionCell(c.descriptionEn, c.descriptionCz)}</td></tr>`;
    })
    .join('\n');
  const relations = t.relations.map((r) => `<li>${link(r.to, ctx)} <span class="muted">(${escapeHtml(String(r.cardinality))}; ${escapeHtml(r.columns.map((c) => `${c.from} → ${c.to}`).join(', '))})</span></li>`).join('');
  const mappings = loadedBy
    .map((m) => {
      const sources = m.sources.map((s) => link(s.table, ctx)).join(', ') || '<span class="muted">neuvedeny</span>';
      const sql = options.sql && m.sourceSql.trim() ? `<details open><summary>Source SQL</summary><pre>${escapeHtml(m.sourceSql.trim())}</pre></details>` : '';
      const work = options.draft ? `${m.status ? ` ${statusTag(m.status)}` : ''}${m.note ? `<div class="note">${escapeHtml(m.note)}</div>` : ''}` : '';
      return `<p><span class="code">${escapeHtml(m.id)}</span> · ${escapeHtml(patternLabel(m.pattern))} · zdroje: ${sources}${m.description ? ` · ${escapeHtml(m.description)}` : ''}${work}</p>${sql}`;
    })
    .join('\n');
  const feeds = ctx.feeds.get(t.code) ?? [];
  const referencedBy = ctx.referencedBy.get(t.code) ?? [];
  return `<section class="table" id="${anchor(t.code)}">
<h3><span class="code">${escapeHtml(qualifiedName(t, model))}</span> – ${escapeHtml(t.name)}</h3>
<p>${type ? tag(type.name, type.color) : ''}${areas.map((a) => tag(a.name, a.color)).join('')}${options.draft ? statusTag(t.status) : ''}</p>
${t.descriptionEn ? `<p>${escapeHtml(t.descriptionEn)}</p>` : ''}${t.descriptionCz ? `<p>${escapeHtml(t.descriptionCz)}</p>` : ''}
${options.draft && t.note ? `<div class="note">${escapeHtml(t.note)}</div>` : ''}
<table><thead><tr><th>Sloupec</th><th>Název</th><th>Typ</th><th>Klíč</th><th>Povinný</th><th>Popis</th></tr></thead><tbody>
${rows}
</tbody></table>
${relations ? `<h4>Vazby</h4><ul>${relations}</ul>` : ''}
${referencedBy.length ? `<h4>Odkazují sem</h4><p>${referencedBy.map((c) => link(c, ctx)).join(', ')}</p>` : ''}
${mappings ? `<h4>Plnění</h4>${mappings}` : ''}
${feeds.length ? `<h4>Plní tabulky</h4><p>${feeds.map((c) => link(c, ctx)).join(', ')}</p>` : ''}
</section>`;
}

/** Work status of the documented tables and mappings, and their notes: what is still open in a draft. */
function workSection(scoped: Model, ctx: DocContext): string {
  const items = [...scoped.tables.map((t) => ({ kind: 'Tabulka', name: link(t.code, ctx), status: t.status, note: t.note })), ...scoped.mappings.map((m) => ({ kind: 'Mapping', name: `<span class="code">${escapeHtml(m.id)}</span>`, status: m.status, note: m.note }))];
  const count = (status: WorkStatus | undefined) => items.filter((i) => i.status === status).length;
  const counts = [...WORK_STATUSES.map((s) => `<span class="status ${s.id}">${escapeHtml(s.label)} ${count(s.id)}</span>`), `<span class="status none">Bez stavu ${count(undefined)}</span>`].join('');
  const open = items.filter((i) => i.note);
  const rows = open.map((i) => `<tr><td>${i.kind}</td><td>${i.name}</td><td>${statusTag(i.status)}</td><td>${escapeHtml(i.note ?? '')}</td></tr>`).join('\n');
  return `<h2 id="stav">Stav rozpracovanosti</h2>
<p>${counts}</p>
${rows ? `<h4>Poznámky a otevřené body</h4><table><thead><tr><th>Objekt</th><th>Kód</th><th>Stav</th><th>Poznámka</th></tr></thead><tbody>\n${rows}\n</tbody></table>` : '<p class="muted">Žádné poznámky u tabulek ani mappingů.</p>'}`;
}

/**
 * A self-contained HTML page describing the model or a part of it: the diagram, tables by layer
 * with columns, relations and loads.
 */
export function modelDocHtml(model: Model, options: DocOptions = { sql: true }): string {
  const scope = options.scope ?? { kind: 'all' };
  const scoped = scopeModel(model, scope);
  const codes = new Set(scoped.tables.map((t) => t.code));
  const feeds = new Map<string, string[]>();
  for (const e of lineageEdges(model)) if (!feeds.get(e.from)?.includes(e.to)) feeds.set(e.from, [...(feeds.get(e.from) ?? []), e.to]);
  const referencedBy = new Map<string, string[]>();
  for (const t of model.tables) for (const r of t.relations) if (!referencedBy.get(r.to)?.includes(t.code)) referencedBy.set(r.to, [...(referencedBy.get(r.to) ?? []), t.code]);
  const ctx: DocContext = { model, options, codes, feeds, referencedBy };

  const byLayer = modelLayers(model)
    .map((layer) => ({ layer, tables: scoped.tables.filter((t) => tableLayer(t, model).code === layer.code) }))
    .filter((g) => g.tables.length > 0);
  const dialect = SQL_DIALECTS.find((d) => d.id === model.manifest.sqlDialect)?.label ?? model.manifest.sqlDialect;
  const label = scopeLabel(model, scope);
  const kind = options.draft ? 'návrh modelu' : 'dokumentace modelu';
  const scopeArea = scope.kind === 'area' ? model.areas.find((a) => a.id === scope.id) : undefined;
  const usedAreas = scope.kind === 'area' ? [] : model.areas.filter((a) => scoped.tables.some((t) => t.areas.includes(a.id)));

  const diagram = docDiagram(model, scope, options.diagramColumns);
  const svg = diagramSvg(model, diagram, { href: (t) => (codes.has(t.code) ? `#${anchor(t.code)}` : undefined) });
  const width = Number(/ width="(\d+)"/.exec(svg)?.[1] ?? 0);
  const usedTypes = model.standards.tableTypes.filter((tt) => diagram.boxes.some((b) => b.table.type === tt.id));
  const legend = [
    ...usedTypes.map((tt) => `<span><i style="background:${safeColor(tt.color, FALLBACK_COLOR)}"></i>${escapeHtml(tt.name)}</span>`),
    '<span>PK primární klíč · BK business klíč · FK cizí klíč · * povinný</span>',
    ...(diagram.external.size ? ['<span>čárkovaný rámeček = tabulka mimo tento dokument</span>'] : []),
  ].join('');
  const diagramSection = svg
    ? `<h2 id="diagram">Diagram</h2>
<div class="diagram"><div style="min-width:${Math.min(width, Math.round(width * 0.55))}px">${svg}</div></div>
<div class="legend">${legend}</div>
<p class="muted">Kliknutím na tabulku v diagramu přejdete na její popis.</p>`
    : '';

  const areaRows = usedAreas
    .map((a) => `<tr><td>${tag(a.name, a.color)}</td><td>${escapeHtml(a.description ?? '')}</td><td>${scoped.tables.filter((t) => t.areas.includes(a.id)).map((t) => link(t.code, ctx)).join(', ')}</td></tr>`)
    .join('\n');
  const layerId = (code: string) => `l-${slug(code)}`;
  const chapters = byLayer
    .map((g) => {
      const overview = g.tables
        .map((t) => `<tr><td>${link(t.code, ctx)}</td><td>${escapeHtml(t.name)}</td><td>${escapeHtml(findTableType(model.standards, t.type)?.name ?? t.type)}</td><td>${descriptionCell(t.descriptionEn, t.descriptionCz)}</td></tr>`)
        .join('\n');
      return `<h2 id="${layerId(g.layer.code)}">${escapeHtml(g.layer.code)}${g.layer.name !== g.layer.code ? ` – ${escapeHtml(g.layer.name)}` : ''}<small>${plural(g.tables.length, 'tabulka', 'tabulky', 'tabulek')}</small></h2>
<table><thead><tr><th>Tabulka</th><th>Název</th><th>Typ</th><th>Popis</th></tr></thead><tbody>
${overview}
</tbody></table>
${g.tables.map((t) => tableSection(t, ctx)).join('\n')}`;
    })
    .join('\n');
  const glossary = options.glossary
    ? `<h2 id="glosar">Glosář</h2><table><thead><tr><th>Pojem</th><th>Zkratka</th><th>Popis</th></tr></thead><tbody>${model.glossary.terms
        .map((t) => `<tr><td>${escapeHtml(t.en)}</td><td class="code">${escapeHtml(t.abbr)}</td><td>${escapeHtml(t.description ?? '')}</td></tr>`)
        .join('\n')}</tbody></table>`
    : '';
  const toc = [
    svg ? '<li><a href="#diagram">Diagram</a></li>' : '',
    options.draft ? '<li><a href="#stav">Stav rozpracovanosti</a></li>' : '',
    areaRows ? '<li><a href="#oblasti">Oblasti</a></li>' : '',
    ...byLayer.map(
      (g) =>
        `<li><a href="#${layerId(g.layer.code)}">${escapeHtml(g.layer.code)}</a><ul>${g.tables.map((t) => `<li><a href="#${anchor(t.code)}" title="${escapeHtml(t.name)}"><b class="code">${escapeHtml(t.code)}</b> <span>${escapeHtml(t.name)}</span></a></li>`).join('')}</ul></li>`,
    ),
    glossary ? '<li><a href="#glosar">Glosář</a></li>' : '',
  ]
    .filter(Boolean)
    .join('\n');
  const meta = [
    [scoped.tables.length, 'tabulek'],
    [scoped.tables.reduce((n, t) => n + t.columns.length, 0), 'sloupců'],
    [scoped.mappings.length, 'mappingů'],
    ...(scope.kind === 'area' ? [] : [[usedAreas.length, 'oblastí']]),
    [escapeHtml(dialect), 'SQL dialekt'],
    ...(options.date ? [[escapeHtml(options.date), options.draft ? 'datum návrhu' : 'vygenerováno']] : []),
  ]
    .map(([value, name]) => `<li><b>${value}</b><span>${name}</span></li>`)
    .join('');

  return `<!doctype html>
<html lang="cs">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml([model.manifest.name, label, kind].filter(Boolean).join(' – '))}</title>
<style>${STYLE}</style>
</head>
<body${options.draft ? ' class="draft"' : ''}>
<div class="layout">
<aside>
<div class="brand">${escapeHtml(model.manifest.name)}</div>
<div class="sub">${escapeHtml(label || 'Celý model')}${options.draft ? ' · návrh' : ''}</div>
<nav><ul class="top">
${toc}
</ul></nav>
</aside>
<main>
<header>
<div class="eyebrow">${options.draft ? 'Návrh datového modelu' : 'Dokumentace datového modelu'}</div>
<h1>${escapeHtml(model.manifest.name)}</h1>
${label ? `<p class="scope">${escapeHtml(label)}</p>` : ''}
${model.manifest.description ? `<p>${escapeHtml(model.manifest.description)}</p>` : ''}
${scopeArea?.description ? `<p>${escapeHtml(scopeArea.description)}</p>` : ''}
<ul class="meta">${meta}</ul>
${options.draft ? '<p class="banner"><b>Návrh k připomínkám.</b> Pracovní verze modelu, která se ještě může změnit. U tabulek a mappingů je uveden stav rozpracovanosti a poznámky.</p>' : ''}
</header>
${diagramSection}
${options.draft ? workSection(scoped, ctx) : ''}
${areaRows ? `<h2 id="oblasti">Oblasti</h2><table><thead><tr><th>Oblast</th><th>Popis</th><th>Tabulky</th></tr></thead><tbody>${areaRows}</tbody></table>` : ''}
${chapters || '<p class="muted">Ve zvoleném rozsahu nejsou žádné tabulky.</p>'}
${glossary}
</main>
</div>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

/** CSV for a spreadsheet: semicolons and a byte order mark, which Excel opens correctly with Czech settings. */
function csv(rows: string[][]): string {
  const quote = (v: string) => (/[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  // The header row is ours; in the data a text that starts like a formula must not run in the spreadsheet.
  return `﻿${rows.map((r, i) => r.map((v) => quote(i === 0 ? v : csvText(v))).join(';')).join('\r\n')}\r\n`;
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
