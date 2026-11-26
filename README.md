# DWH Studio

Webový modelovací nástroj pro datové sklady (podobný PowerDesigneru). Model se ukládá jako YAML soubory
v git repozitáři, takže každá větev může mít vlastní verzi modelu a změny se slučují přes pull requesty.

## Funkce (verze 0.3)

- **Diagram datového modelu**: tabulky barevně podle typu, sloupce s PK/FK/BK, vazby s kardinalitou
  (crow's foot) a historizace. Diagram pro celý model i pro každou oblast, přetahování, zoom, automatické
  rozložení a export do SVG.
- **Tabulky podle standardních typů**: Staging, Doménová, Historizovaná (SCD2), Číselník, Dimenze, Fakt.
  Povinné sloupce (surrogate klíč `_KEY`, auditní sloupce) se vytvoří automaticky podle typu.
- **Glosář**: z anglického názvu tabulky nebo sloupce se automaticky vygeneruje kód
  (např. `Customer Account Opening Date` → `CUST_ACC_OPEN_DT`). Víceslovné pojmy mají přednost.
  Výchozí glosář obsahuje 446 pojmů pro bankovnictví, pojišťovnictví a energetiku.
- **Historizace**: k doménové tabulce lze jedním klikem vytvořit historizovanou tabulku (`CUST` → `CUST_H`).
  Sloupce se při změně doménové tabulky synchronizují automaticky.
- **Oblasti**: tabulka může patřit do více oblastí.
- **Vazby** mezi tabulkami. Sloupce cizího klíče se doplní automaticky.
- **Mappingy**: pro cílovou tabulku se zadá vzor plnění (full load, incremental, merge/SCD1, SCD2), zdroje,
  Source SQL a výraz pro každý cílový sloupec. Editor SQL zvýrazňuje syntaxi a napovídá tabulky a sloupce
  modelu. SQL dialekt (Oracle, MS SQL, Databricks, Snowflake, PostgreSQL, DuckDB) se nastavuje pro celý
  model a mapping si ho může přepsat. Ručně psané SQL se mezi dialekty nepřekládá.
- **Kontrola modelu**: duplicitní kódy, slova mimo glosář, neplatné vazby, příliš dlouhé kódy, mappingy
  na neexistující tabulky a sloupce.
- **Upozornění na novou verzi** aplikace a okno „Co je nového“ po aktualizaci.

Připravujeme: generování DDL a plnicího SQL podle vzoru plnění a testování SQL v prohlížeči (DuckDB).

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

### Práce s větvemi

Model je obyčejná složka s YAML soubory. Větev přepnete ve svém git klientovi (VS Code, GitHub Desktop,
příkazová řádka) a v aplikaci kliknete na **Znovu načíst**. Uložené změny commitnete a pošlete přes pull request
jako jakýkoli jiný kód. Model může být ve stejném repozitáři jako aplikace (viz `example-model/`),
nebo v libovolném jiném repozitáři.

## Struktura modelu

```
dwh-model.yaml                 název modelu, verze formátu, výchozí SQL dialekt, konvence pojmenování
standards/table-types.yaml     typy tabulek a jejich povinné sloupce (lze upravit)
glossary/glossary.yaml         glosář: anglický pojem → zkratka
areas/<id>.yaml                jeden soubor na oblast
tables/<KÓD>.yaml              jeden soubor na tabulku (sloupce a vazby)
diagrams/<id>.yaml             rozmístění tabulek v diagramu (all = celý model, jinak ID oblasti)
mappings/<id>.yaml             mapping: cílová tabulka, vzor plnění, zdroje, výrazy sloupců, Source SQL
```

Každý objekt má vlastní soubor, aby byly diffy a merge v gitu malé a čitelné. Ukázkový model je ve složce
[`example-model/`](example-model).

Logické datové typy sloupců: `string(n)`, `text`, `integer`, `bigint`, `decimal(p,s)`, `date`, `timestamp`,
`boolean`. Na fyzické typy konkrétní databáze se převedou při generování SQL.

## Vývoj

Pro vývoj je potřeba Node.js 24+. Uživatelé aplikace Node nepotřebují.

```bash
npm install
npm run dev            # vývojový server
npm test               # unit testy jádra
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
