# Security

English · **[Česky](SECURITY.cs.md)**

## What the application does with your data

DWH Studio is a single HTML file that runs in your browser. It has no server and no account.

- **The model and the test data stay on your computer.** The application reads and writes only the folder
  you pick yourself and for which you confirm the permission to the browser.
- **Unsaved work in progress** and preferences (language, dark mode) are stored in the browser storage.
- **The application itself connects to two addresses only:**
  - `api.github.com` – to find out whether a newer version has been released. Nothing about your model is
    sent.
  - `cdn.jsdelivr.net` – to download the DuckDB database on the first test run. Before they run, the
    downloaded files are compared with a SHA-256 fingerprint stored in the application; a modified file is
    not run.

  Both connections can be avoided, see [working offline](docs/user-guide.md#working-offline). The built
  application does not allow any other address (Content Security Policy).
- **The "Pull request" link** only opens a page of your hosting service in the browser. The application has
  no access to your GitHub or Azure DevOps account and sends nothing on your behalf.

## A model from someone else

A model is a set of text files and can come from anywhere: from someone else's repository, in a pull
request, in an Excel workbook. The application takes that into account:

- Texts of the model are shown as text in the application and in the generated documentation, never as page
  code.
- Names and descriptions get into the generated SQL and the Airflow DAG only as a single-line comment or as
  a string.
- A table code, column code or data type that is not a valid identifier does not get into the SQL at all.
  No SQL is generated for such a table, and the model check reports it as an error.
- The test database in the browser has no access to the network or to files, and this setting cannot be
  changed by a query.
- The CSV export neutralises cells that a spreadsheet would run as a formula.
- The import from an Excel workbook has size limits.

**What the application cannot guard:** the Source SQL and the column expressions of a mapping are code. They
run as they are written – in the test in the browser and later in your database, where you deploy the
generated load. Read the mappings in someone else's model or in a pull request as carefully as any other
code.

## Known limitations

- The application is a single file with its scripts inside, so the Content Security Policy has to allow
  inline scripts. It restricts where code can be loaded from and where data can be sent, not the execution
  of a script in the page itself.
- A page opened from the disk shares the browser storage with other locally opened HTML files. Another such
  file can read or change the backup of unsaved work. Do not open HTML files from untrusted sources from the
  disk.
- The generated SQL is verified by execution only in DuckDB and PostgreSQL. For Oracle, MS SQL, Databricks
  and Snowflake only its text is checked.
- The application is tested in Chrome; Edge uses the same engine but is not tested separately.

## Reporting a vulnerability

Please do not publish a security issue in a regular issue. Use
[private vulnerability reporting](../../security/advisories/new) in this repository. State the version of
the application (it is on the welcome screen), the browser and the steps to reproduce the issue; ideally
also a small model that shows it.
