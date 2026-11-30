# Formát modelu

**[English](model-format.md)** · Česky

Model je složka textových souborů. Tento dokument je pro ty, kdo soubory čtou v gitu, revidují pull requesty,
řeší konflikty nebo je chtějí zpracovat vlastním nástrojem. Pro běžnou práci ho znát nemusíte; soubory píše
aplikace.

## Složky a soubory

```
dwh-model.yaml                 název modelu, verze formátu, SQL dialekt, pojmenování, členění vrstev, vypnuté kontroly
standards/table-types.yaml     typy tabulek, jejich povinné sloupce a členění vrstev
glossary/glossary.yaml         glosář: anglický pojem → zkratka
areas/<id>.yaml                jeden soubor na oblast
tables/<KÓD>.yaml              jeden soubor na tabulku (sloupce a vazby)
diagrams/<id>.yaml             rozmístění tabulek v diagramu
mappings/<id>.yaml             jeden soubor na mapping
testdata/<KÓD>.csv             testovací data tabulky
testdata/<KÓD>.expected.csv    očekávaný obsah tabulky po testu
generated/<dialekt>/…          vygenerované SQL (volitelné; aplikace ho jen zapisuje, nikdy nečte)
```

Každý objekt má vlastní soubor, aby rozdíly v gitu byly malé a dva lidé si při práci na různých tabulkách
nepřekáželi. Klíče jsou v `snake_case`.

Ukázka je ve složce [`example-model/`](../example-model).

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

| Klíč | Význam |
|---|---|
| `format_version` | Verze formátu. Starší model aplikace při načtení převede; novější odmítne a požádá o aktualizaci. |
| `saved_with` | Verze aplikace, která model naposledy uložila. |
| `sql_dialect` | Výchozí dialekt: `oracle`, `mssql`, `databricks`, `snowflake`, `postgres`, `duckdb`. |
| `naming` | Oddělovač zkratek, maximální délka kódu a šablona ID mappingů. |
| `layer_scheme` | ID aktivního členění vrstev ze standardů. |
| `disabled_checks` | Vypnutá varování a doporučení. |

## Tabulka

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

- **`id`** tabulky a sloupce je trvalé a při přejmenování se nemění. Podle něj porovnání verzí a změnový skript
  poznají přejmenování i mezi větvemi. Při ruční úpravě ho neměňte; při kopírování sloupce ho vynechte, doplní
  se samo.
- **`type`** tabulky je ID typu ze standardů. První oblast v `areas` je hlavní.
- **`origin`** sloupce: `standard` (dává ho typ tabulky), `user` (vlastní), `historized` (převzatý z doménové
  tabulky do historie). Sloupce `standard` a `historized` aplikace přegenerovává, ruční úprava se přepíše.
- **`code_locked: true`** znamená, že kód je zadaný ručně a z názvu se negeneruje.
- **`type`** sloupce je logický: `string(n)`, `text`, `integer`, `bigint`, `decimal(p,s)`, `date`, `timestamp`,
  `boolean`.
- Popisy jsou vždy dva, `description_en` a `description_cz`, a nekončí tečkou.
- Kódy (`code`, názvy ve vazbách) smějí obsahovat jen písmena bez diakritiky, číslice a podtržítko.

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
- **`columns`** obsahuje jen sloupce s výrazem. Výrazy se odkazují na výsledek `source_sql` aliasem `SRC`.
- **`id_locked: true`** znamená ručně zadané ID; jinak se ID řídí šablonou z nastavení a při přejmenování
  tabulky se změní i název souboru.
- **`detect_deletes: true`** označuje úplný zdroj: řádky, které v něm chybějí, se označí jako smazané.
- `source_sql` a výrazy jsou kód a spouštějí se tak, jak jsou napsané. V pull requestu je čtěte jako kód.

## Ostatní soubory

- **Oblast** (`areas/<id>.yaml`): `id`, `name`, `description`, `color`.
- **Diagram** (`diagrams/<id>.yaml`): pozice tabulek. `all` je celý model, `_areas` model podle oblastí,
  `_lineage` datová linie, jinak ID oblasti. Zástupce tabulky v jiné než hlavní oblasti má navíc `area`.
- **Testovací data** (`testdata/<KÓD>.csv`): první řádek kódy sloupců, další řádky hodnoty. Oddělovač čárka
  nebo středník, prázdná hodnota je NULL.
- **Standardy** (`standards/table-types.yaml`): `table_types` s povinnými sloupci (`mandatory_columns`, každý
  může mít `role`, podle které ho plnění samo vyplní) a `layer_schemes`.

## Konflikty při slučování

Protože má každý objekt vlastní soubor, konflikty vznikají jen tehdy, když dva lidé upraví tutéž tabulku nebo
mapping.

- **Tabulky a mappingy** řešte jako běžný textový konflikt. Hlídejte, aby v souboru nezůstal sloupec dvakrát
  a aby žádné `id` nebylo ve stejné tabulce dvakrát.
- **Diagramy** (`diagrams/`) obsahují jen pozice. Při konfliktu klidně vezměte jednu verzi celou.
- **Glosář** je jeden soubor; dva nové pojmy na stejném místě vyřešíte ponecháním obou.
- **`generated/`** neřešte ručně. Vezměte libovolnou verzi a v aplikaci SQL vygenerujte znovu.

Po vyřešení model otevřete v aplikaci a podívejte se na záložku **Kontrola**. Rozbité odkazy (vazba na
neexistující sloupec, mapping na neexistující tabulku) ohlásí jako chyby.
