# Model format

English · **[Česky](format-modelu.md)**

A model is a folder of text files. This document is for those who read the files in git, review pull
requests, resolve conflicts, or want to process the files with a tool of their own. You do not need to know
it for everyday work; the files are written by the application.

## Folders and files

```
dwh-model.yaml                 model name, format version, SQL dialect, naming, layer scheme, disabled checks
standards/table-types.yaml     table types, their mandatory columns, and the layer schemes
glossary/glossary.yaml         glossary: English term → abbreviation
areas/<id>.yaml                one file per area
tables/<CODE>.yaml             one file per table (columns and relations)
diagrams/<id>.yaml             positions of the tables in a diagram
mappings/<id>.yaml             one file per mapping
testdata/<CODE>.csv            test data of a table
testdata/<CODE>.expected.csv   expected content of a table after the test
generated/<dialect>/…          generated SQL (optional; the application only writes it, never reads it)
```

Each object has its own file so that the differences in git stay small and two people working on different
tables do not get in each other's way. Keys are in `snake_case`.

An example is in the [`example-model/`](../example-model) folder.

## `dwh-model.yaml`

```yaml
name: Ukázkový model – banka
description: "Ukázka DWH Studio: zákazník, účet, produkt, transakce, číselníky, historie a datamart."
format_version: 10
saved_with: 0.44.0
sql_dialect: snowflake
naming:
  separator: _
  max_length: 30
  mapping_template: "{layer}_{table}_{pattern}"
layer_scheme: dwh
disabled_checks: []
```

| Key | Meaning |
|---|---|
| `format_version` | Version of the format. The application converts an older model when loading it; it refuses a newer one and asks for an update. |
| `saved_with` | Version of the application that last saved the model. |
| `sql_dialect` | Default dialect: `oracle`, `mssql`, `databricks`, `snowflake`, `postgres`, `duckdb`. |
| `naming` | Separator of abbreviations, maximum length of a code, and the template for mapping IDs. |
| `layer_scheme` | ID of the active layer scheme from the standards. |
| `disabled_checks` | Warnings and recommendations that are switched off. |

## Table

```yaml
id: tyl5kgy13uv
name: Customer
code: CUST
type: domain
areas:
  - customer
  - account
columns:
  - id: s1yxlop01nb
    name: Customer Key
    code: CUST_KEY
    type: bigint
    nullable: false
    origin: standard
    pk: true
    description_en: Surrogate key
    description_cz: Surrogate klíč
  - id: co1nkadqll1
    name: Customer Number
    code: CUST_NUM
    type: string(20)
    nullable: false
    origin: user
    bk: true
relations:
  - name: CUST_REF_CNTRY_FK
    to: REF_CNTRY
    columns:
      - from: CNTRY_KEY
        to: CNTRY_KEY
    cardinality: N:1
```

- **`id`** of a table and of a column is permanent and does not change on renaming. The version comparison
  and the change script use it to recognise a rename, even between branches. Do not change it when editing by
  hand; when copying a column leave it out, it is filled in automatically.
- **`type`** of a table is the ID of a type from the standards. The first area in `areas` is the main one.
- **`origin`** of a column: `standard` (given by the table type), `user` (your own), `historized` (taken from
  the domain table into the history). The application regenerates `standard` and `historized` columns, so a
  manual edit is overwritten.
- **`code_locked: true`** means the code was entered by hand and is not generated from the name.
- **`type`** of a column is logical: `string(n)`, `text`, `integer`, `bigint`, `decimal(p,s)`, `date`,
  `timestamp`, `boolean`.
- There are always two descriptions, `description_en` and `description_cz`, and they do not end with a
  period.
- Codes (`code`, names in relations) may contain only letters without diacritics, digits and the underscore.

## Mapping

```yaml
id: CORE_CUST_MERGE
target: CUST
pattern: merge
description: Zákazníci ze stagingu CRM, dohledání klíče země.
sources:
  - table: STG_CUST
    alias: S
  - table: REF_CNTRY
    alias: C
columns:
  - target: CUST_NUM
    expression: SRC.CUST_NUM
source_sql: |
  SELECT …
```

- **`pattern`**: `full`, `incremental`, `merge`, `scd2`.
- **`columns`** contains only the columns that have an expression. Expressions refer to the result of
  `source_sql` with the alias `SRC`.
- **`id_locked: true`** means a manually entered ID; otherwise the ID follows the template from the settings,
  and renaming the table changes the file name too.
- **`detect_deletes: true`** marks a complete source: rows missing from it are marked as deleted.
- `source_sql` and the expressions are code and run as they are written. Read them as code in a pull request.

## Other files

- **Area** (`areas/<id>.yaml`): `id`, `name`, `description`, `color`.
- **Diagram** (`diagrams/<id>.yaml`): positions of the tables. `all` is the whole model, `_areas` the model by
  areas, `_lineage` the data lineage, anything else is the ID of an area. A stand-in for a table in an area
  other than its main one also has `area`.
- **Test data** (`testdata/<CODE>.csv`): the first row holds the column codes, the following rows the values.
  The separator is a comma or a semicolon; an empty value is NULL.
- **Standards** (`standards/table-types.yaml`): `table_types` with the mandatory columns
  (`mandatory_columns`; each can have a `role`, by which the load fills it in automatically) and
  `layer_schemes`.

## Merge conflicts

Because each object has its own file, conflicts arise only when two people edit the same table or mapping.

- **Tables and mappings:** resolve them as an ordinary text conflict. Make sure no column stays in the file
  twice and no `id` appears twice in the same table.
- **Diagrams** (`diagrams/`) contain positions only. On a conflict, feel free to take one version whole.
- **The glossary** is a single file; two new terms in the same place are resolved by keeping both.
- **`generated/`:** do not resolve it by hand. Take either version and generate the SQL again in the
  application.

After resolving, open the model in the application and look at the **Checks** tab. It reports broken
references (a relation to a column that does not exist, a mapping to a table that does not exist) as errors.
