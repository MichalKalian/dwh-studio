# Bezpečnost

**[English](SECURITY.md)** · Česky

## Co aplikace dělá s vašimi daty

DWH Studio je jeden soubor HTML, který běží ve vašem prohlížeči. Nemá server ani účet.

- **Model a testovací data zůstávají ve vašem počítači.** Aplikace je čte a zapisuje jen do složky, kterou jí
  sami vyberete a pro kterou prohlížeči potvrdíte povolení.
- **Rozpracovaná, neuložená práce** a předvolby (jazyk, tmavý režim) se ukládají do úložiště prohlížeče.
- **Aplikace se sama připojuje jen ke dvěma adresám:**
  - `api.github.com` – zjištění, jestli vyšla novější verze. Neodesílá se nic o vašem modelu.
  - `cdn.jsdelivr.net` – stažení databáze DuckDB při prvním spuštění testu. Stažené soubory se před spuštěním
    porovnají s otiskem SHA-256 uloženým v aplikaci; pozměněný soubor se nespustí.

  Obě spojení lze vynechat, viz [práce bez internetu](docs/uzivatelska-prirucka.md#práce-bez-internetu).
  Jiné adresy sestavená aplikace nepovolí (zásada Content Security Policy).
- **Odkaz „Pull request“** jen otevře stránku vašeho hostingu v prohlížeči. Aplikace nemá přístup k vašemu
  účtu na GitHubu ani v Azure DevOps a nic za vás neodesílá.

## Model od někoho jiného

Model je sada textových souborů a může přijít odkudkoli: z cizího repozitáře, v pull requestu, v sešitu Excelu.
Aplikace s tím počítá:

- Texty modelu se v aplikaci i ve vygenerované dokumentaci zobrazují jako text, nikdy jako kód stránky.
- Názvy a popisy se do vygenerovaného SQL a do Airflow DAGu dostanou jen jako komentář na jednom řádku nebo
  jako řetězec.
- Kód tabulky, sloupce nebo datový typ, který není platný identifikátor, se do SQL nedostane vůbec. Pro
  takovou tabulku se SQL negeneruje a kontrola modelu to hlásí jako chybu.
- Testovací databáze v prohlížeči nemá přístup k síti ani k souborům a toto nastavení nejde dotazem změnit.
- Export CSV zneškodní buňky, které by tabulkový procesor spustil jako vzorec.
- Import ze sešitu Excelu má limity velikosti.

**Co aplikace ohlídat nemůže:** Source SQL a výrazy sloupců v mappingu jsou kód. Spouštějí se tak, jak jsou
napsané – v testu v prohlížeči i později ve vaší databázi, kam vygenerované plnění nasadíte. Mappingy v cizím
modelu nebo v pull requestu proto čtěte stejně pozorně jako jakýkoli jiný kód.

## Známá omezení

- Aplikace je jeden soubor se skripty uvnitř, takže zásada Content Security Policy musí vložené skripty
  povolit. Omezuje, odkud lze načíst kód a kam lze odeslat data, ne samotné spuštění skriptu ve stránce.
- Stránka otevřená z disku sdílí úložiště prohlížeče s ostatními lokálně otevřenými soubory HTML. Jiný takový
  soubor může číst nebo změnit zálohu neuložené práce. Neotvírejte z disku soubory HTML z nedůvěryhodných
  zdrojů.
- Vygenerované SQL je ověřené spuštěním jen v DuckDB a PostgreSQL. Pro Oracle, MS SQL, Databricks a Snowflake
  je kontrolovaný jen jeho text.
- Aplikace je testovaná v Chrome; Edge používá stejné jádro, ale samostatně testovaný není.

## Nahlášení chyby

Bezpečnostní chybu prosím nezveřejňujte v běžném issue. Použijte
[soukromé nahlášení zranitelnosti](../../security/advisories/new) v tomto repozitáři. Uveďte verzi aplikace
(je na úvodní obrazovce), prohlížeč a postup, jak chybu vyvolat; ideálně i malý model, na kterém
se projeví.
