# DWH Studio – uživatelská příručka

**[English](user-guide.md)** · Česky

Příručka je pro každého, kdo v DWH Studiu modeluje datový sklad. Nepředpokládá znalost programování; hodí se
vědět, co je tabulka, primární klíč a co dělá git.

**Obsah**

1. [Než začnete](#než-začnete)
2. [První spuštění](#první-spuštění)
3. [Jak je aplikace uspořádaná](#jak-je-aplikace-uspořádaná)
4. [Základní pojmy](#základní-pojmy)
5. [Tabulky](#tabulky)
6. [Import tabulek](#import-tabulek)
7. [Diagram](#diagram)
8. [Mappingy](#mappingy)
9. [Tok dat a dopad změny](#tok-dat-a-dopad-změny)
10. [Kontrola modelu](#kontrola-modelu)
11. [Výstupy](#výstupy)
12. [Nastavení, glosář a standardy](#nastavení-glosář-a-standardy)
13. [Práce s gitem](#práce-s-gitem)
14. [Klávesové zkratky](#klávesové-zkratky)
15. [Práce bez internetu](#práce-bez-internetu)
16. [Řešení potíží](#řešení-potíží)

## Než začnete

Potřebujete tři věci:

- **Microsoft Edge nebo Google Chrome.** Aplikace čte a zapisuje soubory do složky v počítači a to umějí jen
  tyto prohlížeče. Ve Firefoxu a Safari se dá otevřít jen demo.
- **Soubor `dwh-studio.html`.** To je celá aplikace. Nic se neinstaluje.
- **Složku pro model**, nejlépe v klonu git repozitáře. Model je sada textových souborů (YAML), takže se
  verzuje jako kód. Git sám aplikace neovládá: commit, push a přepnutí větve děláte ve svém nástroji, například
  ve VS Code.

## První spuštění

1. Otevřete `dwh-studio.html` dvojklikem. Když se otevře v jiném prohlížeči, přetáhněte soubor do okna Edge
   nebo Chrome.
2. Zvolte jednu z možností:
   - **Vyzkoušet demo model** otevře ukázkový model banky s 26 tabulkami. Nic se neukládá, takže si můžete
     zkoušet cokoli.
   - **Otevřít složku s modelem…** otevře váš model. Prohlížeč se zeptá na povolení ke čtení a zápisu do
     složky; potvrďte ho.
   - Když vyberete prázdnou složku, aplikace nabídne založení nového modelu s výchozími standardy a glosářem.
   - **Naposledy otevřené** nabídne složky, se kterými jste pracovali dřív (nejvýše osm). Křížkem složku ze
     seznamu odeberete; na disku se nic nezmění.

![Úvodní obrazovka](img/uvod.png)

Vpravo nahoře přepnete **jazyk** (CZ, EN, ES, FR) a **tmavý režim**. Obojí si prohlížeč pamatuje.

## Jak je aplikace uspořádaná

![Editor tabulky](img/tabulka.png)

- **Horní tmavá lišta** je stejná všude: záložky (Diagram, Tabulky, Mappingy, Výstupy, Kontrola, Oblasti,
  Nastavení), hledání, počet nálezů kontroly a vpravo ukládání.
- **Lišta pod záložkami** patří právě otevřenému pohledu. Vlevo jsou filtry a volby, vpravo akce.
- **Levý panel** je jen seznam (tabulek, mappingů). Kliknutím vyberete, co se zobrazí vpravo.

Když potřebujete víc místa, obojí jde schovat. Tlačítko **☰** vlevo nahoře (nebo `Alt+B`) skryje a vrátí levý
panel. Tlačítko **▴** (nebo `Alt+H`) sbalí horní lištu do tenkého proužku s názvem modelu; kliknutím na proužek
se lišta vrátí. Aplikace si nastavení pamatuje.

Šířku levého panelu změníte tažením za jeho pravý okraj, šířku sloupce mřížky sloupců tažením za pravý okraj
jeho záhlaví. Dvojklik na okraj vrátí původní šířku.

Tabulku, ke které se často vracíte, označte hvězdičkou **☆** v záhlaví jejího editoru. Oblíbené tabulky a pět
naposledy otevřených jsou pak v seznamu nahoře nad vrstvami. Platí pro tento prohlížeč, do modelu se neukládají.

### Ukládání

Změny se neukládají samy. Dokud je neuložíte, tlačítko vpravo nahoře ukazuje **Uložit (n)** s počtem
změněných souborů.

- **Změny (n)** ukáže, co přesně se uložením změní, řádek po řádku.
- **Uložit** (nebo `Ctrl+S`) zapíše soubory do složky.
- **↶ a ↷** (nebo `Ctrl+Z` a `Ctrl+Shift+Z`) vrátí a zopakují krok.
- **Znovu načíst** načte model ze složky, například po přepnutí větve.

Když zavřete kartu s neuloženou prací, prohlížeč si ji podrží a při příštím otevření téhož modelu nabídne
obnovení.

### Hledání

**Hledat** (`Ctrl+K`) najde tabulku, sloupec, mapping, pojem glosáře nebo záložku. Umí i spustit příkaz:
napište třeba „nová tab“ a Enter otevře formulář nové tabulky, ať jste na kterékoli záložce. **Najít a nahradit**
(`Ctrl+H`) přepíše text v názvech, popisech nebo v SQL napříč modelem a předem ukáže, co změní.

## Základní pojmy

| Pojem | Co znamená |
|---|---|
| **Vrstva** | Schéma v databázi. Výchozí vrstvy jsou STG, REF, CORE, HIST a MART. |
| **Typ tabulky** | Určuje vrstvu, předponu nebo příponu kódu a povinné sloupce. Výchozí typy: staging, doménová, historizovaná (SCD2), číselník, dimenze, fakt. |
| **Standardní sloupce** | Sloupce, které tabulce dává její typ: surrogate klíč `<KÓD>_KEY`, auditní sloupce (čas vložení, ID dávky…), u historie platnost od–do. Neupravují se v tabulce, ale v typu. |
| **Glosář** | Seznam anglických pojmů a jejich zkratek. Z anglického názvu se podle něj skládá kód: `Customer Account Opening Date` → `CUST_ACC_OPEN_DT`. |
| **Oblast** | Logická skupina tabulek (Zákazník, Účty…). Tabulka může patřit do více oblastí. Na schémata v databázi nemá vliv. |
| **Mapping** | Popis toho, jak se jedna tabulka plní: odkud, jakým způsobem a čím se plní každý sloupec. |
| **BK** | Business klíč. Podle něj se při plnění párují řádky. |

Popisy tabulek a sloupců se píšou zvlášť **anglicky a česky**. Jsou to popisky, ne věty, takže nekončí tečkou.

Kódy tabulek a sloupců smějí obsahovat jen písmena bez diakritiky, číslice a podtržítko a nesmějí začínat
číslicí. Jdou do SQL tak, jak jsou.

## Tabulky

### Nová tabulka

Na záložce **Tabulky** klikněte na **+ Nová tabulka** (`Alt+N`), zadejte anglický název a vyberte typ. Kód
se vygeneruje z názvu podle glosáře a typ doplní standardní sloupce.

Když název obsahuje slovo, které v glosáři není, aplikace ho označí a nabídne přidání do glosáře jedním
kliknutím. Kód lze také přepsat ručně; pak se už z názvu negeneruje.

### Sloupce

- Nový sloupec přidáte v řádku pod mřížkou (`Alt+C`): napište anglický název a potvrďte Enterem.
- Datový typ je **logický**: `string(n)`, `text`, `integer`, `bigint`, `decimal(p,s)`, `date`, `timestamp`,
  `boolean`. Na typy konkrétní databáze se převede až při generování SQL.
- **Více sloupců z Excelu najednou:** zkopírujte v Excelu buňky v pořadí název, kód, typ, PK, BK, Null, popis
  EN, popis CZ (stačí první sloupce, kód může zůstat prázdný) a vložte je do pole pro nový sloupec. Blok
  vložený do buňky mřížky přepíše pole od této buňky doprava a dolů; standardní sloupce přeskočí. Krok vrátíte
  `Ctrl+Z`.
- Kliknutím kamkoli do buňky ji začnete upravovat. `Enter` přejde na stejné pole o řádek níž.
- Pořadí změníte přetažením za úchyt vlevo, tlačítky se šipkami nebo `Alt+↑` a `Alt+↓`.
- Zaškrtnutím více řádků se objeví hromadné úpravy (typ, NULL, přesun, smazání).
- **Standardní sloupce** jsou sbalené pod prvním tenkým řádkem mřížky. Kliknutím je rozbalíte.
- Sloupec **Užití** říká, v kolika tabulkách je sloupec se stejným kódem. Kliknutím otevřete pohled
  [Sloupce](#sloupce-napříč-modelem).

### Vazby

V sekci **Vazby** vyberte nadřízenou tabulku a klikněte na **+ Přidat vazbu**. Chybějící sloupce cizího klíče
se do tabulky doplní samy.

### Historizace

U doménové tabulky tlačítko **+ Historie** vytvoří historizovanou tabulku (`CUST` → `CUST_H`) s platností
od–do. Její sloupce se pak při změně původní tabulky synchronizují samy.

### Další akce

- **Duplikovat** vytvoří kopii tabulky pod novým názvem.
- V sekci **Mappingy** lze jedním krokem vytvořit **navazující tabulku** i s mappingem, například ze stagingu
  doménovou tabulku nebo z doménové dimenzi.
- **Hromadně** v liště nad seznamem umožní vybrat více tabulek a najednou jim změnit oblast, stav nebo typ.
- **Stav** (Návrh, Hotovo, Schváleno) a **Poznámka pro tým** slouží k domluvě v týmu. Do databáze nejdou.

### Sloupce napříč modelem

Podzáložka **Sloupce** ukazuje všechny sloupce modelu podle kódu: v kolika tabulkách sloupec je, jaký má typ
a jak je kde popsaný.

![Užití sloupců](img/sloupce.png)

Sloupec popsaný v různých tabulkách různě je zvýrazněný. Řádek rozbalíte kliknutím; popis lze opravit u
každého výskytu, nebo tlačítkem **Použít všude** dát jeden popis všem.

## Import tabulek

Tlačítko **Import…** (`Alt+I`) na záložce Tabulky umí tři vstupy:

- **Příkazy `CREATE TABLE`** vložené do textového pole, klidně více najednou.
- **Seznam sloupců** zkopírovaný například z Excelu: název, datový typ, případně NOT NULL a popis.
- **Sešit Excelu (.xlsx)** s více tabulkami a vazbami mezi nimi. Tlačítko **Stáhnout šablonu** dá sešit
  s listy Tabulky, Sloupce a Vazby a malým příkladem.

Před vytvořením aplikace ukáže náhled a vypíše, co se nepodařilo přiřadit. U stagingu se zachovají názvy ze
zdroje jako kódy, u ostatních typů se kódy vygenerují z glosáře.

## Diagram

![Diagram s vybranou tabulkou](img/diagram-vyber.png)

V liště vyberete, **co** se kreslí:

- **Celý model**, **Celý model podle oblastí** (oblasti jako barevné rámce), **Datová linie** (šipky podle
  mappingů od zdrojů po datamarty), nebo jedna oblast.
- **Vrstva** omezí diagram na jedno schéma.

![Datová linie](img/datova-linie.png)

### Práce v diagramu

- Tabulku přesunete tažením. **Rozmístění se ukládá s modelem**, takže ho uvidí i ostatní.
- Kolečkem myši přibližujete, tažením plochy posouváte. `+`, `−` a `0` dělají totéž z klávesnice.
- Dvojklik (nebo `Enter`) otevře tabulku v editoru.
- `Shift+klik` nebo `Shift+tažení` vybere více tabulek.

### Co je s tabulkou spojené

Po výběru tabulky zůstane výrazná jen ona, tabulky s ní svázané a vazby mezi nimi. Ostatní zesvětlají.
V nabídce **Zobrazení** zvolíte, jestli se mají zvýraznit jen přímé vazby, i nepřímé, nebo nic.

**Zobrazit jen…** zmenší diagram na vybranou část: vybrané tabulky, jejich tok dat, jejich sousedy, nebo vše,
co je s nimi přímo i nepřímo propojené. Křížek ve štítku vrátí celý diagram. Rozmístění ve výřezu je dočasné
a neukládá se.

### Rozložení a export

**Rozložit…** rozmístí tabulky automaticky: podle vrstev (sloupce zleva doprava), nebo podle vazeb (související
tabulky u sebe bez ohledu na vrstvy). **Export SVG** stáhne diagram jako obrázek.

## Mappingy

Mapping říká, jak se jedna tabulka plní.

![Mapping](img/mapping.png)

1. Na záložce **Mappingy** vyberte v liště cílovou tabulku a klikněte na **+ Nový mapping** (`Alt+N`).
2. Zvolte **vzor plnění**:

   | Vzor | Co dělá |
   |---|---|
   | Full load | Tabulku vyprázdní a naplní znovu celým výsledkem. |
   | Incremental | Výsledek jen přidá. |
   | Merge / SCD1 | Podle business klíče nové řádky vloží a změněné přepíše. |
   | SCD2 | Změna uzavře platnost aktuální verze a vloží novou. |

3. Přidejte **zdroje** (tabulky modelu nebo externí) a napište **Source SQL**: dotaz, který vrátí zdrojové
   řádky. Tlačítko **Kostra SQL ze zdrojů** připraví výchozí `SELECT`.
4. U každého cílového sloupce zadejte **výraz**. Na výsledek Source SQL se odkazujete aliasem `SRC`, například
   `SRC.CUST_NUM`. Tlačítko **Spárovat se zdroji podle názvu** doplní, co jde, samo.

Standardní sloupce bez výrazu doplní vzor plnění: časová razítka, ID dávky, platnost i hash. Surrogate klíč
generuje databáze.

### Parametry běhu

V Source SQL i ve výrazech lze použít `{{BATCH_ID}}` a `{{LOAD_TS}}`. Při spuštění se nahradí skutečnými
hodnotami. Pro datum načtení pište `CAST({{LOAD_TS}} AS DATE)`, ne `CURRENT_DATE`.

### Kontrola SQL při psaní

Zaškrtnutím **kontrolovat SQL v DuckDB** se dotaz i výrazy průběžně ověřují proti tabulkám modelu. Funkci,
kterou DuckDB nezná, ohlásí jako chybu, i když v cílové databázi funguje.

### Po přejmenování

Když přejmenujete tabulku nebo sloupec, vazby, zdroje a cílové sloupce mappingů se upraví samy. Ručně psané
Source SQL se samo nepřepisuje: aplikace nahoře nabídne **Zobrazit a přepsat SQL** s náhledem změn.

## Tok dat a dopad změny

V editoru tabulky jsou dvě sekce, které odpovídají na otázky „odkud to je“ a „co se stane, když to změním“.

**Tok dat** kreslí graf: vlevo vše, z čeho se tabulka přes mappingy plní, vpravo vše, co se z ní plní dál.
Ve výběru nad grafem přepnete z tabulky na jeden sloupec.

![Tok dat](img/tok-dat.png)

**Dopad změny** vypíše, co na tabulce a na každém sloupci závisí: vazby, mappingy, odvozené sloupce, tabulky
dál po toku, historizovaná tabulka a testovací data.

![Dopad změny](img/dopad-zmeny.png)

Stejný výpis ukáže dialog **před smazáním** tabulky nebo sloupce. Smazání vazby ani mappingy nemaže; zůstanou
v modelu rozbité a ohlásí je Kontrola. Sloupec, na kterém nic nezávisí, se smaže bez dotazu.

## Kontrola modelu

Model se kontroluje průběžně. Nálezy mají tři úrovně:

- **Chyba** – model je rozbitý (duplicitní kód, vazba na neexistující tabulku, neplatný kód).
- **Varování** – pravděpodobná chyba (slovo mimo glosář, popis končící tečkou, sloupce vazby různých typů).
- **Doporučení** – co modelu chybí k úplnosti (popisy, klíče, mappingy).

Nálezy jsou vidět tam, kde vznikly: řádek sloupce má barevný pruh a důvod je napsaný přímo v buňce, pole
v kartě vlastností je orámované, tabulka v diagramu má značku. Prázdný popis v sobě nese text „⚠ chybí popis“.

![Kontrola](img/kontrola.png)

Záložka **Kontrola** ukazuje všechny nálezy pohromadě, podle pravidla nebo podle tabulky. Varování a doporučení
lze vypnout; chyby ne. Tlačítko **Odebrat tečky z popisů** opraví tečky v celém modelu najednou.

## Výstupy

### Generované SQL

DDL celého modelu, pořadí plnění, plnicí SQL všech mappingů a kontroly kvality dat pro zvolený dialekt.

![Generované SQL](img/sql.png)

- V nabídce **Možnosti** zapnete `CREATE SCHEMA`, cizí klíče, popisy jako komentáře v databázi a zadáte
  hodnoty parametrů běhu.
- **Uložit SQL do složky modelu** zapíše soubory do `generated/<dialekt>/`: `ddl`, `load`, `tests` a
  `orchestration` (plán plnění a Airflow DAG). Jdou tak verzovat spolu s modelem.

Ručně psané Source SQL a výrazy se mezi dialekty nepřekládají.

### Porovnání verzí

Ukáže, co se v modelu změnilo proti poslednímu uloženému stavu nebo proti jiné složce (například klonu s větví
`main`), a vygeneruje změnový skript: `CREATE` pro nové tabulky a `ALTER` pro změněné. Mazání je ve skriptu
jen jako komentář, dokud ho výslovně nezapnete.

### Test v DuckDB

Vytvoří tabulky modelu v databázi přímo v prohlížeči, načte testovací data a spustí mappingy v pořadí podle
zdrojů.

![Test v DuckDB](img/test.png)

1. Vlevo vyberte tabulku (typicky staging nebo číselník) a v sekci **Testovací data** zadejte řádky. Do mřížky
   lze vložit buňky z Excelu.
2. Klikněte na **▶ Spustit test od začátku**. U každého kroku je vidět, jestli prošel a kolik má tabulka řádků.
3. Po úpravě dat spusťte **Další dávku**: ověří se aktualizace a nové verze SCD2.
4. V sekci **Očekávaný výsledek** lze zadat, co má tabulka po testu obsahovat. Test rozdíl ohlásí.

Součástí je **SQL konzole** pro vlastní dotazy nad výsledkem.

Test běží v dialektu DuckDB. Source SQL a výrazy se spustí tak, jak jsou napsané, takže funkce specifická pro
jinou databázi může v testu selhat, i když v cíli funguje. Databáze je uzavřená: dotaz nemůže číst z internetu
ani na něj zapisovat.

### Dokumentace

Datový slovník pro lidi, kteří s nástrojem nepracují: diagram, tabulky po vrstvách se sloupci, popisy, vazbami
a plněním.

![Dokumentace](img/dokumentace.png)

- **Rozsah** je celý model, jedna vrstva nebo jedna oblast.
- V **Možnostech** zapnete režim návrhu (se stavy a poznámkami), Source SQL a glosář.
- **Stáhnout HTML** dá jeden soubor, který lze poslat, vytisknout nebo uložit jako PDF. **Stáhnout CSV…** dá
  seznam sloupců nebo tabulek pro Excel.

## Nastavení, glosář a standardy

Záložka **Nastavení** má tři části.

**Nastavení modelu** – název a popis, výchozí SQL dialekt, členění vrstev, oddělovač a maximální délka kódu,
šablona názvů mappingů (výchozí `{layer}_{table}_{pattern}`, například `CORE_CUST_MERGE`), automatické ukládání
vygenerovaného SQL a nabídka pull requestu.

**Glosář** – pojmy a zkratky. Pole **Vyzkoušet název** ukáže, jaký kód z názvu vznikne. Pojmy lze importovat
z CSV nebo z buněk zkopírovaných z Excelu. Po změně glosáře tlačítko **Přegenerovat kódy v modelu** upraví
kódy, které nejsou zadané ručně.

**Standardy** – členění vrstev a typy tabulek.

- *Členění vrstev* určuje, do kterých schémat tabulky patří. Připravená jsou tři: STG/REF/CORE/HIST/MART,
  L0/L1/L2 a Bronze/Silver/Gold. Vlastní si založíte.
- *Typy tabulek* určují povinné sloupce. Změna typu se po uložení promítne do všech tabulek toho typu.

## Práce s gitem

Aplikace git neovládá, jen s ním počítá.

- **Větev** je vidět v horní liště vedle názvu modelu. Přepnete ji ve svém nástroji a v aplikaci kliknete na
  **Znovu načíst**.
- Když se soubory ve složce změní mimo aplikaci (přepnutí větve, úprava v editoru), aplikace na to po návratu
  do okna upozorní a před přepsáním se zeptá.
- **Commit a push** děláte ve svém nástroji. Každý objekt má vlastní soubor, takže rozdíly jsou malé a čitelné.
- **Pull request:** po zapnutí v Nastavení (skupina Git) je vedle větve odkaz **Pull request ↗**, který otevře
  stránku pro jeho založení na GitHubu nebo v Azure DevOps. Větev musí být předtím pushnutá.

Obvyklý postup: nová větev v gitu → úpravy v aplikaci → Uložit → commit a push → pull request.

Jak soubory vypadají a jak řešit konflikt při slučování, popisuje [Formát modelu](format-modelu.md).

## Klávesové zkratky

Úplný přehled se v aplikaci otevře klávesou `?` nebo `F1`.

| Kde | Zkratka | Co dělá |
|---|---|---|
| Všude | `Ctrl+S` | uložit model |
| Všude | `Ctrl+K` | hledat v modelu |
| Všude | `Ctrl+H` | najít a nahradit |
| Všude | `Ctrl+Z`, `Ctrl+Shift+Z` | zpět, znovu |
| Všude | `Alt+←`, `Alt+→` | předchozí, další pohled |
| Všude | `Alt+1` až `Alt+7` | záložky v horní liště |
| Všude | `Alt+B`, `Alt+H` | skrýt nebo zobrazit seznam vlevo, horní lištu |
| Všude | `/` | skočit do hledání v liště pohledu |
| Tabulky, Mappingy | `Alt+N` | nová tabulka, nový mapping |
| Tabulky | `Alt+I` | import |
| Tabulka | `Alt+C` | nový sloupec |
| Tabulka | `Alt+PageUp`, `Alt+PageDown` | předchozí, další sekce |
| Mřížka sloupců | `Enter`, `Shift+Enter` | stejné pole o řádek níž, výš |
| Mřížka sloupců | `Alt+↑`, `Alt+↓` | posunout sloupec |
| Mřížka sloupců | `Alt+Delete` | odebrat sloupec |
| Diagram | `+`, `−`, `0` | přiblížit, oddálit, přizpůsobit |
| Diagram | `Enter`, `F`, `Esc` | otevřít tabulku, tok dat vybraných, zrušit výřez nebo výběr |

Na Macu je místo `Ctrl` klávesa `⌘` a místo `Alt` klávesa `⌥`.

## Práce bez internetu

Aplikace funguje bez připojení. Internet používá jen ve dvou případech a oba lze obejít:

- **Kontrola nové verze.** Bez připojení se tiše přeskočí.
- **Databáze DuckDB pro test** (asi 36 MB) se při prvním testu stáhne z `cdn.jsdelivr.net`. V síti, která
  tento server blokuje, rozbalte na záložce Test řádek „DuckDB“, stáhněte na jiném počítači dva uvedené
  soubory, uložte je do jedné složky a vyberte ji tlačítkem **Použít lokální složku…**. Aplikace si složku
  zapamatuje.

Stažené soubory databáze se před spuštěním porovnají s otiskem uloženým v aplikaci; pozměněný soubor se
nespustí.

## Řešení potíží

**Vidím text „aplikace se nespustila“.**
Otevřeli jste `index.html`, což je zdrojový soubor pro vývojáře. Otevřete `dwh-studio.html`.

**Tlačítko „Otevřít složku“ chybí.**
Prohlížeč neumí pracovat s lokální složkou. Použijte Edge nebo Chrome.

**Prohlížeč se při otevření složky ptá na povolení.**
To je v pořádku. Bez povolení k zápisu nelze model uložit.

**Po přepnutí větve vidím starý model.**
Klikněte na **Znovu načíst**.

**Kontrola hlásí „kód není platný identifikátor“.**
Kód obsahuje mezeru, pomlčku, diakritiku nebo začíná číslicí. Pro takovou tabulku se SQL negeneruje, dokud
kód neopravíte.

**Test hlásí chybu u funkce, která v mé databázi funguje.**
Test běží v DuckDB. Funkce jiného dialektu v něm nemusí existovat. Chyba v testu neznamená chybu v cíli.

**`CURRENT_DATE` v testu selže.**
DuckDB v prohlížeči nemá potřebné rozšíření a aplikace ho záměrně nestahuje. Použijte
`CAST({{LOAD_TS}} AS DATE)`.

**Dokumentace se neotevře v novém okně.**
Prohlížeč zablokoval vyskakovací okno. Povolte je pro tuto stránku, nebo dokumentaci stáhněte.

**Upozornění na novou verzi se nikdy neukáže.**
Kontrola funguje jen tehdy, když je repozitář aplikace veřejný a má vydanou novější verzi.
