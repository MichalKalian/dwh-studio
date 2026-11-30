# DWH Studio – instrukce pro Claude

## Cíl projektu
Webový modelovací nástroj pro datové sklady podobný PowerDesigneru. Model se ukládá jako YAML do git
repozitáře. Autor (Michal) píše česky, takže odpovídej česky. Texty UI jsou česky, kód a komentáře anglicky.

## Závazná rozhodnutí
- **Žádná instalace pro uživatele.** Aplikace je statická SPA sestavená do jednoho souboru `dwh-studio.html`
  (vite-plugin-singlefile), který se otevře dvojklikem v Edge nebo Chrome. Žádný server, Node ani npm
  u uživatelů. Node/npm je jen pro vývoj. `dwh-studio.html` je commitnutý v kořeni repa, `npm run build`
  ho přegeneruje a CI hlídá, že je aktuální. **Po každé změně kódu spusť `npm run build` a commitni i
  `dwh-studio.html`.**
- **Model je oddělený od aplikace.** Je to obyčejná složka s `dwh-model.yaml` v kořeni, v tomto nebo jiném
  repu a v libovolné větvi. Aplikace k ní přistupuje přes File System Access API (Edge/Chrome). Větve
  uživatel přepíná v gitu (VS Code) a v aplikaci klikne na „Znovu načíst“.
- **Upozornění na novou verzi:** aplikace volá GitHub Releases API (`MichalKalian/dwh-studio`) a po
  aktualizaci ukáže sekci z `CHANGELOG.md` v okně „Co je nového“. Při každé verzi zvyš `version` v
  `package.json` a doplň sekci do `CHANGELOG.md`. Release vznikne pushnutím tagu `v<verze>`
  (`.github/workflows/release.yml`).
- **Změny na disku mimo aplikaci:** `session.disk` drží otisk souborů při načtení/uložení (`diskState` a
  `externalChanges` v `yamlio.ts`). `checkDisk` (při návratu do okna) a `save` porovnají disk s otiskem;
  `save` bez `overwrite` vrátí seznam změn a nic nezapíše, `App.tsx` se zeptá a uloží s `overwrite`.
- **Nic kromě enginu DuckDB se nestahuje.** Soubory enginu (CDN i lokální složka) se čtou v hlavním vlákně a
  ověřují proti `DUCKDB_DIGESTS` v `src/core/engine.ts` (při změně verze balíčku přepočítej otisky, hlídá test).
  Každé připojení má vypnuté automatické stahování rozšíření (`OFFLINE` v `duckdb.ts`), proto v ukázkovém
  modelu nepoužívej funkce závislé na ICU (`CURRENT_DATE`); datum načtení je `CAST({{LOAD_TS}} AS DATE)`.
- **Standardy se editují v aplikaci** (záložka Standardy: `LayerSchemesEditor.tsx`, `TableTypesEditor.tsx`), vždy
  jako koncept uložený najednou. Uložení typu tabulky volá `saveTableType` → `regenerateModel` v
  `src/core/rebuild.ts`, který přegeneruje tabulky typu a vše, co na ně odkazuje. Jakoukoli novou změnu
  standardů nebo glosáře veď přes `regenerateModel`, ne ručním přepisem tabulek.
- **Standardy podle best practice** (vlastní standardy uživatel nemá). Vrstvy jsou STG, REF, CORE, HIST a MART,
  typy tabulek stage, domain, historized (SCD2), reference, dimension a fact. Povinné sloupce (`<KÓD>_KEY`,
  auditní sloupce) jsou definované v `src/defaults/table-types.yaml`. K doménové tabulce lze vygenerovat
  historizovanou `<KÓD>_H`, která se automaticky synchronizuje.
- **Glosář:** kód tabulky/sloupce se generuje z anglického názvu (longest-match, víceslovné pojmy mají přednost,
  spojeno `_`). Výchozí glosář pro bankovnictví, pojišťovnictví a energetiku je v `src/defaults/glossary.yaml`
  (446 pojmů, unikátní EN i zkratky, hlídá test).
- **Oblasti:** tabulka může patřit do více oblastí. Diagram existuje pro celý model (`all`), pro celý model
  seskupený podle oblastí (`_areas`, rámce oblastí, `layoutByAreas` v `diagram.ts`) a pro každou oblast.
  Třetí pohled je datová linie (`_lineage`, `src/core/lineage.ts`): hrany jsou zdroje → cíl mappingů.
  V diagramu podle oblastí je tabulka zakreslená ve své hlavní oblasti (první v `areas`, `mainArea`) a s volbou
  „tabulku v každé její oblasti“ (předvolba prohlížeče) i jako zástupce v ostatních. Diagram proto pracuje
  s boxy (`DiagramBox`, klíč `boxKey` = kód tabulky, u zástupce `KÓD@oblast`), ne přímo s tabulkami; uzel
  zástupce má v YAML navíc `area`.
- **Automatické rozložení diagramu** (`diagram.ts`): `layoutDiagram` řadí vrstvy zleva doprava, dlouhou vrstvu láme do více sloupců
  (`columnLimit`, `splitColumns`) a související tabulky drží u sebe (`relatedOrder`); `layoutByRelations` skládá bloky podle vazeb
  bez ohledu na vrstvy. Uložené pozice (`diagrams/<id>.yaml`) mají vždy přednost, rozložení se týká jen tabulek bez pozice nebo
  výslovného „Rozložit“. Michal nechce jeden dlouhý sloupec tabulek stejného typu.
- **Zvýraznění v diagramu:** po výběru tabulky zůstává výrazné jen to, co s ní souvisí (`relatedTables` v `diagram.ts`, předvolba
  `diagramHighlight`: `direct` / `all` / `off`); ostatní boxy mají `dim`, vazby třídu `d-rel dim`. Nepřímé vazby jdou zvlášť nahoru
  (na co tabulka odkazuje) a zvlášť dolů (co odkazuje na ni), směry se nemíchají.
- **Výřez diagramu** (`focus` v `DiagramView.tsx`): uživatel zobrazí jen vybrané tabulky, jejich tok dat nebo sousedy. Výřez má
  vlastní dočasné rozmístění (`focus.nodes`), do `model.diagrams` se z něj nic neukládá.
- **Vrstvy = schémata v databázi (fyzický model), oblasti = jen logické celky** (upřesnění od Michala).
  Typ tabulky má svou vrstvu (`layer`: STG, REF, CORE, HIST, MART) a žádné vlastní schéma. Členění vrstev
  (`layer_schemes` ve standardech, aktivní v `layer_scheme` manifestu) tyto vrstvy řadí do schémat
  STG/…/MART, L0/L1/L2 nebo Bronze/Silver/Gold; kód vrstvy je název schématu (`schemaOf` v
  `src/core/layers.ts`). Při změně členění se odkazy `schéma.tabulka` v Source SQL přepíšou
  (`followSchemaChanges`). Členění se edituje v `src/ui/LayerSchemesEditor.tsx` jako koncept uložený najednou
  (ne po klávesách, jinak by se Source SQL přepisovalo přes mezistavy); pravidla jsou v `schemeProblems`.
- **Stabilní ID:** tabulka má `uid` (v YAML `id`), sloupec `id` (unikátní v rámci tabulky). Nové vznikají
  náhodně (`newUid`), standardní sloupec má ID své šablony, sloupec zkopírovaný do historizované tabulky ID
  zdrojového sloupce. Cokoli bez ID doplní `ensureIds` v `tables.ts` deterministicky z kódu (volá se při
  načtení a po každém `mutate`), takže starý model dostane ve všech větvích stejná ID. Při kopírování sloupce
  do téže tabulky ID nekopíruj. Přejmenování poznává `columnRenames` podle ID; pozice se bere jen u sloupců
  bez ID a u standardních sloupců po změně šablony.
- **Popisy:** tabulky, sloupce a šablony sloupců mají `description_en` a `description_cz`, nikdy jedno `description`.
  Popis je popisek, ne věta: **nekončí tečkou** (přání Michala; platí pro EN i CZ, pro výchozí standardy i ukázkový model).
  Hlídá to kontrola `description_period`, hromadně opraví `stripDescriptionPeriods` v `tables.ts`.
- **Kontroly:** každé pravidlo je v katalogu `CHECKS` ve `validate.ts` (id, úroveň error/warning/info, skupina).
  Nález může nést `columns` (kódy sloupců) a `relation` (index vazby); podle nich UI značí řádky mřížek a sloupce v diagramu
  (`columnFindings`, `relationFindings`, komponenta `FindingMark`). Značí se jen chyby a varování, doporučení ne.
  Nález s `field` (`TableField`) zvýrazní pole v kartě vlastností tabulky (`fieldFindings`), tam včetně doporučení.
  Nález s `columnField` patří jedné buňce mřížky sloupců (`cellFindings`): buňka je podtržená a důvod je napsaný pod hodnotou,
  chybějící popis jako text v prázdném poli. Michal chce vidět rovnou, co je špatně, ne jen značku s nápovědou.
  Nové pravidlo přidej tam; varování a doporučení jde vypnout (`disabled_checks` v manifestu), chyby ne.
- **Ovládání (přání Michala: jednotně, ne někdy nahoře a někdy vlevo):** nahoře se ovládá, vlevo se jen vybírá objekt.
  Každý pohled dává své ovládací prvky do lišty pod záložkami přes `ViewBar` (`src/ui/ViewBar.tsx`, portál do `.bar-slot`
  v `App.tsx`, kde jsou i podzáložky): filtry, hledání a volby vlevo, akce `align="right"`, formulář otevřený z lišty jako
  `className="wide"` (druhý řádek). Do levého panelu (`.sidebar`) ani do panelů na stránce nové ovládání nepřidávej.
  **Lišta musí zůstat jeden řádek stejných prvků** (výběry a tlačítka; Michalovi vadila lišta na tři řádky s mixem zaškrtávátek):
  volby, které se nastavují jen občas (jak pohled vypadá), dávej do nabídky `BarMenu` z `ViewBar.tsx` (v diagramu „Zobrazení“),
  ne jako další zaškrtávátka do lišty.
  Akce nad jedním otevřeným objektem (Duplikovat, Smazat) jsou v záhlaví jeho editoru vpravo nahoře.
- **Skrytí levého panelu a horní lišty** (předvolby `hideSidebar`, `hideTopbar` v `App.tsx`, Alt+B a Alt+H): levý panel schová
  třída `.app.no-sidebar`, horní lištu nahradí tenký proužek `.topbar-min` (nese `ref` kvůli `--top-h`). Nový levý seznam
  piš jako `aside.sidebar`, aby se skrýval s ostatními.
- **Vložení bloku z Excelu do mřížky sloupců** (`src/core/pastecolumns.ts`, `pasteBlock` v `TableEditor.tsx`): pořadí polí je
  pořadí mřížky (`PASTE_FIELDS`), blok začíná v poli, kam se vložil; řádky za koncem tabulky jsou nové sloupce (jen když blok
  začíná názvem). Jedna hodnota se nechává prohlížeči. Při změně pořadí sloupců mřížky uprav i `PASTE_FIELDS`.
- **Šířky tažením** (`src/ui/Resize.tsx`): levý seznam (`SideResizer`, proměnná `--side-w` na `.app`) a sloupce mřížky sloupců
  (`ColumnResizer`, `useColumnWidths`). Během tažení se šířka píše přímo do prvku, předvolba se uloží až po puštění.
- **Oblíbené a naposledy otevřené tabulky** (`src/ui/quick.ts`, skupiny `.quick-group` v `TablesView.tsx`): předvolba prohlížeče
  podle složky a názvu modelu, v modelu nejsou. Skupina naposledy otevřených se nemění, dokud je fokus v seznamu (seznam se
  nesmí hýbat pod rukama při procházení šipkami); dožene to při otevření tabulky odjinud nebo při návratu do pohledu.
- **Příkazy v hledání** (`src/ui/commands.ts`): seznam `commands` v `App.tsx` (text přes `tx`); příkaz patřící pohledu přepne
  pohled a zavolá `fireCommand(id)`, pohled ho obslouží v `useCommands`. Novou akci pohledu přidej na obě místa.
- **Naposledy otevřené složky** (`recentFolders`, `rememberRecent` ve `folderStorage.ts`, IndexedDB, nejvýše 8). Falešná složka
  testů se do IndexedDB uložit nedá, takže tohle testy v prohlížeči nepokrývají.
- **Výkon mřížky sloupců je změřený** (2026-11-30, velký demo model, tabulka s 314 sloupci): úhoz trvá asi 26 ms, se 14 sloupci
  asi 15 ms. Vykreslování jen viditelných řádků se proto nedělalo; rozbilo by pohyb klávesnicí a přetahování řádků.
- **Klávesové zkratky:** globální řeší `onKey` v `App.tsx`, zkratky pohledu hook `useKeys` ze `src/ui/shortcuts.tsx` (nespouští se,
  když je otevřený dialog; písmena a číslice bez modifikátoru jen mimo pole, viz `isTyping`). Každou novou zkratku zapiš do
  `SHORTCUTS` tamtéž, z toho se kreslí přehled (klávesa ? nebo F1). Používej `e.code` u kombinací s Alt (na Macu Alt mění znak).
- **Dialogy:** nepoužívej `confirm`, `prompt` ani `alert`. Otázky a hlášky jdou přes `ask` v `src/ui/ask.tsx`
  (`await ask.confirm(text, DELETE)`, `ask.prompt`, `ask.alert`; zobrazuje je `AskHost` v `App.tsx`). Testy v prohlížeči
  na ně odpovídají samy (`__asked` v `e2e/helpers.ts`) a zapisují je do `app.dialogs`.
- **Větev gitu:** `gitBranch` v `src/core/git.ts` čte `.git/HEAD` otevřené složky (`session.branch`, obnovuje `checkDisk`).
  `gitRemote` čte `.git/config` a `pullRequestUrl` z něj a z větve složí adresu stránky pro založení pull requestu (GitHub,
  Azure DevOps); odkaz v liště je za předvolbou prohlížeče `pullRequests` (Nastavení → Git). Aplikace nic neodesílá.
  **Commit z aplikace zatím není**: chtělo by to knihovnu `isomorphic-git` (zápis do `.git` přes File System Access API) a její
  instalaci musí Michal povolit; push z prohlížeče bez serveru nejde (git endpointy GitHubu ani Azure DevOps nemají CORS).
- **Navigace:** horní záložky jsou skupiny (`TABS` v `App.tsx`), pohledy se podzáložkami jsou ve Výstupech
  (SQL, Test, Dokumentace) a Nastavení (model, glosář, standardy). Přechody dělej přes `go()`, aby fungovalo
  tlačítko Zpět. Nový pohled přidej do `VIEWS` i do `TABS`.
- **Výstupy mimo model:** dokumentace (`src/core/docs.ts`, HTML a CSV; rozsah `DocScope` = celý model, vrstva nebo oblast, volba `draft` = návrh se stavy a poznámkami; diagram do ní kreslí `diagramSvg` v `src/core/diagramsvg.ts` bez prohlížeče, geometrii sdílí s `DiagramView` přes `connector`/`rowY` v `diagram.ts`) a vygenerované SQL zapsané do
  `generated/<dialekt>/` (`src/core/outputs.ts`: `ddl`, `load`, `tests`, `orchestration`). Složku `generated/` aplikace jen zapisuje, model z ní nečte.
- **Záloha neuložené práce:** dokud má model neuložené změny, ukládá se koncept do localStorage
  (`src/core/draft.ts`, klíč podle názvu složky a modelu). Při otevření se nabídne obnovení, nikdy se
  neaplikuje sám; uložení, znovunačtení a zavření ho mažou.
- **Změnový skript** (`src/core/migration.ts`): porovnává model s `session.saved` (stav při načtení nebo
  uložení) nebo s modelem z jiné složky. Tabulky se párují přes `uid`, sloupce přes `id`, teprve pak kódem a
  potvrzeným přejmenováním (odhady `suggestRenames` jen pro to, co ID nespáruje).
- **Kontrola SQL při psaní** (`src/core/sqlcheck.ts`, `checkSql` v `src/ui/duckdb.ts`): vlastní připojení a
  připojená stínová databáze `dwh_check` s prázdnými tabulkami modelu, aby se nedotkla testovacích dat.
- **Testování práce se složkou:** v headless prohlížeči jde `window.showDirectoryPicker` nahradit falešným
  úložištěm nad localStorage; tak se dá ověřit otevření, uložení, obnova konceptu i zápis `generated/`.
- **Výkon:** po každém `mutate` běží `changedFiles` a `validateModel`. `changedFiles` serializuje jen objekty, které se
  změnily (`serializeModel(…, cached)` s `yamlCache` podle identity objektu); funguje to jen proto, že se model nikdy
  nemění na místě. Ukládání a koncept serializují vždy načisto. V diagramu je `TableBox` v `memo` a vazby v `useMemo`:
  boxům předávej jen stabilní props (žádné nové funkce ani pole při každém renderu), jinak se při posunu překreslí vše.
- **Historie změn:** každá změna modelu jde přes `mutate` v `useModelStore.ts`, který ukládá předchozí stav pro
  Zpět/Znovu (rychle po sobě jdoucí změny slučuje do jednoho kroku) a sbírá přejmenování. Model neměň jinak.
- **Vzhled (návrh „B · Hustý“, vybral Michal ze tří variant na plátně https://claude.ai/artifact/CU7oDcQa21XTtYjmbbyHzA):**
  nástroj na každodenní práci, hustý a střízlivý. Tmavá horní lišta (`--bar*`), písmo 13 px, rohy 3 px, akcent `--accent`
  (modrozelená), skupiny v seznamech a mřížkách jako pruhy (`--group`), vybraný řádek seznamu vyplněný akcentem.
  Formuláře nastavení piš jako tabulku vlastností (`table.grid.property-grid`: vlastnost, hodnota, význam). Písmo je
  systémové, žádné se nestahuje ani nepřibaluje. Pravidla vzhledu jsou v bloku „Look of the app“ na konci `styles.css`.
- **Barvy jsou tlumené** (přání Michala: žádné syté „pastelky“, má to působit jako firemní nástroj). Paleta typů tabulek
  a oblastí je v `src/core/palette.ts` a `src/defaults/table-types.yaml`; `calmColor` při načtení modelu staršího než
  formát 10 vymění dřívější syté výchozí barvy. Barvu používej střídmě (značka, tenký okraj), ne jako výplň ploch.
- **Jazyk aplikace (CZ + EN, ES, FR; rozhodnutí Michala: jen čeština a tři nejpoužívanější jazyky):** texty v kódu se píšou česky a obalují se `t('Český text', { param })` z
  `src/core/i18n.ts`; český text je klíč do tabulky `src/i18n/texts.ts` (řádek = překlady v pořadí EN, ES, FR).
  Konstanty mimo render značí `tx('…')` a přeloží se až při zobrazení (`t(x.label)`), tvary podle počtu dává
  `tp(n, 'tabulka', 'tabulky', 'tabulek')`. Větu neskládej z kousků, dej ji celou s `{parametry}`; když jsou ve větě prvky
  (`<code>`, odkaz), použij `tj('Text s {kód} uvnitř', { kód: <code>…</code> })` ze `src/ui/rich.tsx`. `i18n.test.ts` hlídá,
  že každý použitý text má všechny tři překlady, že tabulka nemá nepoužité řádky a že sedí `{parametry}`. Jazyk je
  předvolba prohlížeče (`useLanguage` v `prefs.ts`, čte ji `App.tsx`, takže se po změně překreslí vše), výchozí čeština.
  Přeložená je celá aplikace (UI i hlášky jádra: kontroly, problémy generátoru SQL, import, test); každý nový text piš rovnou
  přes `t`/`tx`/`tp` a doplň řádek do `texts.ts`, jinak `i18n.test.ts` neprojde. Proměnnou nepojmenovávej `t` (zastínila by
  překladovou funkci; v lambdách se používá `it`).
  **Nepřekládá se nic, co vkládá nebo může vložit uživatel** (přání Michala): názvy a popisy v modelu, názvy typů tabulek,
  vrstev, oblastí a pojmů glosáře, SQL. Nepřekládá se ani generované SQL včetně komentářů v něm, kostra Source SQL,
  dokumentace (`docs.ts`), změnový skript, šablona importu (`importTemplate`) a `CHANGELOG.md`. Testy (jednotkové i v prohlížeči) běží česky.
- **Bezpečnost: model je nedůvěryhodný vstup** (může přijít v cizím repu, pull requestu nebo sešitu Excelu). Pravidla, která hlídá
  `src/core/security.test.ts` (nepřátelský model `hostileTexts` v `testing.ts`) a test „shows a hostile model…“ v prohlížeči:
  - Text modelu jde do HTML jen přes `escapeHtml`, do atributu `style`/`fill` jen přes `safeColor`, do třídy jen ze známého výčtu.
  - Do SQL a Pythonu jde text modelu jen jako komentář na jednom řádku (`oneLine`, `lines` v `src/core/safe.ts`) nebo jako
    řetězec (`quote` v `commentDdl`, `pyString`). Kódy jdou do SQL tak, jak jsou, proto každý generátor nejdřív volá
    `unsafeNames` a pro tabulku s neplatným identifikátorem nebo typem nic negeneruje; validace to hlásí jako `code_invalid`.
  - Názvy souborů jen přes `fileNameFor`, složka výstupů jen přes `generatedRoot` (neznámý dialekt → `unknown`).
  - CSV pro tabulkový procesor přes `csvText` (vzorce). Klíče YAML `__proto__`/`constructor` se zahazují (`mapKeys`).
  - DuckDB běží s `enable_external_access = false` a `lock_configuration = true` (`CLOSED` v `duckdb.ts`): žádné čtení ani zápis
    přes http, nejde to dotazem vrátit. Nastavuje se jednou po startu; další připojení už `SET` nevolají (zamčeno).
  - Sestavená aplikace má CSP (`vite.config.ts`); nová síťová adresa se musí přidat do `connect-src`, jinak ji prohlížeč zablokuje.
  - **Source SQL a výrazy sloupců jsou kód** a spouštějí se tak, jak jsou napsané; to je záměr, ne díra. Model od cizího autora
    se má číst jako kód.
- **Dopad změny** (`src/core/impact.ts`): `tableImpact` a `columnImpact` vracejí, co na tabulce nebo sloupci závisí (vazby,
  mappingy, odvozené sloupce, tok dat, historie, testovací data; čtení sloupce v Source SQL hledá přes `pendingSqlChanges`).
  Editor tabulky je ukazuje v sekci „Dopad změny“ a před smazáním tabulky nebo sloupce se na ně ptá (`blocking`, `impactLines`).
  Smazání vazby ani mappingy nemaže, nechá je rozbité; novou destruktivní akci napoj na stejný dotaz.
- **Užití sloupců** (`src/core/columnusage.ts`, pohled `ColumnsView.tsx`, podzáložka u Tabulek): sloupce se stejným kódem jsou
  tentýž údaj; pohled ukazuje počet užití, výskyty a popisy a `unifyDescriptions` dá jeden popis všem výskytům (jen sloupcům
  `origin: user`, standardní a historizované se řídí typem a zdrojovou tabulkou). V mřížce sloupců je počet užití ve sloupci „Užití“.
- **Sbalení standardních sloupců:** v mřížkách sloupců (tabulka, mapping) je to první tenký řádek `StandardRow`
  (`src/ui/StandardRow.tsx`), ne zaškrtávátko nad mřížkou (přání Michala). Předvolba je společná (`hideStandardColumns`).
- **Předvolby prohlížeče** (tmavý režim, skrytí standardních sloupců, sbalená karta vlastností tabulky) jsou v localStorage (`src/ui/prefs.ts`),
  ne v modelu. Barvy piš jen přes CSS proměnné ve `styles.css`, jinak se rozbije tmavý režim; diagram je
  barví třídami `d-*` a export do SVG je převádí na atributy.
- **Mappingy:** mapping (`mappings/<id>.yaml`, ID vzniká ze šablony `naming.mapping_template`, výchozí
  `{layer}_{table}_{pattern}`, např. `CORE_CUST_MERGE`; ručně zadané ID má `id_locked`, viz `renameMappings`) má cílovou tabulku, vzor
  plnění (full load, incremental, merge/SCD1, SCD2), zdroje, Source SQL a výraz pro každý cílový sloupec.
  Výrazy se na výsledek Source SQL odkazují aliasem `SRC`, standardní sloupce bez výrazu doplní vzor plnění. SQL dialekt (oracle, mssql, databricks, snowflake, postgres, duckdb) se
  nastavuje globálně v `dwh-model.yaml` (`sql_dialect`) a mapping ho může přepsat. Ručně psané Source SQL se
  mezi dialekty nepřekládá. Generované SQL/DDL vznikne z logických typů a šablon pro každý dialekt.
  Přejmenování tabulky nebo sloupce se do mappingů propisuje hned (`followTableChanges`: cíl, zdroje, cílové
  sloupce). Text Source SQL se při přejmenování **nepřepisuje automaticky**: kód se mění po znacích a mezistavy
  by SQL poškodily. Přejmenování se sbírají v `session.renames` (`src/core/sqlrewrite.ts`) a přepíšou se až po
  potvrzení v dialogu s náhledem; když se tím změní název výstupního sloupce dotazu, následují ho i výrazy `SRC.<sloupec>`
  (`SqlChange.expressions`). Automaticky se přepisuje jen schéma při změně členění vrstev.
- **Generované SQL** (`src/core/sqlgen.ts`): DDL z logických typů a plnicí SQL z mappingů. Rozdíly dialektů
  jsou v tabulce `SPECS` (typy, identity, MERGE vs. UPDATE+INSERT, IS DISTINCT FROM, hash, alias v UPDATE).
  Popisy jdou do DDL jako komentáře jen na vyžádání (`DdlOptions.comments` = jazyk); test a kontrola SQL je negenerují.
  Klíč generuje identity, sekvence vzniká jen v DuckDB.
  Význam standardních sloupců určuje `role` v šablonách ve `standards/table-types.yaml` (`columnRoles`
  v `tables.ts`), nikdy ne kód sloupce. Parametry běhu jsou zástupné symboly `{{BATCH_ID}}` a `{{LOAD_TS}}`;
  `withParams` je dosazuje i do Source SQL a výrazů sloupců a `scanSql` je při přepisu SQL nechává být.
  Testy v `sqlgen.test.ts` spouštějí vygenerované SQL v DuckDB (`@duckdb/node-api`, jen dev závislost),
  `postgres.test.ts` ve skutečném PostgreSQL (`embedded-postgres`, jen dev závislost). SQL pro Oracle,
  MS SQL, Databricks a Snowflake není ověřené spuštěním.
- **Pořadí plnění a orchestrace** (`src/core/loadplan.ts`): `loadPlan` staví na `orderMappings` a přidává závislosti
  (`dependsOn` = mappingy plnící zdroje) a etapy (mappingy stejné etapy mohou běžet souběžně). Do
  `generated/<dialekt>/orchestration/` se zapisuje `load_plan.json` a `airflow_dag.py`. Databricks job se negeneruje:
  SQL úlohy Databricks neumějí textově dosadit `{{LOAD_TS}}` jako výraz, chtělo by to jiný styl parametrů.
- **Kontroly kvality dat** (`src/core/quality.ts`): odvozené z modelu (PK, BK, vazby), každá je dotaz vracející
  porušující klíče. Běží v testu jako krok `quality` (jen u neprázdných tabulek) a zapisují se do
  `generated/<dialekt>/tests/`. NOT NULL se nekontroluje, to vynucuje DDL.
- **Testy v prohlížeči** (`e2e/`, `npm run test:e2e`, puppeteer-core nad nainstalovaným Chromem/Edge):
  pouštějí sestavený `dwh-studio.html` z `file://` s falešnou složkou nad localStorage a zablokovanou sítí
  (každý požadavek ven je chyba testu). Bez prohlížeče se přeskočí. Chování UI ověřuj tady, ne ručními skripty.
- **Testování SQL zdarma:** DuckDB-WASM přímo v prohlížeči (záložka Test). JS API (`@duckdb/duckdb-wasm` s Apache
  Arrow, dev závislost) je **přibalené** v aplikaci; samotný engine (worker a wasm, 36 MB) se načítá za běhu
  z jsDelivr nebo z lokální složky (`src/ui/duckdb.ts`, `DUCKDB_WASM_VERSION` musí odpovídat verzi balíčku).
  Ze stránky `file://` worker nesmí načíst blob URL, proto se mu lokální wasm posílá zprávou a jeho `fetch`
  se přesměruje. Testovací data jsou CSV v
  `testdata/<KÓD>.csv` (`src/core/testdata.ts`), běh testu řídí `runModelTest` v `src/core/testrun.ts` přes
  rozhraní `SqlEngine` (v testech ho plní DuckDB pro Node). **Pozor:** DuckDB-WASM nemá rozšíření ICU, takže
  třeba `CAST(CURRENT_TIMESTAMP AS DATE)` v prohlížeči selže, i když v Node projde. Změny testu proto ověř
  i v prohlížeči. Později volitelně Databricks Free Edition nebo PostgreSQL (z prohlížeče omezené kvůli CORS).
- **Git:** commituj a pushuj **rovnou do `main`, bez PR a bez feature větví** (výslovné přání uživatele).
  Commit message piš česky.

## Architektura a struktura repa
```
dwh-studio.html          hotová aplikace (generovaná, commitnutá)
index.html               vstup pro Vite (jen pro vývoj; samostatně ukáže návod)
src/core/                logika bez UI, pokrytá testy (core.test.ts)
  types.ts               doménové typy, MODEL_FORMAT_VERSION
  codegen.ts             GlossaryIndex – generování kódů z glosáře
  tables.ts              tvorba tabulek, povinné sloupce, historizace, přejmenování referencí
  rebuild.ts             přegenerování modelu po změně standardů nebo glosáře, pravidla typů tabulek (rebuild.test.ts)
  sqlrewrite.ts          přepis Source SQL po přejmenování tabulek a sloupců
  lineage.ts             datová linie z mappingů (hrany, úrovně, rozložení), celý tok tabulkou nebo sloupcem (`dataFlow`, kreslí `src/ui/FlowGraph.tsx`)
  importer.ts            import tabulek z DDL nebo seznamu sloupců, převod fyzických typů na logické
  xlsx.ts, workbook.ts   čtení a zápis .xlsx bez knihovny (vlastní ZIP, `DecompressionStream`), import více tabulek
                         s vazbami ze sešitu: listy se poznají podle záhlaví (`HEADERS`), šablona `importTemplate` (workbook.test.ts)
  derive.ts              navazující tabulka s mappingem (flow.test.ts pokrývá lineage, import, derive, mřížku)
  diff.ts, search.ts     rozdíl textů po řádcích, hledání v modelu (tools.test.ts)
  sqlformat.ts, compare.ts, replace.ts  formátování SQL, porovnání verzí, najít a nahradit (batch3.test.ts)
  diagramsvg.ts          diagram jako samostatné SVG (pro dokumentaci)
  docs.ts, outputs.ts    dokumentace modelu (HTML s diagramem, CSV), vygenerované SQL do složky modelu (outputs.test.ts)
  migration.ts           změnový skript (CREATE/ALTER) mezi dvěma verzemi modelu
  mapsource.ts           mapování cílových sloupců ze sloupců zdrojových tabulek
  draft.ts, glossaryio.ts, sqlcheck.ts  záloha neuložené práce, import glosáře, kontrola SQL (assist.test.ts)
  diagram.ts             rozložení diagramu, rozměry boxů
  layers.ts              členění vrstev (STG/CORE/MART, L0/L1/L2, medallion)
  mappings.ts            mappingy: tvorba, výrazy sloupců, zdroje ze SQL, přejmenování
  sqlgen.ts              generování DDL a plnicího SQL pro každý dialekt (sqlgen.test.ts)
  loadplan.ts, quality.ts  plán plnění (závislosti, etapy, Airflow DAG), kontroly kvality dat z modelu (plan.test.ts)
  testdata.ts            testovací data: CSV → INSERT, vzorek dat, přejmenování
  testrun.ts             běh testu: DDL → testovací data → mappingy (testrun.test.ts)
  yamlio.ts              model ⇄ YAML (jeden soubor na objekt, snake_case klíče), migrace formátu
  validate.ts            kontrola modelu: katalog pravidel CHECKS
  safe.ts                ochrana textů modelu na cestě do SQL, HTML, CSV a názvů souborů (security.test.ts)
  version.ts             porovnání verzí, kontrola GitHub Releases
  engine.ts              verze a otisky souborů DuckDB-WASM
  git.ts                 větev gitu ze složky modelu (`.git/HEAD`)
  edit.ts                úprava tabulky v modelu a vše, co ji následuje (`applyTableUpdate`; volá ji store i velký příklad)
  example.ts, newModel.ts  ukázkový a nový model; `createExampleModel` = plný model pro demo a example-model/
                         (26 tabulek, 15 mappingů), `createCoreExample` = malé jádro, o které se opírají testy,
                         `createLargeExample` = plný model čtyřikrát (104 tabulek) pro zkoušení velkého modelu
src/defaults/            výchozí table-types.yaml a glossary.yaml
src/storage/             FolderStorage (File System Access API), MemoryStorage (demo)
src/ui/                  React komponenty; stav v useModelStore.ts (tabulky identifikuje uložené `uid`, mappingy runtime `uid`)
  SqlEditor.tsx          editor SQL (CodeMirror 6, jediná externí UI knihovna)
example-model/           ukázkový model (generuje `npm run example-model`)
e2e/                     testy hotové aplikace v prohlížeči (helpers.ts = falešná složka, app.e2e.ts)
scripts/                 create-example-model.ts, copy-build.ts (spouští Node 24 přímo z .ts)
```
Formát modelu: `dwh-model.yaml`, `standards/table-types.yaml`, `glossary/glossary.yaml`, `areas/<id>.yaml`,
`tables/<KÓD>.yaml`, `diagrams/<id>.yaml`, `mappings/<id>.yaml` a `testdata/<KÓD>.csv`. YAML klíče jsou snake_case a převádějí se automaticky
(`toYaml`/`fromYaml`). **Pozor:** kódy (např. `CUST_H`) nikdy nepoužívej jako klíče YAML map, převod je
rozbije. Používej seznamy objektů. Při změně formátu zvyš `MODEL_FORMAT_VERSION` a přidej migraci do
`migrateManifest` (manifest) nebo `migrateStandards` (standardy).

Bez externích UI knihoven kromě CodeMirroru 6 pro editor SQL (`src/ui/SqlEditor.tsx`): diagram je vlastní SVG,
styly jsou v `src/ui/styles.css`. Udržuj soubor malý (dnes ~1,3 MB, z toho CodeMirror asi 400 kB a DuckDB API s Arrow asi 210 kB).

## Licence
MIT s dodatkem Commons Clause (rozhodnutí Michala: volně šiřitelné, ale nikdo to nesmí prodávat), autor Michal Kalian (`LICENSE`; jméno a rok jsou i ve `vite.config.ts`). Sestavení vkládá do `dwh-studio.html` úvodní
komentář s autorem, licencí a přibalenými knihovnami a generuje `THIRD_PARTY_NOTICES.md` z modulů, které jsou opravdu
v balíčku (commituj ho spolu s `dwh-studio.html`). Přidání knihovny s jinou než permisivní licencí (GPL apod.) by zveřejnění
zkomplikovalo; nejdřív se zeptej.

**Příspěvky:** odkaz „Podpořit vývoj“ na úvodní obrazovce a v README vede na Ko-fi (`SUPPORT` ve `vite.config.ts`,
tlačítko Sponsor u repa zapíná `.github/FUNDING.yml`). Je to jen odkaz, do `connect-src` nepatří.

## Dokumentace
`README.md` (úvod pro GitHub, **anglicky**, výchozí) a `README.cs.md` (totéž česky; měň vždy oba), `docs/uzivatelska-prirucka.md` (pro uživatele, se snímky z `docs/img`) a její anglický překlad `docs/user-guide.md` (měň vždy obě; názvy tlačítek ber z anglických textů v `texts.ts`),
`docs/format-modelu.md` (YAML soubory a konflikty v gitu; anglicky `docs/model-format.md`), `docs/vyvoj.md` (pro vývojáře; anglicky `docs/development.md`) a `SECURITY.md` (anglicky, výchozí pro GitHub) se `SECURITY.cs.md` (česky; měň vždy oba).
Při změně ovládání nebo přidání funkce uprav i příručku; snímky přegeneruje `npm run docs:screenshots` (české do `docs/img`) a `npm run docs:screenshots -- en` (anglické do `docs/img/en` pro `user-guide.md`)
(`e2e/screenshots.ts`, po `npm run build`). Dokumentace je česky a anglicky; každý dokument má obě verze a mění se vždy spolu.

## Příkazy
```bash
npm install
npm run dev            # vývojový server (http://localhost:5173)
npm test               # vitest – unit testy jádra
npm run test:e2e       # testy dwh-studio.html v prohlížeči (po npm run build)
npm run build          # typecheck + build + kopie do dwh-studio.html
npm run example-model  # přegeneruje example-model/
```
Před commitem: `npm test` a `npm run build` musí projít.

## Roadmapa
1. ✅ 0.1 – kostra, standardy, glosář, editor tabulek, oblasti, vazby, validace, kontrola verzí
2. ✅ 0.2 – diagram datového modelu (barvy podle typu, PK/FK/BK, crow's foot, oblasti, export SVG)
3. ✅ 0.3 – mappingy (vzor plnění, zdroje, Source SQL, výrazy sloupců, dialekt), editor SQL v CodeMirroru
4. ✅ 0.4 – generování DDL a plnicího SQL (full, incremental, merge, SCD2) pro každý dialekt, záložka SQL
5. ✅ 0.5 – DuckDB-WASM: záložka Test (DDL, testovací data z CSV, mappingy po dávkách, SQL konzole)
   ✅ 0.6 – tmavý režim, popisy EN/CZ, rychlé přidání do glosáře, skrytí standardních sloupců, členění
   vrstev, standard pojmenování mappingů, záložka Kontrola s vypínatelnými pravidly
   ✅ 0.7 – vrstva je schéma v databázi (členění vrstev určuje schémata v DDL a plnění)
   ✅ 0.8 – editace členění vrstev v aplikaci (záložka Standardy)
   ✅ 0.9 – diagram celého modelu seskupený podle oblastí s rámci oblastí
   ✅ 0.10 – volba zakreslit tabulku v každé její oblasti (zástupci)
   ✅ 0.11 – editace typů tabulek v aplikaci (záložka Standardy)
   ✅ 0.12 – Zpět/Znovu, přehled neuložených změn, hledání (Ctrl+K), přepis Source SQL po přejmenování
   ✅ 0.13 – datová linie, import tabulek z DDL, navazující tabulka s mappingem, hromadné úpravy sloupců,
   testovací data v mřížce
   ✅ 0.14 – méně záložek, Zpět/Vpřed mezi pohledy, editor tabulky po sekcích, výběr více tabulek a hledání
   v diagramu, dokumentace modelu, uložení vygenerovaného SQL do složky modelu
   ✅ 0.15 – změnový skript (ALTER), mapování ze sloupců zdroje, záloha neuložené práce, import glosáře,
   kontrola SQL při psaní
   ✅ 0.16 – linie sloupců, smazání ve zdroji, očekávané výsledky testu, formátování SQL, porovnání verzí,
   kopie a hromadné akce, najít a nahradit, stavy a poznámky, automatické ukládání SQL, DuckDB offline
   ✅ 0.17 – rozšířený ukázkový model s úplným tokem STG → MART (example.test.ts ho celý spouští v DuckDB)
   ✅ 0.18 – spolehlivost: upozornění na změny na disku, ověření otisku DuckDB, žádné stahování rozšíření,
   testy v PostgreSQL a v prohlížeči
   ✅ 0.19 – stabilní ID tabulek a sloupců v YAML (formát 9)
   ✅ 0.20 – popisy jako komentáře v DDL (`commentDdl`, `tableScript` v `sqlgen.ts`), celý skript tabulky v editoru
   ✅ 0.21 – plán plnění s etapami a Airflow DAG, kontroly kvality dat z modelu (v testu i v `generated/`)
   ✅ 0.22 – nová dokumentace: vždy s diagramem, rozsah (model, vrstva, oblast), režim návrhu
   ✅ 0.23 – tlumená paleta barev v aplikaci i dokumentaci (formát 10)
   ✅ 0.24 – výkon: zjišťování změn bez serializace celého modelu (`yamlCache` v `yamlio.ts`), memoizovaný diagram, souběžné čtení složky
   ✅ 0.25 – velký demo model (104 tabulek) pro zkoušení výkonu a ovládání
   ✅ 0.26 – jednotné ovládání: lišta pohledu pod záložkami (`ViewBar`), levý panel jen jako seznam
   ✅ 0.27 – oddálený diagram s kódy tabulek a přehledovou mapou, sbalitelné vrstvy v seznamech, výrazy následují přejmenované výstupy SQL
   ✅ 0.28 – větev gitu v horní liště, vlastní dialogy místo systémových
   ✅ 0.29 – Test v DuckDB jako seznam vlevo (průběh, konzole, tabulky se stavem) a detail vpravo (data, testovací data, očekávaný výsledek, kroky)
   ✅ 0.30 – nový vzhled celé aplikace (návrh B: tmavá lišta, kompaktní řádky, tabulka vlastností v Nastavení)
   ✅ 0.31 – import více tabulek včetně vazeb ze sešitu Excelu (.xlsx), šablona sešitu ke stažení
   ✅ 0.32 – zvýraznění nálezů kontrol v mřížkách a diagramu, graf toku dat tabulkou a sloupcem (záložka Tok dat)
   ✅ 0.33 – výřez diagramu (výběr, tok dat, sousedé), zvýraznění polí v kartě vlastností, popisy bez tečky na konci
   ✅ 0.34 – základ vícejazyčnosti: přepínač jazyka, přeložená horní lišta a úvodní obrazovka
   ✅ 0.35 – nálezy kontrol přímo v buňkách mřížky sloupců, klávesové zkratky s přehledem (`src/ui/shortcuts.tsx`), jazyky zúžené na CZ, EN, ES, FR
   ✅ 0.36 – celá aplikace přeložená do EN, ES a FR (1 026 textů), včetně hlášek kontrol
   ✅ 0.38 – užití sloupců napříč modelem a sjednocení jejich popisů (pohled Sloupce)
   ✅ 0.39 – rozložení diagramu do více sloupců na vrstvu a rozložení podle vazeb
   ✅ 0.40 – odkaz na založení pull requestu z aktuální větve (GitHub, Azure DevOps), zapíná se v Nastavení
   ✅ 0.41 – zvýraznění tabulek a vazeb souvisejících s vybranou tabulkou, výřez na vše propojené
   ✅ 0.42 – lišty všech pohledů na jednom řádku (nabídka Možnosti), oddálení diagramu pro stovky tabulek, celé věty v překladech
   ✅ 0.43 – dopad změny: co závisí na tabulce a sloupci, dotaz s výpisem před smazáním
   ✅ 0.44 – bezpečnostní prověrka: uzavřená DuckDB, ochrana generovaného SQL a dokumentace proti vloženému obsahu, CSP
   ✅ 0.45 – skrytí levého seznamu a sbalení horní lišty (Alt+B, Alt+H)
   ✅ 0.46 – (0.46.1: README, příručka a SECURITY i anglicky) vložení sloupců z Excelu, šířky tažením, oblíbené a naposledy otevřené tabulky, příkazy v hledání, naposledy otevřené složky
6. Distribuce: první GitHub Release (tag `v<verze>`), aby fungovalo upozornění na novou verzi.
   U soukromého repa nefunguje kontrola verzí bez tokenu, proto zvaž veřejné repo aplikace.
7. Později: napojení na vzdálené repo přes API.
