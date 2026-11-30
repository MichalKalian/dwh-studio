# Vývoj DWH Studia

**[English](development.md)** · Česky

Pro vývojáře aplikace. Uživatelé nic z toho nepotřebují; jim stačí soubor `dwh-studio.html`.

## Co potřebujete

- **Node.js 24** nebo novější (skripty se spouštějí přímo z `.ts`).
- **Chrome nebo Edge** pro testy v prohlížeči. Bez něj se tyto testy přeskočí.

```bash
npm install
npm run dev              # vývojový server na http://localhost:5173
npm test                 # jednotkové testy jádra
npm run build            # kontrola typů, sestavení a kopie do dwh-studio.html
npm run test:e2e         # testy sestaveného dwh-studio.html v prohlížeči (nejdřív build)
npm run example-model    # přegeneruje example-model/
npm run docs:screenshots # přegeneruje snímky v docs/img (nejdřív build); s `-- en` anglické do docs/img/en
```

## Jak je aplikace postavená

Statická jednostránková aplikace v Reactu a TypeScriptu. Vite ji sestaví do **jednoho souboru**
`dwh-studio.html`, který se otevírá z disku (`file://`). Žádný server, žádné stahování kódu za běhu.

```
dwh-studio.html      sestavená aplikace (generovaná, ale commitnutá)
index.html           vstup pro Vite (jen pro vývoj)
src/core/            logika bez uživatelského rozhraní, pokrytá jednotkovými testy
src/defaults/        výchozí typy tabulek a glosář nového modelu
src/storage/         přístup ke složce (File System Access API) a úložiště v paměti pro demo
src/ui/              komponenty Reactu; stav modelu drží useModelStore.ts
src/i18n/texts.ts    překlady rozhraní
e2e/                 testy sestavené aplikace v prohlížeči
example-model/       ukázkový model (generovaný)
scripts/             pomocné skripty sestavení
docs/                dokumentace
```

Jediná externí knihovna rozhraní je CodeMirror 6 pro editor SQL. Diagram je vlastní SVG. Databáze DuckDB-WASM
pro test není součástí souboru; stahuje se za běhu a ověřuje proti otisku v `src/core/engine.ts`.

Podrobný popis rozhodnutí, modulů a pravidel je v [`CLAUDE.md`](../CLAUDE.md) v kořeni repozitáře. Než začnete
něco měnit, přečtěte si ho; většina pravidel níže z něj vychází.

## Pravidla, která je dobré znát předem

**Sestavený soubor patří do commitu.** Po každé změně kódu spusťte `npm run build` a commitněte i
`dwh-studio.html`. CI ověřuje, že je aktuální.

**Model se nikdy nemění na místě.** Každá změna jde přes `mutate` v `useModelStore.ts`; na tom stojí Zpět/Znovu
i zjišťování změněných souborů.

**Texty rozhraní se píšou česky a obalují překladem.**

```ts
t('Uložit ({n})', { n: files.length })            // text s parametrem
tp(n, 'tabulka', 'tabulky', 'tabulek')            // tvar podle počtu
tx('Sloupce')                                      // konstanta mimo render, přeloží se až při zobrazení
tj('Uloženo v souboru {file}.', { file: <code>x</code> })  // věta s prvkem uvnitř
```

Český text je klíč do `src/i18n/texts.ts`, kde má každý řádek překlady v pořadí angličtina, španělština,
francouzština. Test `i18n.test.ts` neprojde, dokud nový text nemá všechny tři. Větu neskládejte z kousků.
Nepřekládá se nic, co vkládá uživatel, ani generované SQL a dokumentace modelu.

**Ovládání patří do lišty pohledu.** Filtry a volby vlevo, akce vpravo (`ViewBar`). Lišta má zůstat jeden řádek
výběrů a tlačítek; občasné volby patří do nabídky `BarMenu`.

**Dialogy přes `ask`.** Nepoužívejte `confirm`, `prompt` ani `alert` prohlížeče.

**Barvy jen přes proměnné CSS** ve `styles.css`, jinak se rozbije tmavý režim.

**Model je nedůvěryhodný vstup.** Může přijít v cizím repozitáři. Text modelu smí do HTML, SQL, Pythonu, CSV
a názvů souborů jen přes funkce v `src/core/safe.ts`; viz [SECURITY.cs.md](../SECURITY.cs.md) a
`src/core/security.test.ts`.

**Změna formátu modelu** znamená zvýšit `MODEL_FORMAT_VERSION` a přidat migraci do `yamlio.ts`.

**Dokumentace je dvojjazyčná.** `README.md`, `SECURITY.md` a dokumenty v `docs/` existují anglicky a česky;
měňte vždy obě verze.

## Testy

| Sada | Příkaz | Co ověřuje |
|---|---|---|
| Jednotkové | `npm test` | Jádro. Vygenerované SQL se skutečně spouští v DuckDB a ve vestavěném PostgreSQL. |
| V prohlížeči | `npm run test:e2e` | Sestavený `dwh-studio.html` otevřený z `file://` v Chrome, se složkou nahrazenou falešným úložištěm a se zablokovanou sítí. Každý požadavek ven je chyba testu. |
| Bezpečnostní | součást obou | „Nepřátelský model“, jehož texty se snaží uniknout do HTML, SQL a Pythonu. |

Chování rozhraní ověřujte testem v `e2e/`, ne ručně. Každý test dostává vlastní prohlížeč.

SQL pro Oracle, MS SQL, Databricks a Snowflake se spuštěním neověřuje; testy kontrolují jen jeho text.

## Vydání nové verze

1. Zvyšte `version` v `package.json` a doplňte sekci do `CHANGELOG.md`. Ta se po aktualizaci ukáže uživatelům
   v okně „Co je nového“.
2. Spusťte `npm test`, `npm run build` a `npm run test:e2e`.
3. Commitněte včetně `dwh-studio.html`.
4. Vytvořte a pushněte tag `v<verze>`, například `v0.44.0`.

Workflow `.github/workflows/release.yml` po pushnutí tagu spustí testy, ověří, že tag odpovídá verzi
v `package.json`, a vytvoří GitHub Release se souborem `dwh-studio.html` a poznámkami z `CHANGELOG.md`.

Běžící aplikace se na nové vydání ptají přes veřejné GitHub API. U soukromého repozitáře to nefunguje
a aplikace kontrolu tiše přeskočí.

## Průběžná integrace

Workflow `.github/workflows/ci.yml` při každém pushi do `main` a u pull requestu spustí jednotkové testy,
sestavení, testy v prohlížeči a ověří, že commitnutý `dwh-studio.html` odpovídá zdrojům.
