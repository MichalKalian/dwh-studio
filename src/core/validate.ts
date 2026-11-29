import { GlossaryIndex } from './codegen.ts';
import { activeScheme, schemeProblems } from './layers.ts';
import { loadPlan } from './loadplan.ts';
import { orphanColumns } from './mappings.ts';
import { loadSql, physicalType } from './sqlgen.ts';
import { isFileId, isIdentifier, isSafeType, oneLine } from './safe.ts';
import { columnRoles, endsWithPeriod, findTableType } from './tables.ts';
import { testDataSql } from './testdata.ts';
import { LOAD_PATTERNS, SQL_DIALECTS, type Model, type Table } from './types.ts';
import { t, tx } from './i18n.ts';

/** error = the model is broken, warning = probably a mistake, info = recommendation (documentation, completeness). */
export type IssueLevel = 'error' | 'warning' | 'info';

export interface Check {
  id: string;
  level: IssueLevel;
  group: string;
  /** What the check looks for (Czech, shown in the list of checks). */
  label: string;
}

/**
 * All checks of the model. Warnings and recommendations can be switched off per model
 * (`disabled_checks` in dwh-model.yaml); errors cannot.
 */
export const CHECKS = [
  { id: 'table_code', level: 'error', group: tx('Tabulky'), label: tx('Tabulka bez kódu nebo se stejným kódem jako jiná') },
  { id: 'code_invalid', level: 'error', group: tx('Pojmenování'), label: tx('Kód, datový typ nebo ID obsahuje znaky, které nepatří do identifikátoru') },
  { id: 'table_type', level: 'error', group: tx('Tabulky'), label: tx('Neznámý typ tabulky') },
  { id: 'column_duplicate', level: 'error', group: tx('Sloupce'), label: tx('Sloupec je v tabulce vícekrát') },
  { id: 'relation_broken', level: 'error', group: tx('Vazby'), label: tx('Vazba na neexistující tabulku nebo sloupec') },
  { id: 'mapping_broken', level: 'error', group: tx('Mappingy'), label: tx('Mapping s neplatným ID, cílem, sloupcem, vzorem nebo dialektem') },
  { id: 'mapping_sql', level: 'error', group: tx('Mappingy'), label: tx('Plnicí SQL mappingu nelze vygenerovat') },

  { id: 'layer_scheme', level: 'error', group: tx('Vrstvy'), label: tx('Aktivní členění vrstev má chybu (schémata tabulek nejsou jednoznačná)') },

  { id: 'code_length', level: 'warning', group: tx('Pojmenování'), label: tx('Kód delší než povolená délka') },
  { id: 'glossary_word', level: 'warning', group: tx('Pojmenování'), label: tx('Slovo v názvu tabulky nebo sloupce není v glosáři') },
  { id: 'area_unknown', level: 'warning', group: tx('Tabulky'), label: tx('Tabulka je v neexistující oblasti') },
  { id: 'historized_missing', level: 'warning', group: tx('Tabulky'), label: tx('Historizovaná tabulka neexistuje') },
  { id: 'table_empty', level: 'warning', group: tx('Tabulky'), label: tx('Tabulka má jen technické sloupce') },
  { id: 'business_key', level: 'warning', group: tx('Tabulky'), label: tx('Tabulka se surrogate klíčem nemá business klíč') },
  { id: 'column_type', level: 'warning', group: tx('Sloupce'), label: tx('Neznámý logický datový typ') },
  { id: 'relation_type', level: 'warning', group: tx('Vazby'), label: tx('Sloupce vazby mají různé datové typy') },
  { id: 'mapping_sql_missing', level: 'warning', group: tx('Mappingy'), label: tx('Mapping nemá Source SQL') },
  { id: 'mapping_cycle', level: 'warning', group: tx('Mappingy'), label: tx('Mappingy na sobě závisejí v kruhu, pořadí plnění není jednoznačné') },
  { id: 'mapping_load', level: 'warning', group: tx('Mappingy'), label: tx('Plnění nenaplní povinný sloupec nebo má jinou slabinu') },
  { id: 'description_period', level: 'warning', group: tx('Dokumentace'), label: tx('Popis končí tečkou') },
  { id: 'test_data', level: 'warning', group: tx('Testovací data'), label: tx('Testovací data neodpovídají tabulce') },

  { id: 'description_en', level: 'info', group: tx('Dokumentace'), label: tx('Chybí anglický popis tabulky nebo sloupce') },
  { id: 'description_cz', level: 'info', group: tx('Dokumentace'), label: tx('Chybí český popis tabulky nebo sloupce') },
  { id: 'primary_key', level: 'info', group: tx('Tabulky'), label: tx('Tabulka nemá primární klíč') },
  { id: 'table_area', level: 'info', group: tx('Tabulky'), label: tx('Tabulka není v žádné oblasti') },
  { id: 'table_relations', level: 'info', group: tx('Vazby'), label: tx('Tabulka nemá žádnou vazbu') },
  { id: 'table_mapping', level: 'info', group: tx('Mappingy'), label: tx('Tabulku neplní žádný mapping') },
  { id: 'mapping_sources', level: 'info', group: tx('Mappingy'), label: tx('Mapping nemá uvedené zdroje') },
] as const satisfies readonly Check[];

export type CheckId = (typeof CHECKS)[number]['id'];

const LEVEL: Record<string, IssueLevel> = Object.fromEntries(CHECKS.map((c) => [c.id, c.level]));

export interface Issue {
  level: IssueLevel;
  /** Id of the check that raised the issue. */
  rule: CheckId;
  /** Code of the table the issue belongs to, if any. */
  table?: string;
  /** Id of the mapping the issue belongs to, if any. */
  mapping?: string;
  message: string;
  /** For `glossary_word`: the words missing in the glossary. */
  words?: string[];
  /** Codes of the columns the issue is about: of `table`, or of the target table of `mapping`. */
  columns?: string[];
  /** What to say at one of `columns` when the message lists many of them. */
  columnMessage?: string;
  /** Index of the relation of `table` the issue is about. */
  relation?: number;
  /** Property of `table` the issue is about. */
  field?: TableField;
  /** Property of each of `columns` the issue is about (a cell of the grid of columns). */
  columnField?: ColumnField;
}

export type ColumnField = 'name' | 'code' | 'type' | 'descriptionEn' | 'descriptionCz';

/** Key of a cell in `cellFindings`. */
export const cellKey = (column: string, field: ColumnField): string => `${column}\n${field}`;

export type TableField = 'name' | 'code' | 'type' | 'areas' | 'descriptionEn' | 'descriptionCz';

/** What the checks found about one thing (a column, a relation): the worst level and all messages. */
export interface Finding {
  level: IssueLevel;
  text: string;
}

const WORSE: Record<IssueLevel, number> = { error: 2, warning: 1, info: 0 };

function collect(issues: Issue[], keys: (issue: Issue) => (string | number)[], message = (i: Issue) => i.message): Map<string, Finding> {
  const result = new Map<string, Finding>();
  for (const i of issues) {
    for (const key of keys(i)) {
      const f = result.get(String(key));
      result.set(String(key), { level: f && WORSE[f.level] >= WORSE[i.level] ? f.level : i.level, text: f ? `${f.text}\n${message(i)}` : message(i) });
    }
  }
  return result;
}

/** Findings per column code, from the issues of one table or one mapping. */
export const columnFindings = (issues: Issue[]): Map<string, Finding> => collect(issues, (i) => i.columns ?? [], (i) => i.columnMessage ?? i.message);

/** Findings per cell of the grid of columns (`cellKey`), from the issues of one table. */
export const cellFindings = (issues: Issue[]): Map<string, Finding> =>
  collect(issues, (i) => (i.columnField ? (i.columns ?? []).map((c) => cellKey(c, i.columnField!)) : []), (i) => i.columnMessage ?? i.message);

/** Findings per property of a table, from the issues of one table. */
export const fieldFindings = (issues: Issue[]): Map<string, Finding> => collect(issues, (i) => (i.field ? [i.field] : []));

/** Findings per index of a relation, from the issues of one table. */
export const relationFindings = (issues: Issue[]): Map<string, Finding> => collect(issues, (i) => (i.relation === undefined ? [] : [i.relation]));

/** Layer of staging-like tables: loaded from outside, no keys or mappings expected. */
function isSourceLayer(table: Table, model: Model): boolean {
  return !!findTableType(model.standards, table.type)?.mandatoryColumns.some((c) => c.role === 'load_ts');
}

/** Checks the whole model and returns errors, warnings and recommendations for the UI. */
export function validateModel(model: Model): Issue[] {
  const issues: Issue[] = [];
  const add = (rule: CheckId, message: string, where: { table?: string; mapping?: string; words?: string[]; columns?: string[]; columnMessage?: string; relation?: number; field?: TableField; columnField?: ColumnField } = {}) =>
    issues.push({ level: LEVEL[rule], rule, message, ...where });

  const scheme = activeScheme(model);
  for (const problem of scheme ? schemeProblems(scheme, model.standards) : []) add('layer_scheme', t('Členění vrstev „{name}“: {problem}', { name: scheme!.name, problem }));

  // Descriptions of standard columns come from the table types; they are reported once, there.
  for (const type of model.standards.tableTypes) {
    const periods = type.mandatoryColumns.filter((c) => endsWithPeriod(c.descriptionEn) || endsWithPeriod(c.descriptionCz)).map((c) => c.code);
    if (periods.length) add('description_period', t('Typ tabulky „{name}“: popisy standardních sloupců končí tečkou ({p1}).', { name: type.name, p1: periods.join(', ') }));
  }

  for (const a of model.areas) {
    if (!isFileId(a.id)) add('code_invalid', t('ID oblasti „{id}“ smí obsahovat jen písmena bez diakritiky, číslice, tečku, pomlčku a podtržítko.', { id: oneLine(a.id).slice(0, 40) }));
  }

  const index = new GlossaryIndex(model.glossary);
  const naming = model.manifest.naming;
  const codes = new Map<string, number>();
  for (const t of model.tables) codes.set(t.code, (codes.get(t.code) ?? 0) + 1);
  const areaIds = new Set(model.areas.map((a) => a.id));
  const mappingTargets = new Set(model.mappings.map((m) => m.target));
  const referenced = new Set(model.tables.flatMap((t) => t.relations.map((r) => r.to)));

  for (const it of model.tables) {
    const at = { table: it.code };
    const type = findTableType(model.standards, it.type);
    if (!it.code) add('table_code', t('Tabulka „{name}“ nemá kód.', { name: it.name }), { ...at, field: 'code' });
    // Codes are written into SQL and file names as they are; anything but an identifier would become code of its own.
    const shown = (text: string) => oneLine(text).slice(0, 40);
    if (it.code && !isIdentifier(it.code)) add('code_invalid', t('Kód tabulky „{code}“ není platný identifikátor (písmena bez diakritiky, číslice a podtržítko, nezačíná číslicí).', { code: shown(it.code) }), { ...at, field: 'code' });
    for (const c of it.columns) {
      if (!isIdentifier(c.code)) add('code_invalid', t('Kód sloupce „{code}“ není platný identifikátor.', { code: shown(c.code) }), { ...at, columns: [c.code], columnField: 'code' });
      if (!isSafeType(c.type)) add('code_invalid', t('Datový typ sloupce {code} obsahuje znaky, které do typu nepatří: „{type}“.', { code: shown(c.code), type: shown(c.type) }), { ...at, columns: [c.code], columnField: 'type' });
    }
    it.relations.forEach((r, relation) => {
      const names = [r.name, ...r.columns.flatMap((rc) => [rc.from, rc.to])].filter((n): n is string => !!n && !isIdentifier(n));
      if (names.length) add('code_invalid', t('Vazba na {to}: „{name}“ není platný identifikátor.', { to: shown(r.to), name: shown(names[0]) }), { ...at, relation });
    });
    if ((codes.get(it.code) ?? 0) > 1) add('table_code', t('Kód tabulky {code} je použit vícekrát.', { code: it.code }), { ...at, field: 'code' });
    if (it.code.length > naming.maxLength) add('code_length', t('Kód {code} je delší než {maxLength} znaků.', { code: it.code, maxLength: naming.maxLength }), { ...at, field: 'code' });
    if (!type) add('table_type', t('Neznámý typ tabulky „{type}“.', { type: it.type }), { ...at, field: 'type' });
    if (!it.codeLocked) {
      const unknown = index.generate(it.name, naming).unknownWords;
      if (unknown.length) add('glossary_word', t('Název tabulky obsahuje slova mimo glosář: {p0}.', { p0: unknown.join(', ') }), { ...at, words: unknown });
    }
    for (const a of it.areas) {
      if (!areaIds.has(a)) add('area_unknown', t('Neexistující oblast „{a}“.', { a }), { ...at, field: 'areas' });
    }
    if (it.areas.length === 0) add('table_area', t('Tabulka není v žádné oblasti.'), { ...at, field: 'areas' });
    if (!it.descriptionEn?.trim()) add('description_en', t('Tabulka nemá anglický popis.'), { ...at, field: 'descriptionEn' });
    if (endsWithPeriod(it.descriptionEn)) add('description_period', t('Anglický popis tabulky končí tečkou.'), { ...at, field: 'descriptionEn' });
    if (!it.descriptionCz?.trim()) add('description_cz', t('Tabulka nemá český popis.'), { ...at, field: 'descriptionCz' });
    if (endsWithPeriod(it.descriptionCz)) add('description_period', t('Český popis tabulky končí tečkou.'), { ...at, field: 'descriptionCz' });

    const colCodes = new Set<string>();
    const noEn: string[] = [];
    const noCz: string[] = [];
    const periodsEn: string[] = [];
    const periodsCz: string[] = [];
    for (const c of it.columns) {
      if (colCodes.has(c.code)) add('column_duplicate', t('Sloupec {code} je v tabulce vícekrát.', { code: c.code }), { ...at, columns: [c.code], columnField: 'code' });
      colCodes.add(c.code);
      if (c.code.length > naming.maxLength) add('code_length', t('Kód sloupce {code} je delší než {maxLength} znaků.', { code: c.code, maxLength: naming.maxLength }), { ...at, columns: [c.code], columnField: 'code' });
      if (!physicalType('duckdb', c.type)) add('column_type', t('Sloupec {code} má neznámý datový typ „{type}“.', { code: c.code, type: c.type }), { ...at, columns: [c.code], columnField: 'type' });
      if (c.origin === 'user') {
        if (!c.codeLocked) {
          const unknown = index.generate(c.name, naming).unknownWords;
          if (unknown.length) add('glossary_word', t('Sloupec „{name}“ obsahuje slova mimo glosář: {p1}.', { name: c.name, p1: unknown.join(', ') }), { ...at, words: unknown, columns: [c.code], columnField: 'name' });
        }
        if (!c.descriptionEn?.trim()) noEn.push(c.code);
        if (!c.descriptionCz?.trim()) noCz.push(c.code);
        if (endsWithPeriod(c.descriptionEn)) periodsEn.push(c.code);
        if (endsWithPeriod(c.descriptionCz)) periodsCz.push(c.code);
      }
    }
    // One issue per table, not per column: a new table would otherwise bury everything else.
    if (noEn.length) add('description_en', t('Sloupce bez anglického popisu: {p0}.', { p0: noEn.join(', ') }), { ...at, columns: noEn, columnMessage: t('Sloupec nemá anglický popis.'), columnField: 'descriptionEn' });
    if (periodsEn.length) add('description_period', t('Anglické popisy sloupců končí tečkou: {p0}.', { p0: periodsEn.join(', ') }), { ...at, columns: periodsEn, columnMessage: t('Popis končí tečkou.'), columnField: 'descriptionEn' });
    if (periodsCz.length) add('description_period', t('České popisy sloupců končí tečkou: {p0}.', { p0: periodsCz.join(', ') }), { ...at, columns: periodsCz, columnMessage: t('Popis končí tečkou.'), columnField: 'descriptionCz' });
    if (noCz.length) add('description_cz', t('Sloupce bez českého popisu: {p0}.', { p0: noCz.join(', ') }), { ...at, columns: noCz, columnMessage: t('Sloupec nemá český popis.'), columnField: 'descriptionCz' });

    if (type) {
      const source = isSourceLayer(it, model);
      const roleOf = columnRoles(it, model);
      // Technical = keys and columns filled by their role; a code/name column of a reference table is not.
      const technical = (c: Table['columns'][number]) => c.origin === 'standard' && (c.pk || (roleOf.has(c.code) && roleOf.get(c.code) !== 'business_key'));
      if (it.columns.every(technical)) add('table_empty', t('Tabulka má jen technické sloupce (klíč, auditní sloupce).'), at);
      if (!it.columns.some((c) => c.pk) && !source) add('primary_key', t('Tabulka nemá primární klíč.'), at);
      const roles = [...roleOf.values()];
      if (roles.includes('surrogate_key') && !roles.includes('business_key') && !it.columns.some((c) => c.bk)) {
        add('business_key', t('Tabulka nemá business klíč (sloupec označený BK); merge a SCD2 podle něj párují řádky.'), at);
      }
      if (!source && !mappingTargets.has(it.code)) add('table_mapping', t('Tabulku neplní žádný mapping.'), at);
      if (!source && it.relations.length === 0 && !referenced.has(it.code)) add('table_relations', t('Tabulka nemá žádnou vazbu na jinou tabulku.'), at);
    }

    for (const [relation, r] of it.relations.entries()) {
      const parent = model.tables.find((p) => p.code === r.to);
      if (!parent) {
        add('relation_broken', t('Vazba odkazuje na neexistující tabulku {to}.', { to: r.to }), { ...at, relation });
        continue;
      }
      for (const rc of r.columns) {
        const from = it.columns.find((c) => c.code === rc.from);
        const to = parent.columns.find((c) => c.code === rc.to);
        if (!from) add('relation_broken', `Vazba na ${r.to}: sloupec ${rc.from} v tabulce neexistuje.`, { ...at, relation });
        if (!to) add('relation_broken', t('Vazba na {to}: sloupec {to1} v cílové tabulce neexistuje.', { to: r.to, to1: rc.to }), { ...at, relation, columns: from ? [rc.from] : [] });
        if (from && to && from.type.replace(/\s/g, '').toLowerCase() !== to.type.replace(/\s/g, '').toLowerCase()) {
          add('relation_type', `Vazba na ${r.to}: ${rc.from} je ${from.type}, ale ${parent.code}.${rc.to} je ${to.type}.`, { ...at, relation, columns: [rc.from] });
        }
      }
    }

    if (it.historizedTable && !model.tables.some((h) => h.code === it.historizedTable)) {
      add('historized_missing', t('Historizovaná tabulka {historizedTable} neexistuje.', { historizedTable: it.historizedTable }), at);
    }
  }

  const mappingIds = new Map<string, number>();
  for (const mp of model.mappings) mappingIds.set(mp.id, (mappingIds.get(mp.id) ?? 0) + 1);
  for (const mp of model.mappings) {
    const at = { mapping: mp.id };
    if (!mp.id) add('mapping_broken', t('Mapping na tabulku {target} nemá ID.', { target: mp.target }), at);
    else if (!isFileId(mp.id)) add('code_invalid', t('ID mappingu „{id}“ smí obsahovat jen písmena bez diakritiky, číslice, tečku, pomlčku a podtržítko.', { id: oneLine(mp.id).slice(0, 40) }), at);
    if ((mappingIds.get(mp.id) ?? 0) > 1) add('mapping_broken', t('ID mappingu {id} je použito vícekrát.', { id: mp.id }), at);
    if (!LOAD_PATTERNS.some((p) => p.id === mp.pattern)) add('mapping_broken', t('Neznámý vzor plnění „{pattern}“.', { pattern: mp.pattern }), at);
    if (mp.dialect && !SQL_DIALECTS.some((d) => d.id === mp.dialect)) add('mapping_broken', t('Neznámý SQL dialekt „{dialect}“.', { dialect: mp.dialect }), at);
    if (!mp.sourceSql.trim()) add('mapping_sql_missing', t('Chybí Source SQL.'), at);
    if (mp.sources.length === 0) add('mapping_sources', t('Mapping nemá uvedené zdroje.'), at);

    const target = model.tables.find((t) => t.code === mp.target);
    if (!target) {
      add('mapping_broken', t('Cílová tabulka {p0} neexistuje.', { p0: mp.target || t('(nezadána)') }), at);
      continue;
    }
    for (const c of orphanColumns(mp, target)) add('mapping_broken', t('Sloupec {target} v cílové tabulce {code} neexistuje.', { target: c.target, code: target.code }), at);
    const seen = new Set<string>();
    for (const c of mp.columns) {
      if (seen.has(c.target)) add('mapping_broken', t('Sloupec {target} je namapován vícekrát.', { target: c.target }), { ...at, columns: [c.target] });
      seen.add(c.target);
    }
    // Whatever stops or weakens the generated load SQL (missing key, columns without a value…).
    if (mp.sourceSql.trim()) {
      for (const p of loadSql(mp, model).problems) add(p.level === 'error' ? 'mapping_sql' : 'mapping_load', p.message, { ...at, ...(p.columns ? { columns: p.columns } : {}) });
    }
  }

  for (const c of loadPlan(model).cycles) {
    add('mapping_cycle', t('Čte tabulku, kterou plní {mapping}, ale ten se spouští až po něm, protože na sobě mappingy závisejí v kruhu.', { mapping: c.mapping }), { mapping: c.before });
  }

  for (const d of model.testData) {
    const table = model.tables.find((t) => t.code === d.table);
    if (!table) {
      add('test_data', t('Testovací data jsou pro neexistující tabulku {table}.', { table: d.table }));
      continue;
    }
    for (const p of testDataSql(table, model, d.csv).problems) add('test_data', t('Testovací data: {message}', { message: p.message }), { table: table.code });
  }

  const disabled = new Set(model.manifest.disabledChecks ?? []);
  return disabled.size ? issues.filter((i) => i.level === 'error' || !disabled.has(i.rule)) : issues;
}

/** Number of issues per level. */
export function countIssues(issues: Issue[]): Record<IssueLevel, number> {
  const counts: Record<IssueLevel, number> = { error: 0, warning: 0, info: 0 };
  for (const i of issues) counts[i.level]++;
  return counts;
}
