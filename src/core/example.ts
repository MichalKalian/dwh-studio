import { SOURCE_ALIAS, createMapping, detectSources } from './mappings.ts';
import { createNewModel, type DefaultTexts } from './newModel.ts';
import { createContext, createTable, generateHistorized, newUserColumn } from './tables.ts';
import type { Mapping, Model, Column, Table } from './types.ts';

/** Descriptions of the example tables in both languages (by table name; tables of the same entity share them). */
const DESCRIPTIONS: Record<string, [en: string, cz: string]> = {
  Currency: ['Currencies (ISO 4217).', 'Číselník měn (ISO 4217).'],
  Country: ['Countries (ISO 3166).', 'Číselník zemí (ISO 3166).'],
  'Account Type': ['Types of bank accounts.', 'Číselník typů bankovních účtů.'],
  'Customer Segment': ['Customer segments.', 'Číselník segmentů zákazníků.'],
  Customer: ['Bank customers.', 'Zákazníci banky.'],
  'Customer History': ['History of changes of bank customers.', 'Historie změn zákazníků banky.'],
  Product: ['Banking products.', 'Bankovní produkty.'],
  Account: ['Bank accounts of customers.', 'Bankovní účty zákazníků.'],
  'Account History': ['History of changes of bank accounts.', 'Historie změn bankovních účtů.'],
  Transaction: ['Transactions on bank accounts.', 'Transakce na bankovních účtech.'],
  'Account Balance': ['Daily balances of accounts.', 'Denní zůstatky účtů.'],
};

function describe(t: Table): Pick<Table, 'descriptionEn' | 'descriptionCz'> {
  const [en, cz] = DESCRIPTIONS[t.name] ?? [];
  return en ? { descriptionEn: en, descriptionCz: cz } : {};
}

/** A small banking example used by the demo mode and by `npm run example-model`. */
export function createExampleModel(defaults: DefaultTexts): Model {
  const model = createNewModel('Ukázkový model – banka', defaults);
  model.manifest.description = 'Ukázka DWH Studio: zákazník, účet, produkt, transakce, číselníky, historie a datamart.';
  model.areas = [
    { id: 'customer', name: 'Zákazník', description: 'Klienti a jejich údaje.', color: '#2563eb' },
    { id: 'account', name: 'Účty', description: 'Bankovní účty a zůstatky.', color: '#16a34a' },
    { id: 'reference', name: 'Číselníky', description: 'Referenční data.', color: '#a855f7' },
    { id: 'reporting', name: 'Reporting', description: 'Datamart pro reporty.', color: '#ea580c' },
  ];
  const ctx = createContext(model);

  const col = (name: string, type: string, extra: Partial<Column> = {}): Column => ({ ...newUserColumn(name, ctx), type, ...extra });
  const withColumns = (t: Table, cols: Column[]): Table => {
    const firstEnd = t.columns.findIndex((c, i) => i > 0 && c.origin === 'standard' && !c.pk);
    const at = firstEnd === -1 ? t.columns.length : firstEnd;
    return { ...t, columns: [...t.columns.slice(0, at), ...cols, ...t.columns.slice(at)] };
  };

  const fk = (t: Table, parent: Table, extra: Partial<Column> = {}): Table => {
    const key = parent.columns.find((c) => c.pk)!;
    const column: Column = { name: key.name, code: key.code, codeLocked: true, type: key.type, nullable: false, origin: 'user', ...extra };
    return {
      ...withColumns(t, [column]),
      relations: [...t.relations, { name: `${t.code}_${parent.code}_FK`, to: parent.code, columns: [{ from: key.code, to: key.code }], cardinality: 'N:1' }],
    };
  };

  // Reference data
  const currency = createTable('Currency', 'reference', ctx, ['reference', 'account']);
  const country = createTable('Country', 'reference', ctx, ['reference', 'customer']);
  const accountType = createTable('Account Type', 'reference', ctx, ['reference', 'account']);
  const segment = createTable('Customer Segment', 'reference', ctx, ['reference', 'customer']);

  // Core domain tables
  let customer = createTable('Customer', 'domain', ctx, ['customer', 'account']);
  customer = withColumns(customer, [
    col('Customer Number', 'string(20)', { bk: true, nullable: false }),
    col('First Name', 'string(100)'),
    col('Last Name', 'string(100)'),
    col('Birth Date', 'date'),
    col('Email', 'string(200)'),
    col('Personal Identification Number', 'string(20)'),
  ]);
  customer = fk(customer, country, { nullable: true });
  customer = fk(customer, segment, { nullable: true });
  const custHist = generateHistorized(customer, ctx);
  customer = custHist.source;

  let product = createTable('Product', 'domain', ctx, ['account']);
  product = withColumns(product, [col('Product Code', 'string(30)', { bk: true, nullable: false }), col('Product Name', 'string(200)')]);

  let account = createTable('Account', 'domain', ctx, ['account']);
  account = withColumns(account, [
    col('Account Number', 'string(34)', { bk: true, nullable: false }),
    col('Iban', 'string(34)'),
    col('Opening Date', 'date'),
    col('Closing Date', 'date'),
    col('Balance Amount', 'decimal(18,2)'),
  ]);
  account = fk(account, customer);
  account = fk(account, product);
  account = fk(account, accountType);
  account = fk(account, currency);
  const accHist = generateHistorized(account, ctx);
  account = accHist.source;

  let transaction = createTable('Transaction', 'domain', ctx, ['account']);
  transaction = withColumns(transaction, [
    col('Transaction Id', 'string(40)', { bk: true, nullable: false }),
    col('Booking Date', 'date', { nullable: false }),
    col('Transaction Amount', 'decimal(18,2)', { nullable: false }),
    col('Variable Symbol', 'string(10)'),
  ]);
  transaction = fk(transaction, account);
  transaction = fk(transaction, currency);

  // Staging
  let stage = createTable('Customer', 'stage', ctx, ['customer']);
  stage = withColumns(stage, [
    col('Customer Number', 'string(20)'),
    col('First Name', 'string(100)'),
    col('Last Name', 'string(100)'),
    col('Birth Date', 'string(10)'),
    col('Email', 'string(200)'),
    col('Country Code', 'string(2)'),
  ]);
  stage = { ...stage, columns: [...stage.columns.filter((c) => c.origin !== 'standard'), ...stage.columns.filter((c) => c.origin === 'standard')] };

  // Data mart
  let customerDim = createTable('Customer', 'dimension', ctx, ['customer', 'reporting']);
  customerDim = withColumns(customerDim, [
    col('Customer Number', 'string(20)', { bk: true, nullable: false }),
    col('Full Name', 'string(200)'),
    col('Country Name', 'string(200)'),
    col('Customer Segment Name', 'string(200)'),
  ]);
  let balanceFact = createTable('Account Balance', 'fact', ctx, ['account', 'reporting']);
  balanceFact = fk(balanceFact, customerDim);
  balanceFact = withColumns(balanceFact, [
    col('Snapshot Date', 'date', { nullable: false }),
    col('Account Number', 'string(34)', { nullable: false }),
    col('Balance Amount', 'decimal(18,2)', { nullable: false }),
    col('Currency Code', 'string(3)', { nullable: false }),
  ]);

  model.tables = [
    currency,
    country,
    accountType,
    segment,
    customer,
    custHist.historized,
    product,
    account,
    accHist.historized,
    transaction,
    stage,
    customerDim,
    balanceFact,
  ]
    .map((t) => ({ ...t, ...describe(t) }))
    .sort((a, b) => a.code.localeCompare(b.code));

  // Mappings: staging → core → history and data mart. Sources are read from the SQL itself.
  const mapping = (target: Table, description: string, sourceSql: string, expressions: Record<string, string> = {}): Mapping => {
    const m = createMapping(target, model);
    const columns = target.columns
      .filter((c) => c.origin !== 'standard' || c.code in expressions)
      .filter((c) => expressions[c.code] !== '')
      .map((c) => ({ target: c.code, expression: expressions[c.code] ?? `${SOURCE_ALIAS}.${c.code}` }));
    const full = { ...m, description, sourceSql, columns };
    return { ...full, sources: detectSources(sourceSql, model, target.code) };
  };
  model.mappings = [
    mapping(
      customer,
      'Zákazníci ze stagingu CRM, dohledání klíče země.',
      `SELECT
  S.CUST_NUM,
  TRIM(S.FRST_NM) AS FRST_NM,
  TRIM(S.LAST_NM) AS LAST_NM,
  TRY_CAST(S.BIRTH_DT AS DATE) AS BIRTH_DT,
  LOWER(S.EMAIL) AS EMAIL,
  C.CNTRY_KEY,
  S.SRC_SYS_CD
FROM STG.STG_CUST S
LEFT JOIN REF.REF_CNTRY C
  ON C.CNTRY_CD = S.CNTRY_CD
`,
      { PIN: '', CUST_SGMT_KEY: '', SRC_SYS_CD: `${SOURCE_ALIAS}.SRC_SYS_CD` },
    ),
    mapping(
      custHist.historized,
      'Historie zákazníka: každá změna sledovaných atributů založí novou verzi.',
      `SELECT
  C.CUST_KEY,
  C.CUST_NUM,
  C.FRST_NM,
  C.LAST_NM,
  C.BIRTH_DT,
  C.EMAIL,
  C.PIN,
  C.CNTRY_KEY,
  C.CUST_SGMT_KEY,
  C.SRC_SYS_CD
FROM CORE.CUST C
WHERE C.DEL_FLG = FALSE
`,
      { CUST_KEY: `${SOURCE_ALIAS}.CUST_KEY`, SRC_SYS_CD: `${SOURCE_ALIAS}.SRC_SYS_CD` },
    ),
    mapping(
      customerDim,
      'Dimenze zákazníka pro reporting s názvy země a segmentu.',
      `SELECT
  C.CUST_NUM,
  C.FRST_NM,
  C.LAST_NM,
  CN.CNTRY_NM,
  SG.CUST_SGMT_NM
FROM CORE.CUST C
LEFT JOIN REF.REF_CNTRY CN
  ON CN.CNTRY_KEY = C.CNTRY_KEY
LEFT JOIN REF.REF_CUST_SGMT SG
  ON SG.CUST_SGMT_KEY = C.CUST_SGMT_KEY
WHERE C.DEL_FLG = FALSE
`,
      { FULL_NM: `${SOURCE_ALIAS}.FRST_NM || ' ' || ${SOURCE_ALIAS}.LAST_NM` },
    ),
  ];

  // Test data for the staging and reference tables the mappings read from.
  model.testData = [
    { table: country.code, csv: 'CNTRY_CD,CNTRY_NM\nCZ,Česko\nSK,Slovensko\nDE,Německo\n' },
    { table: segment.code, csv: 'CUST_SGMT_CD,CUST_SGMT_NM\nRET,Retail\nSME,Malé a střední firmy\n' },
    {
      table: stage.code,
      csv:
        'CUST_NUM,FRST_NM,LAST_NM,BIRTH_DT,EMAIL,CNTRY_CD\n' +
        'C001,Jan,Novák,1980-05-01,Jan.Novak@example.com,CZ\n' +
        'C002,Eva,Malá,1992-11-23,eva.mala@example.com,SK\n' +
        'C003,Hans,Müller,31.12.1975,,DE\n',
    },
  ].sort((a, b) => a.table.localeCompare(b.table));
  return model;
}
