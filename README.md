# DWH Studio

Webový modelovací nástroj pro datové sklady (podobný PowerDesigneru). Model se ukládá jako YAML soubory
v git repozitáři, takže každá větev může mít vlastní verzi modelu a změny se slučují přes pull requesty.

## Funkce (verze 0.17)

- **Diagram datového modelu**: tabulky barevně podle typu, sloupce s PK/FK/BK, vazby s kardinalitou
  (crow's foot) a historizace. Diagram pro celý model i pro každou oblast, přetahování, zoom, automatické
  rozložení a export do SVG.
- **Datová linie**: pohled v diagramu, který podle mappingů ukazuje tok dat od zdrojů po datamarty.
- **Import tabulek** z `CREATE TABLE` nebo ze seznamu sloupců z Excelu a **navazující tabulka** s mappingem
  jedním klikem (staging → doménová → dimenze). Hromadné úpravy a přetahování sloupců.
- **Tabulky podle standardních typů**: Staging, Doménová, Historizovaná (SCD2), Číselník, Dimenze, Fakt.
  Povinné sloupce (surrogate klíč `_KEY`, auditní sloupce) se vytvoří automaticky podle typu.
  Typy a jejich povinné sloupce se upravují na záložce Standardy; změna se promítne do všech tabulek typu.
- **Glosář**: z anglického názvu tabulky nebo sloupce se automaticky vygeneruje kód
  (např. `Customer Account Opening Date` → `CUST_ACC_OPEN_DT`). Víceslovné pojmy mají přednost.
  Chybějící slovo lze do glosáře přidat tlačítkem + přímo u názvu, vlastní pojmy naimportovat z CSV nebo Excelu.
  Výchozí glosář obsahuje 446 pojmů pro bankovnictví, pojišťovnictví a energetiku.
- **Historizace**: k doménové tabulce lze jedním klikem vytvořit historizovanou tabulku (`CUST` → `CUST_H`).
  Sloupce se při změně doménové tabulky synchronizují automaticky.
- **Oblasti**: tabulka může patřit do více oblastí. Diagram „Celý model podle oblastí“ tabulky seskupí podle
  hlavní oblasti a oblasti zakreslí jako barevné rámce, které lze přesouvat jako celek. Volitelně se
  tabulka zakreslí v každé oblasti, do které patří (mimo hlavní jako zástupce).
- **Popisy anglicky a česky**: tabulky i sloupce mají zvlášť anglický a český popis.
- **Vrstvy**: vrstva je schéma v databázi, tedy fyzická stránka modelu (oblasti jsou naproti tomu jen logické
  celky). Členění vrstev se volí v Nastavení: STG/REF/CORE/HIST/MART, L0/L1/L2 nebo Bronze/Silver/Gold,
  vlastní členění se zakládá a upravuje na záložce Standardy (názvy schémat a které typy tabulek do nich
  patří). Podle aktivního členění se tabulky řadí do schémat v DDL i v plnění; při změně se odkazy
  `schéma.tabulka` v Source SQL přepíšou samy.
- **Vazby** mezi tabulkami. Sloupce cizího klíče se doplní automaticky.
- **Mappingy**: pro cílovou tabulku se zadá vzor plnění (full load, incremental, merge/SCD1, SCD2), zdroje,
  Source SQL a výraz pro každý cílový sloupec. Mapping se pojmenuje podle standardu vrstva_tabulka_vzor
  (např. `CORE_CUST_MERGE`), šablonu lze změnit v Nastavení. Cílové sloupce lze namapovat výběrem sloupce
  zdrojové tabulky nebo hromadně podle názvu; SQL se volitelně průběžně kontroluje v DuckDB. Editor SQL zvýrazňuje syntaxi a napovídá tabulky a sloupce
  modelu. SQL dialekt (Oracle, MS SQL, Databricks, Snowflake, PostgreSQL, DuckDB) se nastavuje pro celý
  model a mapping si ho může přepsat. Ručně psané SQL se mezi dialekty nepřekládá.
- **Generované SQL**: DDL (CREATE TABLE) z logických datových typů a plnicí SQL z mappingů pro každý
  dialekt. Plnění podle vzoru: full load (TRUNCATE + INSERT), incremental (INSERT), merge/SCD1 (MERGE,
  v PostgreSQL a DuckDB UPDATE + INSERT) a SCD2 (uzavření změněných verzí a vložení nových). Záložka **SQL**
  vygeneruje DDL celého modelu a plnicí skript všech mappingů ke zkopírování nebo stažení.
- **Test v DuckDB**: záložka **Test** vytvoří tabulky v databázi DuckDB přímo v prohlížeči, načte testovací
  data (mřížka s vložením z Excelu, uložená jako CSV ve složce `testdata/`), spustí mappingy a ukáže výsledek každého kroku. Další dávkou se po úpravě
  dat ověří aktualizace a nové verze SCD2. Součástí je SQL konzole.
- **Kontrola modelu**: záložka **Kontrola** ukazuje chyby, varování a doporučení podle pravidel: duplicitní
  kódy, slova mimo glosář, neplatné vazby, chybějící popisy, klíče, mappingy a další. Varování a doporučení
  lze vypnout, nastavení se ukládá s modelem.
- **Změnový skript**: CREATE a ALTER příkazy mezi dvěma verzemi modelu (poslední uložený stav nebo jiná
  složka, například klon s větví main).
- **Dokumentace modelu**: datový slovník s diagramem jako jeden soubor HTML (celý model, jedna vrstva nebo oblast; i jako návrh k připomínkám) a seznamy sloupců a tabulek v CSV pro Excel.
  Vygenerované SQL lze uložit do složky modelu (`generated/<dialekt>/`), jeden soubor na tabulku a mapping.
- **Tmavý režim** a možnost skrýt standardní sloupce v editoru, diagramu i mappingu.
- **Linie sloupců, kopie tabulky, hromadné akce, najít a nahradit** (Ctrl+H) a **stav rozpracovanosti**
  s poznámkou u tabulek a mappingů.
- **Záloha neuložené práce** v prohlížeči s nabídkou obnovení po zavření karty nebo pádu.
- **Zpět a Znovu** (Ctrl+Z, Ctrl+Shift+Z), **hledání v celém modelu** (Ctrl+K) a **přehled neuložených změn**
  s rozdílem po řádcích před uložením.
- **Přepis Source SQL po přejmenování**: po přejmenování tabulky nebo sloupce aplikace ukáže, co by se
  v ručně psaném SQL změnilo, a po potvrzení ho přepíše.
- **Upozornění na novou verzi** aplikace a okno „Co je nového“ po aktualizaci.


## Spuštění

Aplikace je jeden HTML soubor **`dwh-studio.html`** v kořeni repozitáře a nepotřebuje žádnou instalaci
(ani npm, ani Node.js). Stačí **Microsoft Edge** nebo **Google Chrome**, protože práci s lokální složkou
umí jen prohlížeče postavené na Chromiu.

1. Otevřete `dwh-studio.html` dvojklikem, případně ho přetáhněte do okna Edge nebo Chrome.
   Soubor `index.html` neotvírejte, je to jen zdrojový soubor pro vývojáře.
2. Klikněte na **Otevřít složku s modelem…** a vyberte složku s modelem v klonu git repozitáře.
   Prázdná složka se inicializuje jako nový model.

Bez modelu si aplikaci můžete vyzkoušet tlačítkem **Vyzkoušet demo model**. Soubor `dwh-studio.html` lze také
samostatně stáhnout z [Releases](../../releases) a zkopírovat kamkoli, třeba do repozitáře s modelem.

### Test v DuckDB a připojení k internetu

Databáze DuckDB (asi 36 MB) není součástí `dwh-studio.html`. Při prvním spuštění testu ji prohlížeč stáhne
z `cdn.jsdelivr.net` a uloží do mezipaměti. Před spuštěním se stažené soubory porovnají s otiskem SHA-256
uloženým v aplikaci, takže pozměněný soubor se nespustí. Model ani testovací data se nikam neodesílají a
DuckDB si sama nic dalšího nestahuje: dotaz, který potřebuje rozšíření (například `CURRENT_DATE` vyžaduje
rozšíření ICU), skončí chybou. Pro datum načtení použijte `CAST({{LOAD_TS}} AS DATE)`.

V síti, která tento server blokuje, lze DuckDB spustit z lokální složky: na záložce Test rozbalte řádek
„DuckDB“, stáhněte na jiném počítači dva uvedené soubory (`duckdb-browser-eh.worker.js` a `duckdb-eh.wasm`),
uložte je do jedné složky a vyberte ji tlačítkem „Použít lokální složku…“.

K testovacím datům lze zadat **očekávaný výsledek** tabulky; test ho po spuštění mappingů porovná se
skutečným obsahem.

Test běží v dialektu DuckDB: DDL a vzor plnění se vygenerují pro DuckDB, ručně psané Source SQL a výrazy se
spustí beze změny. Funkce, které DuckDB nezná, proto v testu selžou, i když v cílové databázi fungují.

### Práce s větvemi

Model je obyčejná složka s YAML soubory. Větev přepnete ve svém git klientovi (VS Code, GitHub Desktop,
příkazová řádka) a v aplikaci kliknete na **Znovu načíst**. Uložené změny commitnete a pošlete přes pull request
jako jakýkoli jiný kód. Model může být ve stejném repozitáři jako aplikace (viz `example-model/`),
nebo v libovolném jiném repozitáři.

## Struktura modelu

```
dwh-model.yaml                 název modelu, verze formátu, SQL dialekt, pojmenování, členění vrstev, vypnuté kontroly
standards/table-types.yaml     typy tabulek, jejich povinné sloupce a členění vrstev = schémata (lze upravit)
glossary/glossary.yaml         glosář: anglický pojem → zkratka
areas/<id>.yaml                jeden soubor na oblast
tables/<KÓD>.yaml              jeden soubor na tabulku (sloupce a vazby)
diagrams/<id>.yaml             rozmístění tabulek v diagramu (all = celý model, _areas = podle oblastí,
                               _lineage = datová linie, jinak ID oblasti)
mappings/<id>.yaml             mapping: cílová tabulka, vzor plnění, zdroje, výrazy sloupců, Source SQL
testdata/<KÓD>.csv             testovací data tabulky (hlavička = kódy sloupců)
testdata/<KÓD>.expected.csv    očekávaný obsah tabulky po testu
generated/<dialekt>/ddl, load  vygenerované SQL (volitelně, tlačítkem ve Výstupech); aplikace ho jen zapisuje
```

Každý objekt má vlastní soubor, aby byly diffy a merge v gitu malé a čitelné. Tabulky a sloupce mají v YAML
trvalé `id`, které se při přejmenování nemění; podle něj změnový skript a porovnání verzí poznají přejmenování
i mezi větvemi. Při ruční úpravě souborů `id` neměňte a při kopírování sloupce ho vynechte (doplní se samo).
Ukázkový model je ve složce
[`example-model/`](example-model): banka s 26 tabulkami (staging, číselníky, core, historie, dimenze a fakta),
15 mappingy a testovacími daty, nad kterou lze na záložce Test spustit celý tok od stagingu po datamart.
Stejný model se otevře tlačítkem **Vyzkoušet demo model**.

Logické datové typy sloupců: `string(n)`, `text`, `integer`, `bigint`, `decimal(p,s)`, `date`, `timestamp`,
`boolean`. Na fyzické typy konkrétní databáze se převedou při generování SQL.

### Generované plnění

Výrazy sloupců mappingu se počítají nad výsledkem Source SQL (alias `SRC`). Standardní sloupce bez výrazu
doplní vzor plnění podle jejich role ve standardech: časová razítka a platnost od dostanou `{{LOAD_TS}}`,
ID dávky `{{BATCH_ID}}`, platnost do `9999-12-31`, hash se spočítá ze sledovaných atributů a surrogate klíč
generuje databáze (identity nebo sekvence). Oba zástupné symboly lze použít i v Source SQL a ve výrazech
sloupců. Nahraďte je při spuštění, typicky v orchestraci. Merge a SCD2 párují řádky podle sloupců označených jako BK. Smazání ve zdroji se generuje u mappingů
označených jako úplný zdroj: merge nastaví příznak smazání, SCD2 uzavře aktuální verzi. Ověřeno spuštěním je SQL pro DuckDB a PostgreSQL; ostatní dialekty vznikají ze stejných šablon, ale před
nasazením je vyzkoušejte v cílové databázi.

## Vývoj

Pro vývoj je potřeba Node.js 24+. Uživatelé aplikace Node nepotřebují.

```bash
npm install
npm run dev            # vývojový server
npm test               # unit testy jádra (včetně běhu v DuckDB a ve vestavěném PostgreSQL)
npm run test:e2e       # testy hotového dwh-studio.html v Chromu nebo Edge (nejdřív npm run build)
npm run build          # sestaví aplikaci do dwh-studio.html (commitujte ho spolu se změnami)
npm run example-model  # znovu vygeneruje example-model/
```

Struktura kódu:

- `src/core/`: logika nezávislá na UI (typy, generování kódů z glosáře, typy tabulek, historizace,
  mappingy, YAML čtení a zápis, validace, kontrola verzí).
- `src/defaults/`: výchozí standardy a glosář pro nový model.
- `src/storage/`: přístup k lokální složce (File System Access API) a demo úložiště v paměti.
- `src/ui/`: React komponenty.

### Vydání nové verze

1. Zvyšte `version` v `package.json` a doplňte sekci do `CHANGELOG.md`.
2. Vytvořte a pushněte tag `v<verze>` (např. `v0.2.0`).
3. GitHub Action sestaví `dwh-studio.html` a vytvoří release. Běžící aplikace pak uživatelům ukážou,
   že je k dispozici nová verze.

Kontrola nových verzí volá veřejné GitHub API. U soukromého repozitáře aplikace bez přihlášení
nefunguje a aplikace ji tiše přeskočí.
