import { describe, expect, it } from 'vitest';
import { createCoreExample as createExampleModel } from './example.ts';
import { cleanTableType, deleteTableType, newTableType, regenerateModel, saveTableType, typeDeletionBlock, typeProblems } from './rebuild.ts';
import { loadSql, tableDdl } from './sqlgen.ts';
import { findTableType } from './tables.ts';
import { defaultModel } from './testing.ts';
import type { Model, TableType } from './types.ts';
import { validateModel } from './validate.ts';
import { serializeModel } from './yamlio.ts';

function exampleModel(): Model {
  const files = serializeModel(defaultModel());
  return createExampleModel({ tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] });
}

const typeOf = (model: Model, id: string) => findTableType(model.standards, id)!;
const table = (model: Model, code: string) => model.tables.find((t) => t.code === code)!;
const codes = (model: Model, code: string) => table(model, code).columns.map((c) => c.code);
const errors = (model: Model) => validateModel(model).filter((i) => i.level === 'error');

describe('editing table types', () => {
  const model = exampleModel();

  it('is a no-op when the type is saved unchanged', () => {
    const same = saveTableType(model, typeOf(model, 'domain'));
    expect(serializeModel(same)).toEqual(serializeModel(model));
    expect(serializeModel(regenerateModel(model, model, 'all'))).toEqual(serializeModel(model));
  });

  it('adds, renames and removes mandatory columns in the tables of the type', () => {
    const domain = typeOf(model, 'domain');
    const changed: TableType = {
      ...domain,
      mandatoryColumns: [
        ...domain.mandatoryColumns.filter((c) => c.code !== 'DEL_FLG').map((c) => (c.code === 'BATCH_ID' ? { ...c, code: 'LOAD_BATCH_ID' } : c)),
        { name: 'Record Source', code: 'REC_SRC', type: 'string(50)', nullable: true, position: 'end' as const, descriptionCz: 'Zdroj záznamu.' },
      ],
    };
    const next = saveTableType(model, changed);
    expect(codes(next, 'CUST').slice(-5)).toEqual(['SRC_SYS_CD', 'INS_TS', 'UPD_TS', 'LOAD_BATCH_ID', 'REC_SRC']);
    expect(table(next, 'CUST').columns.at(-1)).toMatchObject({ origin: 'standard', nullable: true, descriptionCz: 'Zdroj záznamu.' });
    // User columns stay where they were; other types are untouched.
    expect(codes(next, 'CUST').slice(0, 3)).toEqual(['CUST_KEY', 'CUST_NUM', 'FRST_NM']);
    expect(codes(next, 'STG_CUST')).toEqual(codes(model, 'STG_CUST'));
    expect(codes(next, 'CUST_H')).toEqual(codes(model, 'CUST_H'));
    expect(errors(next)).toEqual([]);
    // The renamed role column is still filled by the load pattern.
    expect(loadSql(next.mappings.find((m) => m.target === 'CUST')!, next).sql).toContain('LOAD_BATCH_ID = {{BATCH_ID}}');
  });

  it('renames the surrogate key everywhere it is referenced', () => {
    const domain = typeOf(model, 'domain');
    const changed = { ...domain, mandatoryColumns: domain.mandatoryColumns.map((c) => (c.role === 'surrogate_key' ? { ...c, name: '{name} Id', code: '{base_code}_ID' } : c)) };
    const next = saveTableType(model, changed);
    expect(codes(next, 'CUST')[0]).toBe('CUST_ID');
    // Foreign key in the child table and its relation follow.
    expect(codes(next, 'ACC')).toContain('CUST_ID');
    expect(table(next, 'ACC').relations.find((r) => r.to === 'CUST')!.columns).toEqual([{ from: 'CUST_ID', to: 'CUST_ID' }]);
    // The history table still takes its key from the template of its own type.
    expect(codes(next, 'CUST_H')[0]).toBe('CUST_KEY');
    // A mapping that fills the key column of a child follows the rename; the hand-written SQL does not.
    expect(errors(next).map((e) => e.message)).toEqual([]);
    expect(tableDdl(table(next, 'CUST'), next, 'postgres').sql).toContain('CONSTRAINT CUST_PK PRIMARY KEY (CUST_ID)');
  });

  it('applies a new prefix, suffix and layer to tables, mappings, diagrams and test data', () => {
    const withDiagram = { ...model, diagrams: [{ id: 'all', nodes: [{ table: 'REF_CNTRY', x: 1, y: 2 }, { table: 'CUST_H', x: 3, y: 4 }] }] };
    const reference = { ...typeOf(model, 'reference'), codePrefix: 'CL_', layer: 'MART' };
    let next = saveTableType(withDiagram, reference);
    expect(next.tables.filter((t) => t.type === 'reference').map((t) => t.code)).toEqual(['CL_ACC_TP', 'CL_CCY', 'CL_CNTRY', 'CL_CUST_SGMT']);
    expect(codes(next, 'CL_CNTRY').slice(0, 3)).toEqual(['CNTRY_KEY', 'CNTRY_CD', 'CNTRY_NM']);
    expect(table(next, 'CUST').relations.map((r) => r.to)).toEqual(['CL_CNTRY', 'CL_CUST_SGMT']);
    expect(next.diagrams[0].nodes.map((n) => n.table)).toEqual(['CL_CNTRY', 'CUST_H']);
    expect(next.testData.map((d) => d.table)).toEqual(['CL_CNTRY', 'CL_CUST_SGMT', 'STG_CUST']);
    expect(next.mappings.find((m) => m.target === 'CUST')!.sources.map((s) => s.table)).toEqual(['STG_CUST', 'CL_CNTRY']);
    expect(tableDdl(table(next, 'CL_CNTRY'), next, 'postgres').sql).toContain('CREATE TABLE MART.CL_CNTRY (');
    // Nothing outside the type was renamed, and the glossary was not consulted.
    expect(next.tables.filter((t) => t.type !== 'reference').map((t) => t.code)).toEqual(model.tables.filter((t) => t.type !== 'reference').map((t) => t.code));
    expect(errors(next)).toEqual([]);

    // The suffix of the history type renames the generated history tables and their mappings.
    next = saveTableType(next, { ...typeOf(next, 'historized'), codeSuffix: '_HIST' });
    expect(next.tables.filter((t) => t.type === 'historized').map((t) => t.code)).toEqual(['ACC_HIST', 'CUST_HIST']);
    expect(table(next, 'CUST').historizedTable).toBe('CUST_HIST');
    expect(next.mappings.map((m) => m.id)).toContain('HIST_CUST_HIST_SCD2');
    expect(next.diagrams[0].nodes.map((n) => n.table)).toEqual(['CL_CNTRY', 'CUST_HIST']);
    expect(errors(next)).toEqual([]);
  });

  it('adds a new type and guards deletion', () => {
    const draft = newTableType(model, typeOf(model, 'dimension'));
    expect(draft).toMatchObject({ id: 'dimenze_kopie', name: 'Dimenze (kopie)', layer: 'MART' });
    expect(newTableType(model)).toMatchObject({ id: 'novy_typ', mandatoryColumns: [] });
    const bridge = cleanTableType({ ...draft, name: ' Bridge ', codePrefix: 'B_', description: '', historizedNameSuffix: 'x' });
    expect(bridge).toMatchObject({ name: 'Bridge', codePrefix: 'B_' });
    expect('description' in bridge || 'historizedNameSuffix' in bridge).toBe(false);
    const next = saveTableType(model, bridge);
    expect(next.standards.tableTypes.at(-1)!.id).toBe('dimenze_kopie');
    expect(serializeModel(next)['standards/table-types.yaml']).toContain('  - id: dimenze_kopie\n    name: Bridge\n');

    expect(typeDeletionBlock(next, 'dimenze_kopie')).toBeUndefined();
    expect(deleteTableType(next, 'dimenze_kopie').standards.tableTypes).toHaveLength(6);
    expect(typeDeletionBlock(model, 'domain')).toBe('Typ používá 4 tabulek (ACC, CUST, PROD, TXN).');
    expect(deleteTableType(model, 'domain')).toBe(model);
    const noHistory = { ...model, tables: model.tables.filter((t) => t.type !== 'historized') };
    expect(typeDeletionBlock(noHistory, 'historized')).toBe('Typ „Doménová tabulka“ ho používá pro historizaci.');
  });

  it('reports what makes a type unusable', () => {
    for (const t of model.standards.tableTypes) expect(typeProblems(t, model), t.id).toEqual([]);
    const domain = typeOf(model, 'domain');
    const broken: TableType = {
      ...domain,
      name: ' ',
      layer: '1ST',
      codePrefix: 'A-',
      historizedType: 'domain',
      mandatoryColumns: [
        { name: '{name} Key', code: '{base_cod}_KEY', type: 'bigint', pk: true, nullable: true, role: 'surrogate_key', position: 'start' },
        { name: '', code: 'A B', type: 'money', position: 'end', role: 'batch_id' },
        { name: 'Batch', code: 'a b', type: 'bigint', position: 'end', role: 'batch_id' },
        { name: 'Open {name', code: 'X', type: 'date', position: 'end' },
      ],
    };
    expect(typeProblems(broken, model)).toEqual([
      'Typ nemá název.',
      'Vrstva musí být platný identifikátor (písmena, číslice a podtržítko, nezačíná číslicí).',
      'Prefix kódu smí obsahovat jen písmena, číslice a podtržítko.',
      'Typ nemůže historizovat sám sebe.',
      'Sloupec 1 ({base_cod}_KEY): neznámý zástupný symbol {base_cod}.',
      'Sloupec 1 ({base_cod}_KEY): primární klíč nemůže povolit NULL.',
      'Sloupec 2 (A B): chybí název.',
      'Sloupec 2 (A B): kód smí obsahovat jen písmena, číslice, podtržítko a zástupné symboly.',
      'Sloupec 2 (A B): neznámý datový typ „money“.',
      'Sloupec 3 (a b): kód smí obsahovat jen písmena, číslice, podtržítko a zástupné symboly.',
      'Sloupec 4 (X): neznámý zástupný symbol {name.',
      'Kód sloupce A B je v typu vícekrát.',
      'Role „batch_id“ je u více sloupců; každá smí být v typu jen jednou.',
    ]);
    expect(typeProblems({ ...domain, historizedType: 'nope' }, model)).toEqual(['Historizovaný typ „nope“ neexistuje.']);
    expect(typeProblems({ ...domain, mandatoryColumns: domain.mandatoryColumns.map((c) => ({ ...c, pk: false })) }, model)).toEqual([
      'Sloupec s rolí surrogate klíč musí být primární klíč.',
    ]);
  });
});
