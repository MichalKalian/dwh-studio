import { describe, expect, it } from 'vitest';
import { gitBranch, parseGitHead, parseGitRemote, pullRequestUrl } from './git.ts';
import { diffHunks, diffLines, diffStats } from './diff.ts';
import { createCoreExample as createExampleModel } from './example.ts';
import { saveTableType } from './rebuild.ts';
import { normalizeText, searchModel } from './search.ts';
import { applyRenames, detectRenames, mergeRenames, pendingSqlChanges, renameLabel, rewriteSourceSql, scanSql, type Rename } from './sqlrewrite.ts';
import { createContext, findTableType, updateTableHeader } from './tables.ts';
import { defaultModel } from './testing.ts';
import type { Model } from './types.ts';
import { fileChanges, serializeModel } from './yamlio.ts';

function exampleModel(): Model {
  const files = serializeModel(defaultModel());
  return createExampleModel({ tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] });
}

describe('line diff', () => {
  const show = (before: string, after: string) => diffLines(before, after).map((l) => `${l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '}${l.text}`);

  it('finds added, removed and changed lines', () => {
    expect(show('a\nb\nc\n', 'a\nx\nc\nd\n')).toEqual([' a', '-b', '+x', ' c', '+d']);
    expect(show('', 'a\nb')).toEqual(['+a', '+b']);
    expect(show('a\nb\n', '')).toEqual(['-a', '-b']);
    expect(show('same\n', 'same\n')).toEqual([' same']);
    expect(show('a\nb\nc\nd', 'b\nd\ne')).toEqual(['-a', ' b', '-c', ' d', '+e']);
    expect(diffStats(diffLines('a\nb\nc', 'a\nx\ny\nc'))).toEqual({ added: 2, removed: 1 });
  });

  it('cuts the diff into hunks with context', () => {
    const before = Array.from({ length: 30 }, (_, i) => `line ${i}`);
    const after = before.map((l, i) => (i === 5 ? 'changed 5' : i === 25 ? 'changed 25' : l));
    const hunks = diffHunks(diffLines(before.join('\n'), after.join('\n')), 2);
    expect(hunks).toHaveLength(2);
    expect(hunks[0].map((l) => l.text)).toEqual(['line 3', 'line 4', 'line 5', 'changed 5', 'line 6', 'line 7']);
    expect(diffHunks(diffLines('a', 'a'))).toEqual([]);
  });

  it('lists what saving would change', () => {
    const model = exampleModel();
    const saved = serializeModel(model, model.manifest.savedWith);
    expect(fileChanges(model, saved)).toEqual([]);
    const cust = model.tables.find((t) => t.code === 'CUST')!;
    const changed = {
      ...model,
      tables: model.tables.filter((t) => t.code !== 'PROD').map((t) => (t === cust ? { ...t, descriptionCz: 'Klienti.' } : t)),
      testData: [...model.testData, { table: 'CUST', csv: 'CUST_NUM\n1\n' }],
    };
    const changes = fileChanges(changed, saved);
    expect(changes.map((c) => `${c.status} ${c.path}`)).toEqual(['modified tables/CUST.yaml', 'deleted tables/PROD.yaml', 'added testdata/CUST.csv']);
    expect(diffStats(diffLines(changes[0].before, changes[0].after))).toEqual({ added: 1, removed: 1 });
  });
});

describe('search', () => {
  const model = exampleModel();
  const views = [{ id: 'diagram', label: 'Diagram' }, { id: 'glossary', label: 'Glosář' }];
  const titles = (q: string, limit = 5) => searchModel(model, q, views, limit).map((h) => `${h.kind}:${h.title}`);

  it('ranks exact codes first and finds by name, without diacritics', () => {
    expect(titles('cust')[0]).toBe('table:CUST');
    expect(titles('cust', 4).sort()).toEqual(['table:CUST', 'table:CUST_H', 'table:D_CUST', 'table:STG_CUST']);
    expect(titles('customer', 50)).toContain('term:Customer');
    expect(titles('account balance')[0]).toBe('table:F_ACC_BAL');
    expect(titles('zakaznik')).toContain('area:Zákazník');
    expect(titles('glosar')).toEqual(['view:Glosář']);
    expect(normalizeText('Číselníky')).toBe('ciselniky');
  });

  it('finds columns, mappings and glossary terms and tells where to go', () => {
    expect(searchModel(model, 'iban', views)[0]).toMatchObject({ kind: 'column', title: 'ACC.IBAN', table: 'ACC' });
    expect(searchModel(model, 'merge', views)[0]).toMatchObject({ kind: 'mapping', title: 'CORE_CUST_MERGE', target: 'CORE_CUST_MERGE' });
    expect(searchModel(model, 'premium', views).some((h) => h.kind === 'term')).toBe(true);
    // Every word has to match; audit columns are not listed for each table.
    expect(titles('cust iban')).toEqual([]);
    expect(searchModel(model, 'ins_ts', views, 100).filter((h) => h.kind === 'column')).toEqual([]);
    expect(searchModel(model, 'zzz', views)).toEqual([]);
    expect(titles(' ')).toEqual(['view:Diagram', 'view:Glosář']);
  });
});

describe('rewriting Source SQL after renames', () => {
  const model = exampleModel();
  const std = { standards: model.standards };
  const table = (from: string, to: string): Rename => ({ kind: 'table', from, to });
  const column = (t: string, from: string, to: string): Rename => ({ kind: 'column', table: t, from, to });

  it('splits SQL into code and protected parts', () => {
    expect(scanSql(`SELECT 'it''s' AS "My Col", x -- note 'q'\n/* c */ FROM t`).map((p) => `${p.code ? 'C' : 'P'}:${p.text}`)).toEqual([
      'C:SELECT ',
      "P:'it''s'",
      'C: AS ',
      'P:"My Col"',
      'C:, x ',
      "P:-- note 'q'",
      'C:\n',
      'P:/* c */',
      'C: FROM t',
    ]);
  });

  it('renames a table as a table, not as a column, a literal or a part of a longer name', () => {
    const sql = "SELECT CUST.EMAIL, X.CUST, 'CUST' AS T, CUST_NUM -- CUST\nFROM CORE.CUST\nJOIN cust C2 ON 1 = 1 JOIN STG.STG_CUST S ON 1 = 1";
    expect(rewriteSourceSql(sql, [table('CUST', 'CLNT')], std)).toBe(
      "SELECT CLNT.EMAIL, X.CUST, 'CUST' AS T, CUST_NUM -- CUST\nFROM CORE.CLNT\nJOIN CLNT C2 ON 1 = 1 JOIN STG.STG_CUST S ON 1 = 1",
    );
  });

  it('renames a column only where it is qualified by the table or its alias', () => {
    const sql = 'SELECT S.EMAIL, C.EMAIL, EMAIL, STG_CUST.EMAIL, LOWER(S . EMAIL) AS EMAIL, S.EMAIL_2\nFROM STG.STG_CUST AS S\nLEFT JOIN CORE.CUST C ON C.CUST_NUM = S.CUST_NUM';
    expect(rewriteSourceSql(sql, [column('STG_CUST', 'EMAIL', 'EMAIL_ADDR')], std)).toBe(
      'SELECT S.EMAIL_ADDR, C.EMAIL, EMAIL, STG_CUST.EMAIL_ADDR, LOWER(S . EMAIL_ADDR) AS EMAIL, S.EMAIL_2\nFROM STG.STG_CUST AS S\nLEFT JOIN CORE.CUST C ON C.CUST_NUM = S.CUST_NUM',
    );
    // A table renamed together with its column: the alias is found under the new name.
    expect(rewriteSourceSql('SELECT S.EMAIL FROM STG.STG_CUST S', [table('STG_CUST', 'STG_CLNT'), column('STG_CLNT', 'EMAIL', 'MAIL')], std)).toBe(
      'SELECT S.MAIL FROM STG.STG_CLNT S',
    );
    expect(rewriteSourceSql('SELECT 1', [], std)).toBe('SELECT 1');
  });

  it('detects renames and folds the steps of typing into one', () => {
    const ctx = createContext(model);
    const cust = model.tables.find((t) => t.code === 'CUST')!;
    const stage = model.tables.find((t) => t.code === 'STG_CUST')!;
    const renamed = updateTableHeader(cust, { name: 'Client' }, ctx);
    const stage2 = { ...stage, columns: stage.columns.map((c) => (c.code === 'EMAIL' ? { ...c, code: 'EMAIL_ADDR' } : c)) };
    const after = model.tables.map((t) => (t === cust ? renamed : t === stage ? stage2 : t));
    const found = detectRenames(model.tables, after);
    expect(found.map(renameLabel)).toEqual(['CUST → CLNT', 'CLNT.CUST_KEY → CLNT_KEY', 'STG_CUST.EMAIL → EMAIL_ADDR']);
    expect(detectRenames(model.tables, model.tables)).toEqual([]);

    let pending: Rename[] = [];
    for (const step of [table('CUST', 'CUS'), column('CUS', 'A', 'B'), table('CUS', 'CL'), table('CL', 'CLNT'), column('CLNT', 'B', 'C')]) pending = mergeRenames(pending, [step]);
    expect(pending.map(renameLabel)).toEqual(['CUST → CLNT', 'CLNT.A → C']);
    // Back to the original names: nothing is pending.
    expect(mergeRenames(pending, [table('CLNT', 'CUST'), column('CUST', 'C', 'A')])).toEqual([]);
    expect(mergeRenames(pending, [])).toBe(pending);
  });

  it('previews and applies the changes to the mappings', () => {
    const renames = [table('CUST', 'CLNT'), column('STG_CUST', 'EMAIL', 'EMAIL_ADDR')];
    const changes = pendingSqlChanges(model, renames);
    expect(changes.map((c) => c.mapping.id)).toEqual(['CORE_CUST_MERGE', 'HIST_CUST_H_SCD2', 'MART_D_CUST_SCD2']);
    expect(changes[0].after).toContain('LOWER(S.EMAIL_ADDR) AS EMAIL,');
    expect(changes[1].after).toContain('FROM CORE.CLNT C');
    const applied = applyRenames(model, renames);
    expect(applied.mappings.map((m) => m.sourceSql)).toEqual(changes.map((c) => c.after));
    expect(pendingSqlChanges(applied, renames)).toEqual([]);
    expect(applyRenames(model, [table('NOPE', 'X')])).toBe(model);
  });

  it('covers the renames a changed table type causes', () => {
    const domain = findTableType(model.standards, 'domain')!;
    const changed = { ...domain, mandatoryColumns: domain.mandatoryColumns.map((c) => (c.role === 'surrogate_key' ? { ...c, code: '{base_code}_ID' } : c.code === 'DEL_FLG' ? { ...c, code: 'DELETED_FLG' } : c)) };
    const next = saveTableType(model, changed);
    const renames = detectRenames(model.tables, next.tables);
    expect(renames.map(renameLabel)).toEqual(expect.arrayContaining(['CUST.CUST_KEY → CUST_ID', 'CUST.DEL_FLG → DELETED_FLG', 'ACC.CUST_KEY → CUST_ID']));
    const fixed = applyRenames(next, renames);
    const hist = fixed.mappings.find((m) => m.target === 'CUST_H')!.sourceSql;
    expect(hist).toContain('  C.CUST_ID,\n');
    expect(hist).toContain('WHERE C.DELETED_FLG = FALSE');
    // The query now returns CUST_ID instead of CUST_KEY, so the expression reading that output follows.
    const histMapping = (m: typeof model) => m.mappings.find((x) => x.target === 'CUST_H')!;
    const reads = (m: typeof model, output: string) => histMapping(m).columns.filter((c) => c.expression === `SRC.${output}`).length;
    expect([reads(next, 'CUST_KEY'), reads(next, 'CUST_ID')]).toEqual([1, 0]);
    expect([reads(fixed, 'CUST_KEY'), reads(fixed, 'CUST_ID')]).toEqual([0, 1]);
    expect(pendingSqlChanges(next, renames).find((c) => c.mapping.target === 'CUST_H')!.expressions).toEqual([expect.objectContaining({ before: 'SRC.CUST_KEY', after: 'SRC.CUST_ID' })]);
    // An output with an alias keeps its name; nothing but the SQL changes.
    expect(pendingSqlChanges(model, [column('STG_CUST', 'EMAIL', 'EMAIL_ADDR')])[0].expressions).toEqual([]);
  });
});

describe('git branch of the model folder', () => {
  it('reads the branch from .git/HEAD', async () => {
    expect(parseGitHead('ref: refs/heads/main\n')).toBe('main');
    expect(parseGitHead('ref: refs/heads/feature/new-mart\n')).toBe('feature/new-mart');
    expect(parseGitHead('0f6a5cf2b1c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8\n')).toBe('0f6a5cf (bez větve)');
    // A worktree has a `.git` file pointing elsewhere; a folder without git has nothing.
    expect(parseGitHead('gitdir: ../.git/worktrees/x')).toBeUndefined();
    expect(parseGitHead(undefined)).toBeUndefined();
    const storage = (head?: string) => ({ label: 't', read: async (path: string) => (path === '.git/HEAD' ? head : undefined), write: async () => {}, remove: async () => {}, list: async () => [] });
    expect(await gitBranch(storage('ref: refs/heads/dev\n'))).toBe('dev');
    expect(await gitBranch(storage())).toBeUndefined();
    expect(await gitBranch({ ...storage(), read: async () => Promise.reject(new Error('no access')) })).toBeUndefined();
  });
});

describe('pull request for the branch of the model folder', () => {
  it('reads the remote of the folder from the git config', () => {
    const config = '[core]\n\tbare = false\n[remote "upstream"]\n\turl = https://example.com/x.git\n[remote "origin"]\n\turl = git@github.com:acme/dwh-model.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "main"]\n\tremote = origin\n';
    expect(parseGitRemote(config)).toBe('git@github.com:acme/dwh-model.git');
    expect(parseGitRemote('[remote "upstream"]\n  url = https://example.com/x.git\n')).toBe('https://example.com/x.git');
    expect(parseGitRemote('[core]\n')).toBeUndefined();
    expect(parseGitRemote(undefined)).toBeUndefined();
  });

  it('gives the page that creates a pull request on GitHub and Azure DevOps', () => {
    const github = 'https://github.com/acme/dwh-model/compare/feature/new-mart?expand=1';
    for (const remote of ['https://github.com/acme/dwh-model.git', 'https://github.com/acme/dwh-model', 'git@github.com:acme/dwh-model.git', 'ssh://git@github.com/acme/dwh-model.git', 'https://user@github.com/acme/dwh-model.git']) {
      expect(pullRequestUrl(remote, 'feature/new-mart'), remote).toBe(github);
    }
    const azure = 'https://dev.azure.com/acme/Data%20Platform/_git/dwh-model/pullrequestcreate?sourceRef=feature%2Fnew-mart';
    for (const remote of ['https://dev.azure.com/acme/Data%20Platform/_git/dwh-model', 'https://acme@dev.azure.com/acme/Data%20Platform/_git/dwh-model', 'git@ssh.dev.azure.com:v3/acme/Data%20Platform/dwh-model']) {
      expect(pullRequestUrl(remote, 'feature/new-mart'), remote).toBe(azure);
    }
    expect(pullRequestUrl('https://acme.visualstudio.com/DefaultCollection/Data/_git/dwh-model', 'fix')).toBe('https://acme.visualstudio.com/Data/_git/dwh-model/pullrequestcreate?sourceRef=fix');
    expect(pullRequestUrl('https://acme.visualstudio.com/_git/dwh-model', 'fix')).toBe('https://acme.visualstudio.com/dwh-model/_git/dwh-model/pullrequestcreate?sourceRef=fix');
    // Another host, no remote, or a detached HEAD: nothing to offer.
    expect(pullRequestUrl('https://gitlab.com/acme/dwh-model.git', 'main')).toBeUndefined();
    expect(pullRequestUrl(undefined, 'main')).toBeUndefined();
    expect(pullRequestUrl('git@github.com:acme/dwh-model.git', '0f6a5cf (bez větve)')).toBeUndefined();
  });
});
