# DWH Studio

A data warehouse modelling tool that runs in the browser with nothing to install. The model is stored as
YAML files in your own git repository, so it is versioned, branched and reviewed through pull requests just
like code.

English · **[Česky](README.cs.md)**

![Data model diagram](docs/img/en/diagram.png)

## What it does

- **Model** – tables of standard types (staging, domain, historized SCD2, reference, dimension, fact),
  columns, relationships, subject areas and a glossary that generates codes from English names.
- **Diagram** – the whole model, by subject area, or data lineage; highlighting of related tables, a focused
  view of a selected part, automatic layout, SVG export.
- **Mappings** – how a table is loaded: load pattern (full, incremental, merge, SCD2), sources, Source SQL
  and an expression for every column.
- **Generated SQL** – DDL and load statements for Oracle, MS SQL, Databricks, Snowflake, PostgreSQL and
  DuckDB, load order, an Airflow DAG and data quality checks.
- **Tests in the browser** – tables, test data and mappings run in DuckDB right in the browser, with no
  server and no database.
- **Model checks** – errors, warnings and recommendations are shown directly at the table, the column and in
  the diagram.
- **Data flow and change impact** – where a table or column is loaded from, what is loaded from it, and what
  breaks when you rename or delete it.
- **Documentation** – a data dictionary with a diagram as a single HTML file, lists as CSV.
- **Import** – tables from `CREATE TABLE`, from a list of columns, or from an Excel workbook including
  relationships.
- **Version comparison** – what changed against another branch, and a migration script (`CREATE`, `ALTER`).

## Getting started

The application is a single file, **`dwh-studio.html`**. It needs no installation, no server and no Node.js.

1. Download `dwh-studio.html` (from the root of this repository or from [Releases](../../releases)).
2. Open it with a double click in **Microsoft Edge** or **Google Chrome**. Other browsers cannot work with a
   local folder.
3. Click **Open a folder with a model…** and pick a folder in a clone of your repository. An empty folder becomes a
   new model.

To try the application without a model of your own, click **Try the demo model**. The example model is also
in the [`example-model/`](example-model) folder.

The application is available in English, Czech, Spanish and French; the language switch is in the top bar.

## Documentation

The user guide is in English and Czech; the other documents are currently in Czech only.

| Document | For whom |
|---|---|
| [User guide](docs/user-guide.md) | everyone who models in the application |
| [Model format](docs/format-modelu.md) | those who read or edit the YAML files and resolve git conflicts |
| [Development](docs/vyvoj.md) | developers of the application |
| [Security](SECURITY.md) | what the application does with data and how to report a vulnerability |
| [Changelog](CHANGELOG.md) | what is new in each version |

## Data and privacy

- The model and the test data stay on your computer. The application sends them nowhere.
- The application connects to two addresses only: GitHub, to check for a new version, and
  `cdn.jsdelivr.net`, from which the DuckDB database (about 36 MB) is downloaded on the first test run. Both
  can be avoided, see the [user guide](docs/user-guide.md#working-offline).
- Details are in [SECURITY.md](SECURITY.md).

## Licence

DWH Studio is freely available under the [MIT License with the Commons Clause](LICENSE). The author is
Michal Kalian.

- **You may** use the application free of charge (including at work and in a company), modify it and
  redistribute it.
- **You may not** sell it: neither the application itself nor a paid service (hosting, support) whose value
  derives mainly from it.
- Copies must keep the author attribution and the licence text. The `dwh-studio.html` file carries both.

Because of the ban on selling, this is not open source as defined by the OSI; the source code is public,
though. The text in the [LICENSE](LICENSE) file is authoritative.

The licences of the libraries the application is built from are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Support the development

DWH Studio is built in my free time and is free of charge. If it saves you work, you can support the
development with a small contribution at [ko-fi.com/michalkalian](https://ko-fi.com/michalkalian).

## Project status

SQL for DuckDB and PostgreSQL is verified by execution. SQL for Oracle, MS SQL, Databricks and Snowflake
comes from the same templates but has not been run in those databases yet; try it out before you deploy it.

The new version check uses the public GitHub API, so it works only while the application repository is
public.
