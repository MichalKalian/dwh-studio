# Changelog

Novinky DWH Studio. Sekce aktuální verze se po aktualizaci zobrazí v aplikaci v okně „Co je nového“.
Formát: `## <verze> – <datum>` a odrážky.

## 0.2.0 – 2026-11-26

- Diagram datového modelu: tabulky barevně podle typu (číselník, doménová, historizovaná, dimenze, fakt…), sloupce s označením PK/FK/BK a vazby s kardinalitou.
- Diagram pro celý model i pro každou oblast, volitelně s navázanými tabulkami z jiných oblastí.
- Přetahování tabulek, posun a zoom, automatické rozložení, export do SVG. Rozmístění se ukládá do `diagrams/*.yaml`.
- Aplikace je jako hotový soubor `dwh-studio.html` přímo v repozitáři, spuštění bez npm.
- Rozšířený ukázkový model (13 tabulek: číselníky, doména, historie, staging, datamart).

## 0.1.0 – 2026-11-26

- První verze: otevření modelu z lokální složky (git repozitář) nebo demo model.
- Tabulky podle standardních typů (Staging, Doménová, Historizovaná, Číselník, Dimenze, Fakt) s automatickými povinnými sloupci (_KEY, auditní sloupce).
- Generování kódů tabulek a sloupců z anglického názvu podle glosáře.
- Výchozí glosář pro bankovnictví, pojišťovnictví a energetiku.
- Vytvoření historizované (SCD2) tabulky k doménové tabulce jedním klikem, sloupce se synchronizují automaticky.
- Oblasti: tabulka může patřit do více oblastí.
- Vazby mezi tabulkami s automatickým doplněním sloupců cizího klíče.
- Kontrola modelu (duplicitní kódy, slova mimo glosář, neplatné vazby).
- Upozornění na novou verzi aplikace.
