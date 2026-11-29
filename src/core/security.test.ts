import { describe, expect, it } from 'vitest';
import { modelDocHtml, columnsCsv, tablesCsv, docDiagram } from './docs.ts';
import { diagramSvg } from './diagramsvg.ts';
import { airflowDag, loadPlan } from './loadplan.ts';
import { migrationSql } from './migration.ts';
import { generatedSqlFiles } from './outputs.ts';
import { modelDdl, modelLoadSql, tableScript } from './sqlgen.ts';
import { scanSql } from './sqlrewrite.ts';
import { exampleModel, hostileTexts } from './testing.ts';
import { SQL_DIALECTS, type Model } from './types.ts';
import { validateModel } from './validate.ts';
import { checkForUpdate } from './version.ts';
import { fromYaml, serializeModel } from './yamlio.ts';

/**
 * A model written by an attacker (a repository someone sends, a pull request): every text of it
 * tries to break out of where the application puts it — HTML of the documentation, SVG, SQL
 * comments and identifiers, the generated Airflow DAG, CSV for a spreadsheet.
 */
const example = exampleModel;

/** Codes and ids are hostile as well: they end up in SQL as identifiers and in file names. */
function hostileNames(): Model {
  const m = example();
  const bad = (code: string) => `${code} (X INT);\nDROP TABLE PWNED_ID; --`;
  return {
    ...m,
    manifest: { ...m.manifest, sqlDialect: '../../outside' as never },
    tables: m.tables.map((t, i) => ({
      ...t,
      code: i % 2 ? bad(t.code) : t.code,
      // Every other table is hostile, the rest stays clean: the clean ones must still be generated.
      columns: t.columns.map((c, j) => ({ ...c, code: i % 2 && j === 1 ? bad(c.code) : c.code, type: i % 4 === 1 && j === 2 ? 'bigint); DROP TABLE PWNED_TYPE; --' : c.type })),
      relations: t.relations.map((r) => ({ ...r, columns: r.columns.map((rc) => ({ from: rc.from, to: i % 2 ? bad(rc.to) : rc.to })) })),
    })),
    mappings: m.mappings.map((x, i) => ({ ...x, id: i % 2 ? `../../${x.id}\nimport os; os.system("PWNED_PY")` : x.id })),
  };
}

/** What a database would run: the SQL without comments and string literals. */
const codeOf = (sql: string) => scanSql(sql).filter((p) => p.code).map((p) => p.text).join(' ');

describe('a hostile model cannot break out of what the application generates', () => {
  it('keeps the documentation free of injected markup', () => {
    for (const model of [hostileTexts(), hostileNames()]) {
      for (const options of [{ sql: true, glossary: true, draft: true }, { sql: false }]) {
        const html = modelDocHtml(model, options);
        expect(html).not.toContain('<img src=x');
        expect(html).not.toMatch(/<script>window/);
        expect(html.split('<script').length - 1).toBe(1);
        expect(html).not.toMatch(/" onmouseover="/);
        expect(html).not.toContain('url(https://evil.example');
      }
      const svg = diagramSvg(model, docDiagram(model));
      expect(svg).not.toContain('<img src=x');
      expect(svg).not.toContain('<script');
      expect(svg).not.toMatch(/" onmouseover="/);
    }
  });

  it('keeps hostile texts inside SQL comments and strings, in every dialect', () => {
    const model = hostileTexts();
    for (const { id: dialect } of SQL_DIALECTS) {
      const sqls = [
        modelDdl(model, dialect, { schemas: true, foreignKeys: true, comments: 'en' }).sql,
        modelDdl(model, dialect, { comments: 'cz' }).sql,
        modelLoadSql(model, { dialect }).sql,
        ...model.tables.map((t) => tableScript(t, model, dialect, { foreignKeys: true, comments: 'en' }).sql),
        migrationSql(example(), model, dialect, { drops: true }).sql,
        migrationSql(model, example(), dialect, {}).sql,
        ...Object.values(generatedSqlFiles(model, dialect, { comments: 'en' })).filter((f) => !f.trimStart().startsWith('"""') && !f.trimStart().startsWith('{')),
      ];
      for (const sql of sqls) expect(codeOf(sql), dialect).not.toMatch(/PWNED|window\.__xss/);
    }
  });

  it('does not generate SQL from codes that are not identifiers, and says so', () => {
    const model = hostileNames();
    const rules = new Set(validateModel(model).filter((i) => i.level === 'error').map((i) => i.rule));
    expect(rules.has('code_invalid')).toBe(true);
    for (const { id: dialect } of SQL_DIALECTS) {
      const sqls = [
        modelDdl(model, dialect, { schemas: true, foreignKeys: true, comments: 'en' }).sql,
        modelLoadSql(model, { dialect }).sql,
        ...model.tables.map((t) => tableScript(t, model, dialect, { foreignKeys: true }).sql),
        migrationSql(example(), model, dialect, { drops: true }).sql,
        migrationSql(model, example(), dialect, { drops: true }).sql,
      ];
      for (const sql of sqls) expect(codeOf(sql), dialect).not.toMatch(/PWNED/);
    }
  });

  it('writes generated files only under generated/<dialect>/ and with plain names', () => {
    const model = hostileNames();
    const files = Object.keys(generatedSqlFiles({ ...model, manifest: { ...model.manifest, sqlDialect: 'snowflake' } }, 'snowflake', {}));
    expect(files.length).toBeGreaterThan(5);
    for (const path of files) expect(path).toMatch(/^generated\/snowflake\/(ddl|load|tests|orchestration)\/[A-Za-z0-9_.-]+$/);
    for (const path of Object.keys(serializeModel(hostileNames()))) {
      expect(path, path).toMatch(/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_][A-Za-z0-9_.-]*)?$/);
      expect(path.split('/').some((part) => part.includes('..'))).toBe(false);
      expect(path.split('/').length, path).toBeLessThanOrEqual(2);
    }
  });

  it('keeps hostile ids and names inside strings and comments of the Airflow DAG', () => {
    for (const model of [hostileTexts(), hostileNames()]) {
      const dag = airflowDag(loadPlan(model), model, 'snowflake');
      const body = dag.slice(dag.indexOf('"""', 3) + 3);
      for (const line of body.split('\n')) {
        // Whatever the model says may only appear inside a tuple of STEPS or after a # on that line.
        if (/PWNED|__xss|os\.system/.test(line)) expect(line).toMatch(/^ {4}\(".*\),  # stage \d+: /);
      }
      expect(dag.slice(0, dag.indexOf('"""', 3)).split('"""').length).toBe(2);
    }
  });

  it('does not let a cell of the CSV export start a formula', () => {
    const m = example();
    const model = { ...m, tables: m.tables.map((t) => ({ ...t, name: '=HYPERLINK("https://evil.example","x")', descriptionEn: '+1+cmd|\' /C calc\'!A0', descriptionCz: '@SUM(1)', columns: t.columns.map((c) => ({ ...c, descriptionEn: '-2+3', name: '\t=1+1' })) })) };
    for (const csv of [columnsCsv(model), tablesCsv(model)]) {
      for (const line of csv.split('\r\n')) for (const cell of line.split(';')) expect(cell.replace(/^"/, ''), cell).not.toMatch(/^[=+@\t\r]|^-\d/);
    }
  });

  it('takes only a link to the repository on github.com from the answer of the release check', async () => {
    const answer = (html_url: unknown) => (async () => new Response(JSON.stringify({ tag_name: 'v99.0.0', name: 'x'.repeat(5000), body: 'y'.repeat(50000), html_url }))) as typeof fetch;
    const fallback = 'https://github.com/MichalKalian/dwh-studio/releases/latest';
    for (const hostile of ['javascript:alert(1)', 'https://evil.example/', 'https://github.com.evil.example/MichalKalian/dwh-studio/', 'https://github.com/someone-else/repo/releases/1', 42, null]) {
      expect((await checkForUpdate('0.1.0', answer(hostile)))?.url, String(hostile)).toBe(fallback);
    }
    const release = await checkForUpdate('0.1.0', answer('https://github.com/MichalKalian/dwh-studio/releases/tag/v99.0.0'));
    expect(release).toMatchObject({ url: 'https://github.com/MichalKalian/dwh-studio/releases/tag/v99.0.0' });
    expect(release!.name.length).toBeLessThanOrEqual(200);
    expect(release!.notes.length).toBeLessThanOrEqual(20000);
  });

  it('does not let YAML keys reach the prototype of an object', () => {
    const parsed = fromYaml<Record<string, unknown>>('__proto__:\n  polluted: yes\nconstructor:\n  prototype:\n    polluted: yes\nname: x\n');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((parsed as { polluted?: unknown }).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
  });
});
