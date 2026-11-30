# Developing DWH Studio

English · **[Česky](vyvoj.md)**

For developers of the application. Users need none of this; the `dwh-studio.html` file is enough for them.

## What you need

- **Node.js 24** or newer (the scripts run directly from `.ts`).
- **Chrome or Edge** for the browser tests. Without one, those tests are skipped.

```bash
npm install
npm run dev              # development server at http://localhost:5173
npm test                 # unit tests of the core
npm run build            # type check, build and copy to dwh-studio.html
npm run test:e2e         # tests of the built dwh-studio.html in the browser (build first)
npm run example-model    # regenerates example-model/
npm run docs:screenshots # regenerates the screenshots in docs/img (build first); add `-- en` for docs/img/en
```

## How the application is built

A static single-page application in React and TypeScript. Vite builds it into a **single file**,
`dwh-studio.html`, which is opened from the disk (`file://`). No server, no code downloaded at run time.

```
dwh-studio.html      the built application (generated, but committed)
index.html           entry point for Vite (development only)
src/core/            logic without a user interface, covered by unit tests
src/defaults/        default table types and glossary of a new model
src/storage/         access to the folder (File System Access API) and in-memory storage for the demo
src/ui/              React components; the model state is held by useModelStore.ts
src/i18n/texts.ts    translations of the interface
e2e/                 tests of the built application in the browser
example-model/       example model (generated)
scripts/             build helper scripts
docs/                documentation
```

The only external interface library is CodeMirror 6 for the SQL editor. The diagram is custom SVG. The
DuckDB-WASM database for the test is not part of the file; it is downloaded at run time and verified against
a fingerprint in `src/core/engine.ts`.

A detailed description of the decisions, modules and rules is in [`CLAUDE.md`](../CLAUDE.md) in the root of
the repository (in Czech). Read it before you change anything; most of the rules below come from it.

## Rules worth knowing in advance

**The built file belongs in the commit.** After every code change run `npm run build` and commit
`dwh-studio.html` too. CI verifies that it is up to date.

**The model is never changed in place.** Every change goes through `mutate` in `useModelStore.ts`; undo/redo
and the detection of changed files depend on it.

**Interface texts are written in Czech and wrapped in a translation call.**

```ts
t('Uložit ({n})', { n: files.length })            // text with a parameter
tp(n, 'tabulka', 'tabulky', 'tabulek')            // form by count
tx('Sloupce')                                      // constant outside render, translated when shown
tj('Uloženo v souboru {file}.', { file: <code>x</code> })  // sentence with an element inside
```

The Czech text is the key into `src/i18n/texts.ts`, where each row holds the translations in the order
English, Spanish, French. The `i18n.test.ts` test fails until a new text has all three. Do not assemble a
sentence from pieces. Nothing the user enters is translated, nor are the generated SQL and the documentation
of the model.

**Controls belong in the view bar.** Filters and options on the left, actions on the right (`ViewBar`). The
bar should stay a single row of selects and buttons; occasional options belong in the `BarMenu` menu.

**Dialogs go through `ask`.** Do not use the browser's `confirm`, `prompt` or `alert`.

**Colours only through CSS variables** in `styles.css`, otherwise the dark mode breaks.

**The model is untrusted input.** It can come in someone else's repository. Text of the model may enter
HTML, SQL, Python, CSV and file names only through the functions in `src/core/safe.ts`; see
[SECURITY.md](../SECURITY.md) and `src/core/security.test.ts`.

**A change of the model format** means raising `MODEL_FORMAT_VERSION` and adding a migration to `yamlio.ts`.

**Documentation is bilingual.** `README.md`, `SECURITY.md` and the documents in `docs/` exist in English and
in Czech; change both versions together.

## Tests

| Suite | Command | What it verifies |
|---|---|---|
| Unit | `npm test` | The core. The generated SQL is actually run in DuckDB and in an embedded PostgreSQL. |
| Browser | `npm run test:e2e` | The built `dwh-studio.html` opened from `file://` in Chrome, with the folder replaced by fake storage and the network blocked. Every outgoing request is a test failure. |
| Security | part of both | A "hostile model" whose texts try to escape into HTML, SQL and Python. |

Verify interface behaviour with a test in `e2e/`, not by hand. Each test gets its own browser.

SQL for Oracle, MS SQL, Databricks and Snowflake is not verified by execution; the tests check only its text.

## Releasing a new version

1. Raise `version` in `package.json` and add a section to `CHANGELOG.md`. After an update it is shown to
   users in the "What's new" window.
2. Run `npm test`, `npm run build` and `npm run test:e2e`.
3. Commit, including `dwh-studio.html`.
4. Create and push the tag `v<version>`, for example `v0.44.0`.

After the tag is pushed, the `.github/workflows/release.yml` workflow runs the tests, verifies that the tag
matches the version in `package.json`, and creates a GitHub Release with the `dwh-studio.html` file and the
notes from `CHANGELOG.md`.

Running applications ask about a new release through the public GitHub API. With a private repository this
does not work, and the application silently skips the check.

## Continuous integration

On every push to `main` and on a pull request, the `.github/workflows/ci.yml` workflow runs the unit tests,
the build and the browser tests, and verifies that the committed `dwh-studio.html` matches the sources.
