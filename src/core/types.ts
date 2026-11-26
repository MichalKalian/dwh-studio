/**
 * Core domain types of DWH Studio. Every type here maps 1:1 to a YAML file
 * (or a part of one) inside a model folder.
 */

/** Current version of the on-disk model format. Bump when the YAML layout changes and add a migration. */
export const MODEL_FORMAT_VERSION = 1;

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
}

/** Placeholders usable in column templates: {code}, {base_code}, {name}, {base_name}, {source_code}, {source_base_code}, {source_name}. */
export interface ColumnTemplate {
  name: string;
  code: string;
  type: string;
  nullable?: boolean;
  pk?: boolean;
  description?: string;
  /** Where the column is placed relative to user columns. */
  position: 'start' | 'end';
}

export interface TableType {
  id: string;
  name: string;
  /** Color of the table header in diagrams (CSS color). */
  color?: string;
  layer: string;
  /** Target schema of the layer. */
  schema: string;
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

export interface Standards {
  tableTypes: TableType[];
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
  description?: string;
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
  /** Runtime-only identity used by the editor; never written to YAML. */
  uid?: string;
  name: string;
  code: string;
  codeLocked?: boolean;
  type: string;
  areas: string[];
  description?: string;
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
  x: number;
  y: number;
}

/** Layout of a diagram: `all` for the whole model, otherwise the id of an area. */
export interface Diagram {
  id: string;
  nodes: DiagramNode[];
}

export interface Model {
  manifest: ModelManifest;
  standards: Standards;
  glossary: Glossary;
  areas: Area[];
  tables: Table[];
  diagrams: Diagram[];
}

export interface Warning {
  message: string;
}
