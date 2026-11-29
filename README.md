# DWH Studio

Modelovací nástroj pro datové sklady, který běží v prohlížeči a nic se neinstaluje. Model se ukládá jako
YAML soubory do vašeho git repozitáře, takže se verzuje, větví a reviduje přes pull requesty stejně jako kód.

*DWH Studio is a data warehouse modelling tool that runs in the browser as a single HTML file. The model is
stored as YAML files in your git repository. The application is available in Czech, English, Spanish and
French; this documentation is in Czech.*

![Diagram datového modelu](docs/img/diagram.png)

## Co umí

- **Model** – tabulky podle standardních typů (staging, doménová, historizovaná SCD2, číselník, dimenze, fakt),
  sloupce, vazby, oblasti a glosář, ze kterého se z anglických názvů generují kódy.
- **Diagram** – celý model, podle oblastí nebo datová linie; zvýraznění souvisejících tabulek, výřez jen na
  vybranou část, automatické rozložení, export do SVG.
- **Mappingy** – jak se tabulka plní: vzor plnění (full, incremental, merge, SCD2), zdroje, Source SQL a výraz
  pro každý sloupec.
- **Generované SQL** – DDL a plnění pro Oracle, MS SQL, Databricks, Snowflake, PostgreSQL a DuckDB, pořadí
  plnění, Airflow DAG a kontroly kvality dat.
- **Test v prohlížeči** – tabulky, testovací data a mappingy se spustí v DuckDB přímo v prohlížeči, bez
  serveru a bez databáze.
- **Kontrola modelu** – chyby, varování a doporučení jsou vidět přímo u tabulky, sloupce a v diagramu.
- **Tok dat a dopad změny** – odkud se tabulka nebo sloupec plní, co se z nich plní dál a co se rozbije,
  když je přejmenujete nebo smažete.
- **Dokumentace** – datový slovník s diagramem jako jeden soubor HTML, seznamy v CSV.
- **Import** – tabulky z `CREATE TABLE`, ze seznamu sloupců nebo ze sešitu Excelu včetně vazeb.
- **Porovnání verzí** – co se změnilo proti jiné větvi a změnový skript (`CREATE`, `ALTER`).

## Spuštění

Aplikace je jeden soubor **`dwh-studio.html`**. Nepotřebuje instalaci, server ani Node.js.

1. Stáhněte `dwh-studio.html` (z kořene tohoto repozitáře nebo z [Releases](../../releases)).
2. Otevřete ho dvojklikem v **Microsoft Edge** nebo **Google Chrome**. Jiné prohlížeče neumějí pracovat
   s lokální složkou.
3. Klikněte na **Otevřít složku s modelem…** a vyberte složku v klonu svého repozitáře. Prázdná složka se
   založí jako nový model.

Bez vlastního modelu si aplikaci vyzkoušíte tlačítkem **Vyzkoušet demo model**. Ukázkový model je i ve složce
[`example-model/`](example-model).

## Dokumentace

| Dokument | Pro koho |
|---|---|
| [Uživatelská příručka](docs/uzivatelska-prirucka.md) | pro každého, kdo v aplikaci modeluje |
| [Formát modelu](docs/format-modelu.md) | pro ty, kdo čtou nebo upravují YAML soubory a řeší konflikty v gitu |
| [Vývoj](docs/vyvoj.md) | pro vývojáře aplikace |
| [Bezpečnost](SECURITY.md) | co aplikace dělá s daty a jak nahlásit chybu |
| [Novinky](CHANGELOG.md) | co přibylo v jednotlivých verzích |

## Data a soukromí

- Model a testovací data zůstávají ve vašem počítači. Aplikace je nikam neodesílá.
- Aplikace se připojuje jen ke dvěma adresám: k GitHubu kvůli kontrole nové verze a k `cdn.jsdelivr.net`,
  odkud se při prvním testu stáhne databáze DuckDB (asi 36 MB). Obojí lze obejít, viz
  [příručka](docs/uzivatelska-prirucka.md#práce-bez-internetu).
- Podrobnosti jsou v [SECURITY.md](SECURITY.md).

## Licence

DWH Studio je volně dostupné pod [licencí MIT s dodatkem Commons Clause](LICENSE). Autorem je Michal Kalian.

- **Smíte** aplikaci zdarma používat (i v práci a ve firmě), upravovat a šířit dál.
- **Nesmíte** ji prodávat: ani samotnou aplikaci, ani placenou službu (hosting, podporu), jejíž hodnota stojí
  hlavně na ní.
- V kopiích musí zůstat uvedení autora a text licence. Soubor `dwh-studio.html` obojí nese v sobě.

Kvůli zákazu prodeje nejde o open source ve smyslu definice OSI; zdrojový kód je ale veřejný. Rozhodující je
anglický text v souboru [LICENSE](LICENSE).

Licence knihoven, ze kterých je aplikace sestavená, jsou v [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Podpořte vývoj

DWH Studio vzniká ve volném čase a je zdarma. Jestli vám šetří práci, můžete vývoj podpořit drobným
příspěvkem na [ko-fi.com/michalkalian](https://ko-fi.com/michalkalian).

## Stav projektu

Ověřené spuštěním je SQL pro DuckDB a PostgreSQL. SQL pro Oracle, MS SQL, Databricks a Snowflake vzniká ze
stejných šablon, ale v těchto databázích zatím spuštěné nebylo; před nasazením ho vyzkoušejte.

Kontrola nové verze používá veřejné GitHub API, takže funguje jen u veřejného repozitáře aplikace.
