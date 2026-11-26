import { createNewModel, type DefaultTexts } from './newModel.ts';
import { createContext, createTable, generateHistorized, newUserColumn } from './tables.ts';
import type { Column, Model, Table } from './types.ts';

/** A small banking example used by the demo mode and by `npm run example-model`. */
export function createExampleModel(defaults: DefaultTexts): Model {
  const model = createNewModel('Ukázkový model – banka', defaults);
  model.manifest.description = 'Ukázka DWH Studio: zákazník, účet, měna a jejich historie.';
  model.areas = [
    { id: 'customer', name: 'Zákazník', description: 'Klienti a jejich údaje.', color: '#2563eb' },
    { id: 'account', name: 'Účty', description: 'Bankovní účty a zůstatky.', color: '#16a34a' },
    { id: 'reference', name: 'Číselníky', description: 'Referenční data.', color: '#a855f7' },
  ];
  const ctx = createContext(model);

  const col = (name: string, type: string, extra: Partial<Column> = {}): Column => ({ ...newUserColumn(name, ctx), type, ...extra });
  const withColumns = (t: Table, cols: Column[]): Table => {
    const firstEnd = t.columns.findIndex((c, i) => i > 0 && c.origin === 'standard' && !c.pk);
    const at = firstEnd === -1 ? t.columns.length : firstEnd;
    return { ...t, columns: [...t.columns.slice(0, at), ...cols, ...t.columns.slice(at)] };
  };

  const currency = createTable('Currency', 'reference', ctx, ['reference']);

  let customer = createTable('Customer', 'domain', ctx, ['customer', 'account']);
  customer = withColumns(customer, [
    col('Customer Number', 'string(20)', { bk: true, nullable: false }),
    col('First Name', 'string(100)'),
    col('Last Name', 'string(100)'),
    col('Birth Date', 'date'),
    col('Email', 'string(200)'),
    col('Personal Identification Number', 'string(20)'),
  ]);
  const hist = generateHistorized(customer, ctx);
  customer = hist.source;

  let account = createTable('Account', 'domain', ctx, ['account']);
  account = withColumns(account, [
    col('Account Number', 'string(34)', { bk: true, nullable: false }),
    col('Iban', 'string(34)'),
    col('Customer Key', 'bigint', { nullable: false }),
    col('Currency Key', 'bigint', { nullable: false }),
    col('Opening Date', 'date'),
    col('Closing Date', 'date'),
    col('Balance Amount', 'decimal(18,2)'),
  ]);
  account.relations = [
    { name: 'ACC_CUST_FK', to: 'CUST', columns: [{ from: 'CUST_KEY', to: 'CUST_KEY' }], cardinality: 'N:1' },
    { name: 'ACC_CCY_FK', to: 'REF_CCY', columns: [{ from: 'CCY_KEY', to: 'CCY_KEY' }], cardinality: 'N:1' },
  ];

  let stage = createTable('Customer', 'stage', ctx, ['customer']);
  stage = withColumns(stage, [
    col('Customer Number', 'string(20)'),
    col('First Name', 'string(100)'),
    col('Last Name', 'string(100)'),
    col('Birth Date', 'string(10)'),
    col('Email', 'string(200)'),
  ]);
  stage = { ...stage, columns: [...stage.columns.filter((c) => c.origin !== 'standard'), ...stage.columns.filter((c) => c.origin === 'standard')] };

  model.tables = [account, customer, hist.historized, currency, stage].sort((a, b) => a.code.localeCompare(b.code));
  return model;
}
