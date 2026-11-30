# DWH Studio – user guide

English · **[Česky](uzivatelska-prirucka.md)**

This guide is for everyone who models a data warehouse in DWH Studio. It does not assume any programming
knowledge; it helps to know what a table and a primary key are and what git does.

The screenshots show the application in Czech. The button and tab names in the text are the English ones.

**Contents**

1. [Before you start](#before-you-start)
2. [First run](#first-run)
3. [How the application is laid out](#how-the-application-is-laid-out)
4. [Basic terms](#basic-terms)
5. [Tables](#tables)
6. [Importing tables](#importing-tables)
7. [Diagram](#diagram)
8. [Mappings](#mappings)
9. [Data flow and impact of a change](#data-flow-and-impact-of-a-change)
10. [Model checks](#model-checks)
11. [Outputs](#outputs)
12. [Settings, glossary and standards](#settings-glossary-and-standards)
13. [Working with git](#working-with-git)
14. [Keyboard shortcuts](#keyboard-shortcuts)
15. [Working offline](#working-offline)
16. [Troubleshooting](#troubleshooting)

## Before you start

You need three things:

- **Microsoft Edge or Google Chrome.** The application reads and writes files in a folder on your computer,
  and only these browsers can do that. Firefox and Safari can open the demo only.
- **The `dwh-studio.html` file.** That is the whole application. Nothing is installed.
- **A folder for the model**, ideally in a clone of a git repository. The model is a set of text files
  (YAML), so it is versioned like code. The application does not control git itself: you commit, push and
  switch branches in your own tool, for example VS Code.

## First run

1. Open `dwh-studio.html` with a double click. If it opens in another browser, drag the file into an Edge or
   Chrome window.
2. Choose one of the options:
   - **Try the demo model** opens an example model of a bank with 26 tables. Nothing is saved, so you can
     try anything.
   - **Open a folder with a model…** opens your model. The browser asks for permission to read and write the
     folder; confirm it.
   - When you pick an empty folder, the application offers to create a new model with the default standards
     and glossary.
   - **Recently opened** offers the folders you worked with before (eight at most). The cross removes a
     folder from the list; nothing changes on the disk.

![Welcome screen](img/uvod.png)

In the top right corner you switch the **language** (CZ, EN, ES, FR) and the **dark mode**. The browser
remembers both.

## How the application is laid out

![Table editor](img/tabulka.png)

- **The dark top bar** is the same everywhere: tabs (Diagram, Tables, Mappings, Outputs, Checks, Areas,
  Settings), search, the number of check findings, and saving on the right.
- **The bar below the tabs** belongs to the view that is open. Filters and options are on the left, actions
  on the right.
- **The left panel** is only a list (of tables, of mappings). Click an item to show it on the right.

When you need more room, both can be hidden. The **☰** button in the top left corner (or `Alt+B`) hides and
restores the left panel. The **▴** button (or `Alt+H`) folds the top bar into a thin strip with the model
name; click the strip to bring the bar back. The application remembers the setting.

Change the width of the left panel by dragging its right edge, and the width of a column in the column grid
by dragging the right edge of its heading. A double click on the edge restores the original width.

Mark a table you often return to with the star **☆** in the header of its editor. Favourite tables and the
five most recently opened ones are then at the top of the list, above the layers. This applies to this
browser; it is not saved in the model.

### Saving

Changes are not saved automatically. Until you save them, the button in the top right corner shows
**Save (n)** with the number of changed files.

- **Changes (n)** shows exactly what saving will change, line by line.
- **Save** (or `Ctrl+S`) writes the files to the folder.
- **↶ and ↷** (or `Ctrl+Z` and `Ctrl+Shift+Z`) undo and redo a step.
- **Reload** loads the model from the folder, for example after switching a branch.

When you close the tab with unsaved work, the browser keeps it and offers to restore it the next time you
open the same model.

### Search

**Search** (`Ctrl+K`) finds a table, a column, a mapping, a glossary term or a tab. It can also run a
command: type, say, "new tab" and Enter opens the new table form, whichever tab you are on.
**Find and replace** (`Ctrl+H`) rewrites text in names, descriptions or SQL across the model and shows
beforehand what it will change.

## Basic terms

| Term | What it means |
|---|---|
| **Layer** | A schema in the database. The default layers are STG, REF, CORE, HIST and MART. |
| **Table type** | Determines the layer, the prefix or suffix of the code, and the mandatory columns. Default types: staging, domain, historized (SCD2), reference, dimension, fact. |
| **Standard columns** | Columns a table gets from its type: the surrogate key `<CODE>_KEY`, audit columns (insert time, batch ID…), and validity from–to for history. They are edited in the type, not in the table. |
| **Glossary** | A list of English terms and their abbreviations. A code is built from an English name according to it: `Customer Account Opening Date` → `CUST_ACC_OPEN_DT`. |
| **Area** | A logical group of tables (Customer, Accounts…). A table can belong to several areas. It has no effect on the schemas in the database. |
| **Mapping** | A description of how one table is loaded: from where, in what way, and what each column is filled with. |
| **BK** | Business key. Rows are matched by it during loading. |

Descriptions of tables and columns are written separately in **English and Czech**. They are labels, not
sentences, so they do not end with a period.

Codes of tables and columns may contain only letters without diacritics, digits and the underscore, and
must not start with a digit. They go into the SQL as they are.

## Tables

### New table

On the **Tables** tab click **+ New table** (`Alt+N`), enter an English name and choose a type. The code is
generated from the name according to the glossary, and the type adds the standard columns.

When the name contains a word that is not in the glossary, the application marks it and offers to add it to
the glossary with one click. You can also overwrite the code by hand; it is then no longer generated from
the name.

### Columns

- Add a new column in the row below the grid (`Alt+C`): type an English name and confirm with Enter.
- The data type is **logical**: `string(n)`, `text`, `integer`, `bigint`, `decimal(p,s)`, `date`,
  `timestamp`, `boolean`. It is converted to the types of a particular database only when the SQL is
  generated.
- **Several columns from Excel at once:** copy cells in Excel in the order name, code, type, PK, BK, Null,
  EN description, CZ description (the first columns are enough, the code may stay empty) and paste them into
  the new column field. A block pasted into a cell of the grid overwrites the fields from that cell to the
  right and down; it skips the standard columns. Undo the step with `Ctrl+Z`.
- Click anywhere in a cell to start editing it. `Enter` moves to the same field one row down.
- Change the order by dragging the handle on the left, with the arrow buttons, or with `Alt+↑` and `Alt+↓`.
- Ticking several rows brings up bulk edits (type, NULL, move, delete).
- **Standard columns** are folded under the first thin row of the grid. Click it to unfold them.
- The **Usage** column says in how many tables there is a column with the same code. Click it to open the
  [Columns](#columns-across-the-model) view.

### Relations

In the **Relations** section choose the parent table and click **+ Add relation**. Missing foreign key
columns are added to the table automatically.

### Historization

For a domain table, the **+ History** button creates a historized table (`CUST` → `CUST_H`) with validity
from–to. Its columns are then synchronised automatically whenever the original table changes.

### Other actions

- **Duplicate** creates a copy of the table under a new name.
- In the **Mappings** section you can create a **follow-up table** together with its mapping in one step,
  for example a domain table from a staging table, or a dimension from a domain table.
- **Bulk** in the bar above the list lets you select several tables and change their area, status or type at
  once.
- **Status** (Draft, Done, Approved) and **Note for the team** are for coordination within the team. They do
  not go into the database.

### Columns across the model

The **Columns** sub-tab shows all columns of the model by code: in how many tables the column is, what type
it has, and how it is described in each place.

![Column usage](img/sloupce.png)

A column described differently in different tables is highlighted. Click a row to unfold it; you can fix the
description at each occurrence, or give one description to all of them with **Use everywhere**.

## Importing tables

The **Import…** button (`Alt+I`) on the Tables tab takes three kinds of input:

- **`CREATE TABLE` statements** pasted into the text field, several at once if you like.
- **A list of columns** copied, for example, from Excel: name, data type, optionally NOT NULL and a
  description.
- **An Excel workbook (.xlsx)** with several tables and the relations between them. The
  **Download the template** button gives you a workbook with the sheets Tables, Columns and Relations and a
  small example.

Before creating anything, the application shows a preview and lists what it could not assign. For staging,
the names from the source are kept as codes; for the other types the codes are generated from the glossary.

## Diagram

![Diagram with a selected table](img/diagram-vyber.png)

In the bar you choose **what** is drawn:

- **Whole model**, **Whole model by areas** (areas as coloured frames), **Data lineage** (arrows following
  the mappings from the sources to the data marts), or a single area.
- **Layer** limits the diagram to one schema.

![Data lineage](img/datova-linie.png)

### Working in the diagram

- Move a table by dragging it. **The layout is saved with the model**, so others see it too.
- Zoom with the mouse wheel, pan by dragging the canvas. `+`, `−` and `0` do the same from the keyboard.
- A double click (or `Enter`) opens the table in the editor.
- `Shift+click` or `Shift+drag` selects several tables.

### What is connected to a table

After you select a table, only the table itself, the tables tied to it and the relations between them stay
prominent. The rest fades. In the **View** menu you choose whether to highlight only direct relations,
indirect ones too, or nothing.

**Show only…** reduces the diagram to a selected part: the selected tables, their data flow, their
neighbours, or everything connected to them directly and indirectly. The cross in the label brings back the
whole diagram. The layout in this focused view is temporary and is not saved.

### Layout and export

**Lay out…** arranges the tables automatically: by layers (columns from left to right), or by relations
(related tables together regardless of layers). **Export SVG** downloads the diagram as an image.

## Mappings

A mapping says how one table is loaded.

![Mapping](img/mapping.png)

1. On the **Mappings** tab choose the target table in the bar and click **+ New mapping** (`Alt+N`).
2. Choose the **load pattern**:

   | Pattern | What it does |
   |---|---|
   | Full load | Empties the table and fills it again with the whole result. |
   | Incremental | Only appends the result. |
   | Merge / SCD1 | By the business key, inserts new rows and overwrites changed ones. |
   | SCD2 | A change closes the validity of the current version and inserts a new one. |

3. Add the **sources** (tables of the model, or external ones) and write the **Source SQL**: a query that
   returns the source rows. The **SQL skeleton from the sources** button prepares a default `SELECT`.
4. Enter an **expression** for each target column. Refer to the result of the Source SQL with the alias
   `SRC`, for example `SRC.CUST_NUM`. The **Match with the sources by name** button fills in whatever it can.

Standard columns without an expression are filled by the load pattern: timestamps, batch ID, validity and
hash. The surrogate key is generated by the database.

### Run parameters

In the Source SQL and in expressions you can use `{{BATCH_ID}}` and `{{LOAD_TS}}`. They are replaced with
real values at run time. For the load date write `CAST({{LOAD_TS}} AS DATE)`, not `CURRENT_DATE`.

### SQL check while typing

Tick **check the SQL in DuckDB** to have the query and the expressions verified continuously against the
tables of the model. A function DuckDB does not know is reported as an error even if it works in the target
database.

### After renaming

When you rename a table or a column, the relations, sources and target columns of mappings are adjusted
automatically. Hand-written Source SQL is not rewritten on its own: the application offers
**Show and rewrite the SQL** at the top, with a preview of the changes.

## Data flow and impact of a change

The table editor has two sections that answer the questions "where does it come from" and "what happens if
I change it".

**Data flow** draws a graph: on the left everything the table is loaded from through mappings, on the right
everything that is loaded from it further on. Use the selection above the graph to switch from the table to
a single column.

![Data flow](img/tok-dat.png)

**Impact of a change** lists what depends on the table and on each column: relations, mappings, derived
columns, tables further down the flow, the historized table and the test data.

![Impact of a change](img/dopad-zmeny.png)

The same list is shown in the dialog **before deleting** a table or a column. Deleting removes neither
relations nor mappings; they stay in the model broken, and Checks reports them. A column nothing depends on
is deleted without asking.

## Model checks

The model is checked continuously. Findings have three levels:

- **Error** – the model is broken (duplicate code, relation to a table that does not exist, invalid code).
- **Warning** – a probable mistake (a word not in the glossary, a description ending with a period, relation
  columns of different types).
- **Recommendation** – what the model lacks to be complete (descriptions, keys, mappings).

Findings are visible where they arose: the row of a column has a coloured stripe and the reason is written
right in the cell, a field in the properties card has a frame, a table in the diagram has a mark. An empty
description carries the text "⚠ description missing".

![Checks](img/kontrola.png)

The **Checks** tab shows all findings together, by rule or by table. Warnings and recommendations can be
switched off; errors cannot. The **Remove periods from descriptions** button fixes the periods in the whole
model at once.

## Outputs

### Generated SQL

The DDL of the whole model, the load order, the load SQL of all mappings and the data quality checks for the
chosen dialect.

![Generated SQL](img/sql.png)

- In the **Options** menu you switch on `CREATE SCHEMA`, foreign keys and descriptions as comments in the
  database, and enter the values of the run parameters.
- **Save the SQL to the folder of the model** writes the files to `generated/<dialect>/`: `ddl`, `load`,
  `tests` and `orchestration` (the load plan and an Airflow DAG). They can then be versioned together with
  the model.

Hand-written Source SQL and expressions are not translated between dialects.

### Version comparison

Shows what has changed in the model against the last saved state or against another folder (for example a
clone with the `main` branch), and generates a change script: `CREATE` for new tables and `ALTER` for changed
ones. Deletions are in the script only as comments until you explicitly switch them on.

### Test in DuckDB

Creates the tables of the model in a database right in the browser, loads the test data and runs the
mappings in the order given by their sources.

![Test in DuckDB](img/test.png)

1. Select a table on the left (typically a staging or reference table) and enter rows in the **Test data**
   section. You can paste cells from Excel into the grid.
2. Click **▶ Run the test from the start**. Each step shows whether it passed and how many rows the table
   has.
3. After editing the data run **Next batch**: it verifies updates and new SCD2 versions.
4. In the **Expected result** section you can enter what the table should contain after the test. The test
   reports any difference.

An **SQL console** for your own queries over the result is included.

The test runs in the DuckDB dialect. Source SQL and expressions run as they are written, so a function
specific to another database may fail in the test even though it works in the target. The database is
closed: a query can neither read from the internet nor write to it.

### Documentation

A data dictionary for people who do not work with the tool: the diagram, tables by layer with their columns,
descriptions, relations and loading.

![Documentation](img/dokumentace.png)

- The **Scope** is the whole model, one layer or one area.
- In **Options** you switch on the draft mode (with statuses and notes), the Source SQL and the glossary.
- **Download HTML** gives a single file you can send, print or save as a PDF. **Download CSV…** gives a list
  of columns or tables for Excel.

The generated documentation takes names and descriptions from the model as they are; it is not translated.

## Settings, glossary and standards

The **Settings** tab has three parts.

**Model settings** – name and description, the default SQL dialect, the layer scheme, the separator and the
maximum length of a code, the template for mapping names (default `{layer}_{table}_{pattern}`, for example
`CORE_CUST_MERGE`), automatic saving of the generated SQL, and the pull request offer.

**Glossary** – terms and abbreviations. The **Try a name** field shows what code a name produces. Terms can
be imported from a CSV or from cells copied from Excel. After a change to the glossary, the
**Regenerate the codes in the model** button adjusts the codes that were not entered by hand.

**Standards** – the layer scheme and the table types.

- The *layer scheme* determines which schemas the tables belong to. Three are prepared:
  STG/REF/CORE/HIST/MART, L0/L1/L2 and Bronze/Silver/Gold. You can create your own.
- The *table types* determine the mandatory columns. After saving, a change to a type is applied to all
  tables of that type.

## Working with git

The application does not control git; it only works alongside it.

- **The branch** is shown in the top bar next to the model name. Switch it in your own tool and click
  **Reload** in the application.
- When files in the folder change outside the application (a branch switch, an edit in an editor), the
  application points it out when you return to the window, and asks before overwriting.
- You **commit and push** in your own tool. Each object has its own file, so the differences are small and
  readable.
- **Pull request:** once switched on in Settings (the Git group), there is a **Pull request ↗** link next to
  the branch that opens the page for creating one on GitHub or in Azure DevOps. The branch must be pushed
  first.

The usual procedure: a new branch in git → edits in the application → Save → commit and push → pull request.

What the files look like and how to resolve a merge conflict is described in
[Model format](format-modelu.md) (in Czech).

## Keyboard shortcuts

The full overview opens in the application with the `?` or `F1` key.

| Where | Shortcut | What it does |
|---|---|---|
| Everywhere | `Ctrl+S` | save the model |
| Everywhere | `Ctrl+K` | search the model |
| Everywhere | `Ctrl+H` | find and replace |
| Everywhere | `Ctrl+Z`, `Ctrl+Shift+Z` | undo, redo |
| Everywhere | `Alt+←`, `Alt+→` | previous, next view |
| Everywhere | `Alt+1` to `Alt+7` | tabs in the top bar |
| Everywhere | `Alt+B`, `Alt+H` | hide or show the list on the left, the top bar |
| Everywhere | `/` | jump to the search in the view bar |
| Tables, Mappings | `Alt+N` | new table, new mapping |
| Tables | `Alt+I` | import |
| Table | `Alt+C` | new column |
| Table | `Alt+PageUp`, `Alt+PageDown` | previous, next section |
| Column grid | `Enter`, `Shift+Enter` | the same field one row down, up |
| Column grid | `Alt+↑`, `Alt+↓` | move the column |
| Column grid | `Alt+Delete` | remove the column |
| Diagram | `+`, `−`, `0` | zoom in, zoom out, fit |
| Diagram | `Enter`, `F`, `Esc` | open the table, data flow of the selected, cancel the focused view or the selection |

On a Mac, use `⌘` instead of `Ctrl` and `⌥` instead of `Alt`.

## Working offline

The application works without a connection. It uses the internet in two cases only, and both can be avoided:

- **The new version check.** Without a connection it is silently skipped.
- **The DuckDB database for the test** (about 36 MB) is downloaded from `cdn.jsdelivr.net` on the first test
  run. On a network that blocks this server, unfold the "DuckDB" row on the Test tab, download the two listed
  files on another computer, put them in one folder and select it with the **Use a local folder…** button.
  The application remembers the folder.

Before they run, the downloaded database files are compared with a fingerprint stored in the application; a
modified file is not run.

## Troubleshooting

**I see a Czech text saying the application did not start ("aplikace se nespustila").**
You opened `index.html`, which is a source file for developers. Open `dwh-studio.html`.

**The "Open a folder" button is missing.**
The browser cannot work with a local folder. Use Edge or Chrome.

**The browser asks for permission when opening a folder.**
That is fine. Without the write permission the model cannot be saved.

**After switching a branch I see the old model.**
Click **Reload**.

**Checks reports that a code is not a valid identifier.**
The code contains a space, a hyphen or diacritics, or starts with a digit. No SQL is generated for such a
table until you fix the code.

**The test reports an error for a function that works in my database.**
The test runs in DuckDB. A function of another dialect may not exist there. An error in the test does not
mean an error in the target.

**`CURRENT_DATE` fails in the test.**
DuckDB in the browser lacks the required extension, and the application deliberately does not download it.
Use `CAST({{LOAD_TS}} AS DATE)`.

**The documentation does not open in a new window.**
The browser blocked the pop-up window. Allow pop-ups for this page, or download the documentation.

**The new version notice never appears.**
The check works only when the application repository is public and has a newer version released.
