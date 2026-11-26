import { applyTableUpdate } from './edit.ts';
import { SOURCE_ALIAS, createMapping, detectSources } from './mappings.ts';
import { createNewModel, type DefaultTexts } from './newModel.ts';
import { applyRenames, detectRenames } from './sqlrewrite.ts';
import { applyStandardColumns, createContext, createTable, ensureIds, generateHistorized, newUserColumn, stableId, updateTableHeader } from './tables.ts';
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
  Branch: ['Branches of the bank.', 'Pobočky banky.'],
  Card: ['Payment cards issued to accounts.', 'Platební karty vydané k účtům.'],
  'Transaction Type': ['Types of transactions.', 'Číselník typů transakcí.'],
};

function describe(t: Table): Pick<Table, 'descriptionEn' | 'descriptionCz'> {
  const [en, cz] = DESCRIPTIONS[t.name] ?? [];
  return en ? { descriptionEn: en, descriptionCz: cz } : {};
}

/**
 * A banking example used by the demo mode and by `npm run example-model`.
 *
 * `core` is a small model around the customer (13 tables, 3 mappings); the unit tests build on it.
 * `full` adds accounts, transactions, cards, branches and products with their staging tables,
 * dimensions and facts, so that the whole flow from staging to the data mart can be tried out:
 * every table is loaded either by a mapping or by test data, and all mappings run in DuckDB.
 */
export function createExampleModel(defaults: DefaultTexts, scope: 'core' | 'full' = 'full'): Model {
  const full = scope === 'full';
  const model = createNewModel('Ukázkový model – banka', defaults);
  model.manifest.description = 'Ukázka DWH Studio: zákazník, účet, produkt, transakce, číselníky, historie a datamart.';
  model.areas = [
    { id: 'customer', name: 'Zákazník', description: 'Klienti a jejich údaje.', color: '#3b5b8c' },
    { id: 'account', name: 'Účty', description: 'Bankovní účty a zůstatky.', color: '#4a7c6f' },
    { id: 'reference', name: 'Číselníky', description: 'Referenční data.', color: '#6d5f96' },
    { id: 'reporting', name: 'Reporting', description: 'Datamart pro reporty.', color: '#a8773a' },
    ...(full
      ? [
          { id: 'product', name: 'Produkty', description: 'Produkty banky.', color: '#3f7d91' },
          { id: 'payment', name: 'Platby a karty', description: 'Transakce na účtech a platební karty.', color: '#96597a' },
        ]
      : []),
  ];
  const ctx = createContext(model);

  const col = (name: string, type: string, extra: Partial<Column> = {}): Column => ({ ...newUserColumn(name, ctx), type, ...extra });
  // New columns go between the leading and the trailing standard columns of the table type.
  const withColumns = (t: Table, cols: Column[]): Table => applyStandardColumns({ ...t, columns: [...t.columns, ...cols] }, ctx);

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

  let product = createTable('Product', 'domain', ctx, full ? ['product', 'account'] : ['account']);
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
  let branch: Table | undefined;
  if (full) {
    branch = createTable('Branch', 'domain', ctx, ['account']);
    branch = withColumns(branch, [col('Branch Code', 'string(10)', { bk: true, nullable: false }), col('Branch Name', 'string(100)'), col('City', 'string(100)')]);
    branch = fk(branch, country, { nullable: true });
    account = fk(account, branch, { nullable: true });
  }
  const accHist = generateHistorized(account, ctx);
  account = accHist.source;

  let transaction = createTable('Transaction', 'domain', ctx, full ? ['payment', 'account'] : ['account']);
  transaction = withColumns(transaction, [
    col('Transaction Id', 'string(40)', { bk: true, nullable: false }),
    col('Booking Date', 'date', { nullable: false }),
    col('Transaction Amount', 'decimal(18,2)', { nullable: false }),
    col('Variable Symbol', 'string(10)'),
  ]);
  transaction = fk(transaction, account);
  transaction = fk(transaction, currency);
  const transactionType = full ? createTable('Transaction Type', 'reference', ctx, ['reference', 'payment']) : undefined;
  if (transactionType) transaction = fk(transaction, transactionType, { nullable: true });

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

  // Data mart
  let customerDim = createTable('Customer', 'dimension', ctx, ['reporting', 'customer']);
  customerDim = withColumns(customerDim, [
    col('Customer Number', 'string(20)', { bk: true, nullable: false }),
    col('Full Name', 'string(200)'),
    col('Country Name', 'string(200)'),
    col('Customer Segment Name', 'string(200)'),
  ]);
  let balanceFact = createTable('Account Balance', 'fact', ctx, ['reporting', 'account']);
  balanceFact = fk(balanceFact, customerDim);
  balanceFact = withColumns(balanceFact, [
    col('Snapshot Date', 'date', { nullable: false }),
    col('Account Number', 'string(34)', { nullable: false }),
    col('Balance Amount', 'decimal(18,2)', { nullable: false }),
    col('Currency Code', 'string(3)', { nullable: false }),
  ]);

  // The rest of the bank: only in the full example.
  const extra: Record<string, Table> = {};
  if (full && branch && transactionType) {
    const staging = (name: string, areas: string[], columns: [string, string][]) => withColumns(createTable(name, 'stage', ctx, areas), columns.map(([n, type]) => col(n, type)));
    extra.transactionType = transactionType;
    extra.branch = branch;
    extra.card = fk(
      withColumns(createTable('Card', 'domain', ctx, ['payment']), [col('Card Number', 'string(19)', { bk: true, nullable: false }), col('Expiration Date', 'date'), col('Status Code', 'string(10)')]),
      account,
    );
    extra.stgAccount = staging('Account', ['account'], [
      ['Account Number', 'string(34)'],
      ['Iban', 'string(34)'],
      ['Customer Number', 'string(20)'],
      ['Product Code', 'string(30)'],
      ['Account Type Code', 'string(10)'],
      ['Currency Code', 'string(3)'],
      ['Branch Code', 'string(10)'],
      ['Opening Date', 'string(10)'],
      ['Closing Date', 'string(10)'],
      ['Balance Amount', 'string(30)'],
    ]);
    extra.stgTransaction = staging('Transaction', ['payment'], [
      ['Transaction Id', 'string(40)'],
      ['Account Number', 'string(34)'],
      ['Booking Date', 'string(10)'],
      ['Transaction Amount', 'string(30)'],
      ['Currency Code', 'string(3)'],
      ['Transaction Type Code', 'string(10)'],
      ['Variable Symbol', 'string(10)'],
    ]);
    extra.stgProduct = staging('Product', ['product'], [['Product Code', 'string(30)'], ['Product Name', 'string(200)']]);
    extra.stgBranch = staging('Branch', ['account'], [['Branch Code', 'string(10)'], ['Branch Name', 'string(100)'], ['City', 'string(100)'], ['Country Code', 'string(2)']]);
    extra.stgCard = staging('Card', ['payment'], [['Card Number', 'string(19)'], ['Account Number', 'string(34)'], ['Expiration Date', 'string(10)'], ['Status Code', 'string(10)']]);
    extra.stgCurrency = staging('Currency', ['reference'], [['Currency Code', 'string(3)'], ['Currency Name', 'string(100)']]);

    extra.accountDim = withColumns(createTable('Account', 'dimension', ctx, ['reporting', 'account']), [
      col('Account Number', 'string(34)', { bk: true, nullable: false }),
      col('Iban', 'string(34)'),
      col('Opening Date', 'date'),
      col('Product Name', 'string(200)'),
      col('Account Type Name', 'string(200)'),
      col('Currency Code', 'string(3)'),
      col('Branch Name', 'string(100)'),
    ]);
    extra.productDim = withColumns(createTable('Product', 'dimension', ctx, ['reporting', 'product']), [col('Product Code', 'string(30)', { bk: true, nullable: false }), col('Product Name', 'string(200)')]);
    extra.branchDim = withColumns(createTable('Branch', 'dimension', ctx, ['reporting', 'account']), [
      col('Branch Code', 'string(10)', { bk: true, nullable: false }),
      col('Branch Name', 'string(100)'),
      col('City', 'string(100)'),
      col('Country Name', 'string(200)'),
    ]);
    let transactionFact = createTable('Transaction', 'fact', ctx, ['reporting', 'payment']);
    transactionFact = fk(transactionFact, extra.accountDim);
    transactionFact = fk(transactionFact, customerDim);
    extra.transactionFact = withColumns(transactionFact, [
      col('Transaction Id', 'string(40)', { nullable: false }),
      col('Booking Date', 'date', { nullable: false }),
      col('Transaction Amount', 'decimal(18,2)', { nullable: false }),
      col('Currency Code', 'string(3)'),
      col('Transaction Type Code', 'string(50)'),
    ]);
  }

  model.tables = [
    ...Object.values(extra),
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

  if (full) extendExample(model, mapping, extra);
  // Ids derived from the codes: the example is the same every time it is generated.
  model.tables = ensureIds(
    model.tables.map((t) => ({ ...t, uid: stableId('t', t.code), columns: t.columns.map(({ id: _id, ...c }) => c) })),
    model.standards,
  );
  return model;
}

type MappingBuilder = (target: Table, description: string, sourceSql: string, expressions?: Record<string, string>) => Mapping;

/**
 * Mappings, test data and expected results of the full example: reference data and core tables
 * from staging, history, dimensions and two facts. The SQL sticks to what Snowflake and DuckDB
 * share, so the whole flow can be run on the Test tab.
 */
function extendExample(model: Model, mapping: MappingBuilder, t: Record<string, Table>): void {
  const table = (code: string) => model.tables.find((x) => x.code === code)!;
  const src = (code: string) => ({ [code]: `${SOURCE_ALIAS}.${code}` });
  const system = src('SRC_SYS_CD');

  model.mappings = [
    ...model.mappings,
    mapping(table('REF_CCY'), 'Číselník měn ze stagingu.', 'SELECT\n  S.CCY_CD,\n  S.CCY_NM,\n  S.SRC_SYS_CD\nFROM STG.STG_CCY S\n', { ...src('CCY_CD'), ...src('CCY_NM'), ...system }),
    mapping(table('PROD'), 'Produkty ze stagingu.', 'SELECT\n  S.PROD_CD,\n  S.PROD_NM,\n  S.SRC_SYS_CD\nFROM STG.STG_PROD S\n', system),
    mapping(
      t.branch,
      'Pobočky ze stagingu, dohledání klíče země.',
      `SELECT
  S.BRNCH_CD,
  S.BRNCH_NM,
  S.CITY,
  C.CNTRY_KEY,
  S.SRC_SYS_CD
FROM STG.STG_BRNCH S
LEFT JOIN REF.REF_CNTRY C
  ON C.CNTRY_CD = S.CNTRY_CD
`,
      system,
    ),
    {
      ...mapping(
        table('ACC'),
        'Účty ze stagingu s klíči zákazníka, produktu, typu účtu, měny a pobočky. Zdroj je úplný snímek, zrušené účty se označí jako smazané.',
        `SELECT
  S.ACC_NUM,
  S.IBAN,
  TRY_CAST(S.OPEN_DT AS DATE) AS OPEN_DT,
  TRY_CAST(S.CLOSE_DT AS DATE) AS CLOSE_DT,
  TRY_CAST(S.BAL_AMT AS DECIMAL(18,2)) AS BAL_AMT,
  C.CUST_KEY,
  P.PROD_KEY,
  T.ACC_TP_KEY,
  Y.CCY_KEY,
  B.BRNCH_KEY,
  S.SRC_SYS_CD
FROM STG.STG_ACC S
JOIN CORE.CUST C
  ON C.CUST_NUM = S.CUST_NUM
JOIN CORE.PROD P
  ON P.PROD_CD = S.PROD_CD
JOIN REF.REF_ACC_TP T
  ON T.ACC_TP_CD = S.ACC_TP_CD
JOIN REF.REF_CCY Y
  ON Y.CCY_CD = S.CCY_CD
LEFT JOIN CORE.BRNCH B
  ON B.BRNCH_CD = S.BRNCH_CD
`,
        system,
      ),
      detectDeletes: true,
    },
    mapping(
      t.card,
      'Platební karty ze stagingu, navázané na účet.',
      `SELECT
  S.CARD_NUM,
  TRY_CAST(S.EXPIR_DT AS DATE) AS EXPIR_DT,
  S.STAT_CD,
  A.ACC_KEY,
  S.SRC_SYS_CD
FROM STG.STG_CARD S
JOIN CORE.ACC A
  ON A.ACC_NUM = S.ACC_NUM
`,
      system,
    ),
    mapping(
      table('TXN'),
      'Transakce ze stagingu s klíči účtu, měny a typu transakce.',
      `SELECT
  S.TXN_ID,
  TRY_CAST(S.BOOK_DT AS DATE) AS BOOK_DT,
  TRY_CAST(S.TXN_AMT AS DECIMAL(18,2)) AS TXN_AMT,
  S.VAR_SYM,
  A.ACC_KEY,
  Y.CCY_KEY,
  T.TXN_TP_KEY,
  S.SRC_SYS_CD
FROM STG.STG_TXN S
JOIN CORE.ACC A
  ON A.ACC_NUM = S.ACC_NUM
JOIN REF.REF_CCY Y
  ON Y.CCY_CD = S.CCY_CD
LEFT JOIN REF.REF_TXN_TP T
  ON T.TXN_TP_CD = S.TXN_TP_CD
`,
      system,
    ),
    mapping(
      table('ACC_H'),
      'Historie účtu: každá změna sledovaných atributů založí novou verzi.',
      `SELECT
  A.ACC_KEY,
  A.ACC_NUM,
  A.IBAN,
  A.OPEN_DT,
  A.CLOSE_DT,
  A.BAL_AMT,
  A.CUST_KEY,
  A.PROD_KEY,
  A.ACC_TP_KEY,
  A.CCY_KEY,
  A.BRNCH_KEY,
  A.SRC_SYS_CD
FROM CORE.ACC A
WHERE A.DEL_FLG = FALSE
`,
      { ...src('ACC_KEY'), ...system },
    ),
    mapping(
      t.accountDim,
      'Dimenze účtu s názvy produktu, typu účtu a pobočky.',
      `SELECT
  A.ACC_NUM,
  A.IBAN,
  A.OPEN_DT,
  P.PROD_NM,
  T.ACC_TP_NM,
  Y.CCY_CD,
  B.BRNCH_NM
FROM CORE.ACC A
JOIN CORE.PROD P
  ON P.PROD_KEY = A.PROD_KEY
JOIN REF.REF_ACC_TP T
  ON T.ACC_TP_KEY = A.ACC_TP_KEY
JOIN REF.REF_CCY Y
  ON Y.CCY_KEY = A.CCY_KEY
LEFT JOIN CORE.BRNCH B
  ON B.BRNCH_KEY = A.BRNCH_KEY
WHERE A.DEL_FLG = FALSE
`,
    ),
    mapping(t.productDim, 'Dimenze produktu.', 'SELECT\n  P.PROD_CD,\n  P.PROD_NM\nFROM CORE.PROD P\nWHERE P.DEL_FLG = FALSE\n'),
    mapping(
      t.branchDim,
      'Dimenze pobočky s názvem země.',
      `SELECT
  B.BRNCH_CD,
  B.BRNCH_NM,
  B.CITY,
  C.CNTRY_NM
FROM CORE.BRNCH B
LEFT JOIN REF.REF_CNTRY C
  ON C.CNTRY_KEY = B.CNTRY_KEY
WHERE B.DEL_FLG = FALSE
`,
    ),
    mapping(
      t.transactionFact,
      'Fakt transakcí: přidávají se jen transakce, které ve faktu ještě nejsou. Klíče dimenzí míří na aktuální verze.',
      `SELECT
  DA.ACC_KEY,
  DC.CUST_KEY,
  T.TXN_ID,
  T.BOOK_DT,
  T.TXN_AMT,
  Y.CCY_CD,
  TT.TXN_TP_CD
FROM CORE.TXN T
JOIN CORE.ACC A
  ON A.ACC_KEY = T.ACC_KEY
JOIN CORE.CUST C
  ON C.CUST_KEY = A.CUST_KEY
JOIN MART.D_ACC DA
  ON DA.ACC_NUM = A.ACC_NUM
  AND DA.CURR_FLG = TRUE
JOIN MART.D_CUST DC
  ON DC.CUST_NUM = C.CUST_NUM
  AND DC.CURR_FLG = TRUE
JOIN REF.REF_CCY Y
  ON Y.CCY_KEY = T.CCY_KEY
LEFT JOIN REF.REF_TXN_TP TT
  ON TT.TXN_TP_KEY = T.TXN_TP_KEY
WHERE NOT EXISTS (
  SELECT
    1
  FROM MART.F_TXN F
  WHERE F.TXN_ID = T.TXN_ID
)
`,
    ),
    mapping(
      table('F_ACC_BAL'),
      'Denní snímek zůstatků účtů k datu načtení ({{LOAD_TS}}); za jeden den se účet zapíše jen jednou.',
      `SELECT
  DC.CUST_KEY,
  CAST({{LOAD_TS}} AS DATE) AS SNAP_DT,
  A.ACC_NUM,
  A.BAL_AMT,
  Y.CCY_CD
FROM CORE.ACC A
JOIN CORE.CUST C
  ON C.CUST_KEY = A.CUST_KEY
JOIN MART.D_CUST DC
  ON DC.CUST_NUM = C.CUST_NUM
  AND DC.CURR_FLG = TRUE
JOIN REF.REF_CCY Y
  ON Y.CCY_KEY = A.CCY_KEY
WHERE A.DEL_FLG = FALSE
  AND A.BAL_AMT IS NOT NULL
  AND NOT EXISTS (
    SELECT
      1
    FROM MART.F_ACC_BAL F
    WHERE F.ACC_NUM = A.ACC_NUM
      AND F.SNAP_DT = CAST({{LOAD_TS}} AS DATE)
  )
`,
    ),
  ]
    // An account that is gone from the source is marked as deleted in the core; its history and its
    // dimension read only live accounts, so they have to close the versions of the missing ones too.
    .map((m) => (m.target === 'ACC_H' || m.target === 'D_ACC' ? { ...m, detectDeletes: true } : m))
    .sort((a, b) => a.id.localeCompare(b.id));

  const data = (code: string, csv: string) => ({ table: code, csv });
  model.testData = [
    ...model.testData.filter((d) => d.table !== 'STG_CUST'),
    data(
      'STG_CUST',
      'CUST_NUM,FRST_NM,LAST_NM,BIRTH_DT,EMAIL,CNTRY_CD\n' +
        'C001,Jan,Novák,1980-05-01,Jan.Novak@example.com,CZ\n' +
        'C002,Eva,Malá,1992-11-23,eva.mala@example.com,SK\n' +
        'C003,Hans,Müller,31.12.1975,,DE\n' +
        'C004,Petr,Svoboda,1988-03-14,petr.svoboda@example.com,CZ\n' +
        'C005,Anna,Kováčová,1995-07-30,anna.kovacova@example.com,SK\n',
    ),
    data('REF_ACC_TP', 'ACC_TP_CD,ACC_TP_NM\nCUR,Běžný účet\nSAV,Spořicí účet\nLOAN,Úvěrový účet\n'),
    data('REF_TXN_TP', 'TXN_TP_CD,TXN_TP_NM\nPAY,Platba\nCARD,Platba kartou\nFEE,Poplatek\n'),
    data('STG_CCY', 'CCY_CD,CCY_NM\nCZK,Česká koruna\nEUR,Euro\nUSD,Americký dolar\n'),
    data('STG_PROD', 'PROD_CD,PROD_NM\nP-CUR,Běžný účet Standard\nP-SAV,Spořicí účet Plus\nP-LOAN,Spotřebitelský úvěr\nP-PREM,Prémiový účet\n'),
    data('STG_BRNCH', 'BRNCH_CD,BRNCH_NM,CITY,CNTRY_CD\nB001,Praha 1,Praha,CZ\nB002,Brno střed,Brno,CZ\nB003,Bratislava,Bratislava,SK\n'),
    data(
      'STG_ACC',
      'ACC_NUM,IBAN,CUST_NUM,PROD_CD,ACC_TP_CD,CCY_CD,BRNCH_CD,OPEN_DT,CLOSE_DT,BAL_AMT\n' +
        '1000000001,CZ6508000000001000000001,C001,P-CUR,CUR,CZK,B001,2015-03-01,,45210.50\n' +
        '1000000002,CZ6508000000001000000002,C001,P-SAV,SAV,CZK,B001,2018-06-15,,250000.00\n' +
        '1000000003,SK3112000000001000000003,C002,P-CUR,CUR,EUR,B003,2020-01-10,,1830.75\n' +
        '1000000004,CZ6508000000001000000004,C003,P-PREM,CUR,EUR,B002,2019-09-01,,12500.00\n' +
        '1000000005,CZ6508000000001000000005,C004,P-LOAN,LOAN,CZK,B002,2022-02-01,,-180000.00\n' +
        '1000000006,CZ6508000000001000000006,C004,P-CUR,CUR,CZK,,2012-11-20,2023-12-31,0.00\n',
    ),
    data(
      'STG_TXN',
      'TXN_ID,ACC_NUM,BOOK_DT,TXN_AMT,CCY_CD,TXN_TP_CD,VAR_SYM\n' +
        'T0001,1000000001,2024-01-05,-1250.00,CZK,CARD,\n' +
        'T0002,1000000001,2024-01-10,32000.00,CZK,PAY,2024001\n' +
        'T0003,1000000001,2024-01-31,-49.00,CZK,FEE,\n' +
        'T0004,1000000002,2024-01-15,5000.00,CZK,PAY,\n' +
        'T0005,1000000003,2024-01-07,-89.90,EUR,CARD,\n' +
        'T0006,1000000003,2024-01-20,1500.00,EUR,PAY,7700123\n' +
        'T0007,1000000004,2024-01-12,-420.00,EUR,CARD,\n' +
        'T0008,1000000004,2024-01-28,-5.00,EUR,FEE,\n' +
        'T0009,1000000005,2024-01-25,-4500.00,CZK,PAY,5500077\n' +
        'T0010,1000000001,2024-02-02,-310.00,CZK,,\n',
    ),
    data('STG_CARD', 'CARD_NUM,ACC_NUM,EXPIR_DT,STAT_CD\n4000123412341001,1000000001,2027-05-31,ACTIVE\n4000123412341003,1000000003,2026-11-30,ACTIVE\n4000123412341004,1000000004,2025-01-31,BLOCKED\n5200123412341005,1000000001,2028-03-31,ACTIVE\n'),
  ].sort((a, b) => a.table.localeCompare(b.table));

  // What the simplest dimensions have to hold after the first run.
  model.expected = [
    data('D_PROD', 'PROD_CD,PROD_NM,CURR_FLG\nP-CUR,Běžný účet Standard,true\nP-SAV,Spořicí účet Plus,true\nP-LOAN,Spotřebitelský úvěr,true\nP-PREM,Prémiový účet,true\n'),
    data('D_BRNCH', 'BRNCH_CD,BRNCH_NM,CITY,CNTRY_NM,CURR_FLG\nB001,Praha 1,Praha,Česko,true\nB002,Brno střed,Brno,Česko,true\nB003,Bratislava,Bratislava,Slovensko,true\n'),
  ].sort((a, b) => a.table.localeCompare(b.table));

  // A few statuses and notes, to show the filters in the lists.
  const mark = (code: string, status: Table['status'], note?: string) => {
    model.tables = model.tables.map((x) => (x.code === code ? { ...x, status, ...(note ? { note } : {}) } : x));
  };
  mark('CUST', 'approved');
  mark('ACC', 'ready');
  mark('CARD', 'draft', 'Chybí typ karty a limit; doplnit po dodání popisu zdroje.');
  mark('F_TXN', 'draft', 'Ověřit s reportingem, zda stačí kód typu transakce.');
}

/** The small example the unit tests build on. */
export const createCoreExample = (defaults: DefaultTexts): Model => createExampleModel(defaults, 'core');

/** Business lines of the large example: the bank itself and three more companies of the group. */
const LINES: { id: string; word: string; label: string }[] = [
  { id: 'insur', word: 'Insurance', label: 'Pojišťovna' },
  { id: 'mtg', word: 'Mortgage', label: 'Hypotéky' },
  { id: 'loan', word: 'Loan', label: 'Úvěry' },
];

/**
 * A large example to see how the app behaves with a model of a real size: the full example four
 * times, once for the bank and once for each of three more companies of the group (104 tables,
 * 60 mappings, 24 areas). The copies are made the way a user would make them, by renaming every
 * table (`Customer` → `Insurance Customer`), so codes, keys, relations, mappings, Source SQL and
 * test data follow by the rules of the app and the whole model still runs on the Test tab.
 */
export function createLargeExample(defaults: DefaultTexts): Model {
  const base = createExampleModel(defaults);
  const ctx = createContext(base);
  const result: Model = { ...base, manifest: { ...base.manifest, name: 'Velký ukázkový model – finanční skupina', description: 'Ukázkový model čtyřikrát: banka, pojišťovna, hypotéky a úvěry. Slouží k vyzkoušení práce s velkým modelem.' } };
  result.areas = base.areas.map((a) => ({ ...a, name: `Banka – ${a.name}` }));
  for (const line of LINES) {
    let copy = base;
    for (const { uid } of base.tables) {
      const t = copy.tables.find((x) => x.uid === uid)!;
      // A historized table follows the table it historizes.
      if (!t.historizes) copy = applyTableUpdate(copy, updateTableHeader(t, { name: `${line.word} ${t.name}` }, ctx));
    }
    const renames = detectRenames(base.tables, copy.tables);
    copy = applyRenames(copy, renames);
    // A renamed key that the Source SQL selects under its own name is a renamed output column
    // of the query, so the expressions reading it from SRC follow.
    const keys = new Map(renames.flatMap((r) => (r.kind === 'column' ? [[r.from, r.to] as const] : [])));
    const word = (code: string) => new RegExp(`(?<![\\w$])${code}(?![\\w$])`);
    copy = {
      ...copy,
      mappings: copy.mappings.map((m) => ({
        ...m,
        columns: m.columns.map((c) => ({
          ...c,
          expression: c.expression.replace(new RegExp(`\\b${SOURCE_ALIAS}\\.(\\w+)`, 'g'), (hit, column: string) => {
            const to = keys.get(column);
            return to && !word(column).test(m.sourceSql) && word(to).test(m.sourceSql) ? `${SOURCE_ALIAS}.${to}` : hit;
          }),
        })),
      })),
    };
    const area = (id: string) => `${line.id}_${id}`;
    result.areas = [...result.areas, ...base.areas.map((a) => ({ ...a, id: area(a.id), name: `${line.label} – ${a.name}` }))];
    const tables = copy.tables.map((t) => ({ ...t, uid: stableId('t', t.code), areas: t.areas.map(area), columns: t.columns.map(({ id: _id, ...c }) => c) }));
    result.tables = [...result.tables, ...ensureIds(tables, base.standards)];
    result.mappings = [...result.mappings, ...copy.mappings.map((m) => ({ ...m, uid: stableId('m', m.id) }))];
    result.testData = [...result.testData, ...copy.testData];
    result.expected = [...result.expected, ...copy.expected];
  }
  result.areas.sort((a, b) => a.name.localeCompare(b.name));
  result.tables.sort((a, b) => a.code.localeCompare(b.code));
  result.mappings.sort((a, b) => a.id.localeCompare(b.id));
  result.testData.sort((a, b) => a.table.localeCompare(b.table));
  result.expected.sort((a, b) => a.table.localeCompare(b.table));
  return result;
}
