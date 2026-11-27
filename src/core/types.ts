import { tx } from './i18n.ts';

/**
 * Core domain types of DWH Studio. Every type here maps 1:1 to a YAML file
 * (or a part of one) inside a model folder.
 */

/** Current version of the on-disk model format. Bump when the YAML layout changes and add a migration. */
export const MODEL_FORMAT_VERSION = 10;

export type SqlDialect = 'oracle' | 'mssql' | 'databricks' | 'snowflake' | 'postgres' | 'duckdb';

export const SQL_DIALECTS: { id: SqlDialect; label: string }[] = [
  { id: 'oracle', label: 'Oracle SQL' },
  { id: 'mssql', label: 'MS SQL (T-SQL)' },
  { id: 'databricks', label: 'Databricks SQL' },
  { id: 'snowflake', label: 'Snowflake' },
  { id: 'postgres', label: 'PostgreSQL' },
  { id: 'duckdb', label: 'DuckDB' },
];

export interface NamingConvention {
  /** Separator between abbreviations, e.g. "_" → CUST_ACC. */
  separator: string;
  /** Maximum length of generated codes; longer codes produce a warning. */
  maxLength: number;
  /** Template of mapping ids; placeholders {layer} (= {schema}), {table}, {pattern}. */
  mappingTemplate: string;
}

/** `dwh-model.yaml` in the root of the model folder. */
export interface ModelManifest {
  name: string;
  description?: string;
  formatVersion: number;
  /** Version of DWH Studio that last saved the model. */
  savedWith?: string;
  /** Default SQL dialect for mappings and generated SQL; a mapping may override it. */
  sqlDialect: SqlDialect;
  naming: NamingConvention;
  /** Id of the layer scheme (see Standards.layerSchemes); it decides the schema of every table. */
  layerScheme: string;
  /** Ids of model checks the user switched off. */
  disabledChecks: string[];
  /** Write the generated SQL into `generated/<dialect>/` every time the model is saved. */
  autoSaveSql?: boolean;
}

/** How far the work on a table or a mapping is. */
export type WorkStatus = 'draft' | 'ready' | 'approved';

export const WORK_STATUSES: { id: WorkStatus; label: string }[] = [
  { id: 'draft', label: tx('Návrh') },
  { id: 'ready', label: tx('Hotovo') },
  { id: 'approved', label: tx('Schváleno') },
];

/**
 * What a standard column means for generated SQL: identity keys in DDL and the values
 * the load patterns fill in by themselves (timestamps, batch, validity, hash).
 */
export type ColumnRole =
  | 'surrogate_key'
  | 'business_key'
  | 'load_ts'
  | 'insert_ts'
  | 'update_ts'
  | 'batch_id'
  | 'deleted_flag'
  | 'valid_from'
  | 'valid_to'
  | 'current_flag'
  | 'record_hash'
  | 'source_system';

export const COLUMN_ROLES: { id: ColumnRole; label: string }[] = [
  { id: 'surrogate_key', label: tx('surrogate klíč (generuje databáze)') },
  { id: 'business_key', label: tx('business klíč') },
  { id: 'load_ts', label: tx('čas načtení') },
  { id: 'insert_ts', label: tx('čas vložení') },
  { id: 'update_ts', label: tx('čas změny') },
  { id: 'batch_id', label: tx('ID dávky') },
  { id: 'deleted_flag', label: tx('příznak smazání') },
  { id: 'valid_from', label: tx('platnost od') },
  { id: 'valid_to', label: tx('platnost do') },
  { id: 'current_flag', label: tx('aktuální verze') },
  { id: 'record_hash', label: tx('hash atributů') },
  { id: 'source_system', label: tx('zdrojový systém') },
];

/** Placeholders usable in column templates: {code}, {base_code}, {name}, {base_name}, {source_code}, {source_base_code}, {source_name}. */
export interface ColumnTemplate {
  name: string;
  code: string;
  type: string;
  nullable?: boolean;
  pk?: boolean;
  descriptionEn?: string;
  descriptionCz?: string;
  /** Meaning of the column for generated SQL. */
  role?: ColumnRole;
  /** Where the column is placed relative to user columns. */
  position: 'start' | 'end';
}

export interface TableType {
  id: string;
  name: string;
  /** Color of the table header in diagrams (CSS color). */
  color?: string;
  /** Layer of the type; the database schema comes from the layer scheme (see `schemaOf`). */
  layer: string;
  description?: string;
  /** Prefix/suffix added to the glossary-generated code, e.g. D_ for dimensions. */
  codePrefix?: string;
  codeSuffix?: string;
  mandatoryColumns: ColumnTemplate[];
  /** If set, a table of this type can generate a historized companion table of the given type. */
  historizedType?: string;
  /** Used for the generated historized table: suffix of its English name, e.g. "History". */
  historizedNameSuffix?: string;
}

/**
 * One layer of a layer scheme, e.g. L1 or Silver. A layer is a schema in the database: its code
 * is the schema name of the tables in it. It takes one or more layers of the table types.
 */
export interface SchemeLayer {
  code: string;
  name: string;
  /** Layers of table types (TableType.layer) that belong here. */
  includes: string[];
}

/** A way to place table types into DWH layers (= database schemas): STG/CORE/MART, L0/L1/L2, bronze/silver/gold… */
export interface LayerScheme {
  id: string;
  name: string;
  layers: SchemeLayer[];
}

export interface Standards {
  tableTypes: TableType[];
  layerSchemes: LayerScheme[];
}

export interface GlossaryTerm {
  /** English term, may be multi-word ("Customer Account"). */
  en: string;
  abbr: string;
  domain?: string;
  description?: string;
}

export interface Glossary {
  terms: GlossaryTerm[];
}

export interface Area {
  id: string;
  name: string;
  description?: string;
  color?: string;
}

export type ColumnOrigin = 'standard' | 'user' | 'historized';

export interface Column {
  /**
   * Stable identity of the column within its table: it survives renames, so that two versions of
   * the model (branches, folders) agree on which column is which. Filled in by `ensureIds`.
   */
  id?: string;
  /** English name; drives the generated code. */
  name: string;
  code: string;
  /** True when the user typed the code manually – it is not regenerated from the glossary. */
  codeLocked?: boolean;
  /** Logical data type, translated to physical types per SQL dialect. E.g. string(200), decimal(18,2). */
  type: string;
  nullable?: boolean;
  pk?: boolean;
  /** Part of the business key. */
  bk?: boolean;
  origin?: ColumnOrigin;
  descriptionEn?: string;
  descriptionCz?: string;
}

export type Cardinality = '1:1' | 'N:1';

export interface RelationColumn {
  from: string;
  to: string;
}

export interface Relation {
  name?: string;
  /** Code of the referenced (parent) table. */
  to: string;
  columns: RelationColumn[];
  cardinality: Cardinality;
}

export interface Table {
  /** Stable identity of the table, written to YAML as `id`; it survives renames of the code. */
  uid?: string;
  name: string;
  code: string;
  codeLocked?: boolean;
  type: string;
  areas: string[];
  descriptionEn?: string;
  descriptionCz?: string;
  status?: WorkStatus;
  /** Working note for the team; not a part of the documentation of the table. */
  note?: string;
  columns: Column[];
  relations: Relation[];
  /** For a domain table: code of its generated historized table. */
  historizedTable?: string;
  /** For a historized table: code of the table it historizes. */
  historizes?: string;
}

export interface DiagramNode {
  /** Table code. */
  table: string;
  /** Only in the diagram by areas, for a shortcut: id of the area the table is drawn in besides its main one. */
  area?: string;
  x: number;
  y: number;
}

/** Layout of a diagram: `all` for the whole model, otherwise the id of an area. */
export interface Diagram {
  id: string;
  nodes: DiagramNode[];
}

/** How a mapping loads its target table. */
export type LoadPattern = 'full' | 'incremental' | 'merge' | 'scd2';

export const LOAD_PATTERNS: { id: LoadPattern; label: string; description: string }[] = [
  { id: 'full', label: 'Full load', description: tx('Cílová tabulka se vyprázdní a naplní znovu celým výsledkem Source SQL.') },
  { id: 'incremental', label: 'Incremental (append)', description: tx('Výsledek Source SQL se jen přidá; existující řádky se nemění.') },
  { id: 'merge', label: 'Merge / SCD1', description: tx('Podle business klíče se nové řádky vloží a změněné přepíšou (bez historie).') },
  { id: 'scd2', label: 'SCD2', description: tx('Změna uzavře platnost aktuální verze a vloží novou verzi (historie od–do).') },
];

export interface MappingSource {
  /** Code of a table in the model, or any name of an external source table. */
  table: string;
  /** Alias used for the table in the Source SQL. */
  alias?: string;
}

export interface MappingColumn {
  /** Code of the target column. */
  target: string;
  /** SQL expression over the Source SQL result (alias SRC), e.g. `SRC.CUST_NUM`. */
  expression: string;
}

/** `mappings/<id>.yaml`: how one target table is loaded. */
export interface Mapping {
  /** Runtime-only identity used by the editor; never written to YAML. */
  uid?: string;
  /** File name of the mapping; generated from the naming template (layer, table, pattern) unless locked. */
  id: string;
  /** True when the user typed the id manually – it is not regenerated from the template. */
  idLocked?: boolean;
  /** Code of the target table. */
  target: string;
  pattern: LoadPattern;
  /** Overrides the model's SQL dialect for this mapping. */
  dialect?: SqlDialect;
  description?: string;
  status?: WorkStatus;
  note?: string;
  /**
   * The Source SQL returns the complete set of rows: target rows whose key is missing in it are
   * marked as deleted (merge) or their current version is closed (SCD2).
   */
  detectDeletes?: boolean;
  sources: MappingSource[];
  /** Only columns with an expression are stored. */
  columns: MappingColumn[];
  /** Hand-written query producing the source rows; never translated between dialects. */
  sourceSql: string;
}

/** `testdata/<CODE>.csv`: rows loaded into a table before mappings are tested in DuckDB. */
export interface TestData {
  /** Code of the table. */
  table: string;
  /** CSV text; the header row holds column codes. */
  csv: string;
}

export interface Model {
  manifest: ModelManifest;
  standards: Standards;
  glossary: Glossary;
  areas: Area[];
  tables: Table[];
  diagrams: Diagram[];
  mappings: Mapping[];
  testData: TestData[];
  /** `testdata/<CODE>.expected.csv`: rows a table is expected to hold after the test run. */
  expected: TestData[];
}

export interface Warning {
  message: string;
}
