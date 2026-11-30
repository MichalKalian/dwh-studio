# Changelog

Novinky DWH Studio. Sekce aktuální verze se po aktualizaci zobrazí v aplikaci v okně „Co je nového“.
Formát: `## <verze> – <datum>` a odrážky.

## 0.46.1 – 2026-11-30

- Mřížka sloupců: sloupce s popisy jsou širší, takže se upozornění „chybí popis“ (hlavně v jiných jazycích) neláme uprostřed slova.
- Horní lišta se v užším okně víc stáhne, než se zalomí na druhý řádek; v angličtině a španělštině se při šířce 1440 px vejde na jeden.
- Test v DuckDB: krok „Vytvoření tabulek“ se po přepnutí jazyka přeloží jako zbytek aplikace.
- README, uživatelská příručka (se snímky) a SECURITY.md jsou nově i anglicky.

## 0.46.0 – 2026-11-30

- Sloupce z Excelu: blok buněk zkopírovaný v Excelu (název, kód, typ, PK, BK, Null, popis EN, popis CZ) vložený do pole pro nový sloupec přidá sloupce najednou. Blok vložený do buňky mřížky přepíše pole od této buňky doprava a dolů.
- Šířka levého seznamu a sloupců v mřížce sloupců jde měnit tažením za okraj; dvojklik vrátí původní šířku. Prohlížeč si šířky pamatuje.
- Oblíbené tabulky (hvězdička v záhlaví editoru tabulky) a pět naposledy otevřených jsou v seznamu tabulek nahoře nad vrstvami.
- Hledání (Ctrl+K) spouští i příkazy: nová tabulka, import, nový mapping, přizpůsobení diagramu, uložení, zpět a znovu, skrytí lišt, tmavý režim.
- Úvodní obrazovka nabízí až osm naposledy otevřených složek s modelem, ne jen poslední.
- Když je levý seznam skrytý a nic není vybrané, prázdná plocha nabídne tlačítko, které ho vrátí.

## 0.45.0 – 2026-11-30

- Víc místa na práci: levý seznam (tabulek, mappingů) jde skrýt tlačítkem ☰ vlevo nahoře nebo zkratkou Alt+B. Horní lištu sbalí tlačítko ▴ nebo Alt+H do tenkého proužku s názvem modelu; kliknutím na proužek se vrátí. Obojí si prohlížeč pamatuje.

## 0.44.1 – 2026-11-29

- Na úvodní obrazovce je odkaz „Podpořit vývoj“ (Ko-fi). Je to obyčejný odkaz; aplikace sama nic neodesílá.
- Aplikace je zveřejněná pod licencí MIT s dodatkem Commons Clause: smí se zdarma používat, upravovat a šířit, nesmí se prodávat. Autor a licence jsou uvedené na úvodní obrazovce a přímo v souboru `dwh-studio.html`, spolu se seznamem knihoven, ze kterých je sestavený.

## 0.44.0 – 2026-11-29

Bezpečnostní prověrka: aplikace teď počítá s tím, že model může přijít od někoho jiného (cizí repozitář, pull request, sešit Excelu) a jeho obsah se pokusí uniknout z místa, kam patří.

- Testovací databáze DuckDB je uzavřená navenek: dotaz už nemůže číst z internetu ani na něj zapisovat (`read_csv('https://…')`, `COPY … TO 'https://…'`) a toto nastavení nejde dotazem vrátit. Dřív mohlo Source SQL cizího modelu při spuštění testu odeslat data ven.
- Generované SQL: název nebo popis se zalomením řádku už nemůže „vypadnout“ z komentáře a stát se příkazem. Kód tabulky, sloupce nebo datový typ, který není platný identifikátor, se do SQL vůbec nedostane – SQL té tabulky se negeneruje a Kontrola to hlásí jako chybu („Kód, datový typ nebo ID obsahuje znaky, které nepatří do identifikátoru“). Totéž platí pro změnový skript, kontroly kvality dat a Airflow DAG.
- Dokumentace (HTML): stav, kardinalita a barva z modelu už nemohou vložit vlastní atribut, značku nebo styl.
- Export CSV: buňka začínající jako vzorec (`=`, `+`, `-`, `@`) dostane apostrof, aby ji tabulkový procesor nespustil.
- Import ze sešitu Excelu má limity velikosti; soubor, který se po rozbalení nafoukne do stovek megabajtů, se odmítne.
- Aplikace má zásadu Content Security Policy: nenačte skript odjinud a smí se spojit jen se dvěma adresami, které potřebuje (kontrola nové verze, stažení enginu DuckDB).
- Odkaz na novou verzi se z odpovědi GitHubu bere jen tehdy, vede-li na repozitář aplikace na github.com.

## 0.43.0 – 2026-11-29

- Dopad změny: editor tabulky má novou sekci „Dopad změny“, která ukazuje, co na tabulce a na každém jejím sloupci závisí – vazby z jiných tabulek, mappingy, které ji plní nebo z ní čtou, sloupce, které se z ní počítají, tabulky dál po toku dat, historizovaná tabulka a testovací data. Z každé položky jde závislou tabulku nebo mapping rovnou otevřít.
- Najde i sloupec, který se v Source SQL jen čte (ve spojení nebo podmínce) a žádný výstup se z něj nepočítá.
- Před smazáním tabulky nebo sloupce se dialog zeptá s výpisem toho, co na nich závisí, a upozorní, že vazby a mappingy se nesmažou, jen zůstanou rozbité. Sloupec, na kterém nic nezávisí, se smaže hned jako dosud.
- Hromadné smazání tabulek vypíše jen závislosti, které v modelu zůstanou (ne ty mezi mazanými tabulkami).

## 0.42.0 – 2026-11-28

- Lišty všech pohledů jsou na jednom řádku i v užším okně. Generované SQL a Dokumentace mají občasné volby v nabídce „Možnosti“ (schémata, cizí klíče, popisy, parametry běhu; režim návrhu, Source SQL, glosář, sloupce v diagramu), dvě tlačítka CSV v Dokumentaci jsou jeden výběr „Stáhnout CSV…“ a zaškrtávátka v pohledech Sloupce a Porovnání verzí nahradily výběry.
- Velké modely: diagram jde oddálit až na 5 % a „Přizpůsobit“ ukáže celý model i se stovkami tabulek (dřív se zastavilo na 20 %). Rozložení podle vazeb skládá tabulky bez vazeb do mřížky ve tvaru obrazovky místo čtyř dlouhých sloupců.
- Tmavý režim: dialogy mají okraj a tmavší pozadí za sebou, takže nesplývají se stránkou.
- Překlady: věty, které byly v cizích jazycích skládané z kousků kolem čísel a kódů (asi sto míst), jsou teď přeložené jako celé věty se správným slovosledem. V češtině se nic nezměnilo.

## 0.41.1 – 2026-11-27

- Lišta diagramu je zase jeden řádek: volby vzhledu (sloupce v tabulkách, skrytí standardních sloupců, tabulka v každé oblasti, navázané tabulky z jiných oblastí, zvýraznění po výběru) se přestěhovaly do jedné nabídky „Zobrazení“. V liště zůstal výběr diagramu a vrstvy, hledání tabulky, „Zobrazit jen…“ a vpravo přiblížení, rozložení a export.

## 0.41.0 – 2026-11-27

- Diagram po výběru tabulky zvýrazní, s čím souvisí: vybraná tabulka, tabulky s ní svázané a vazby mezi nimi zůstanou výrazné (vazby v barvě akcentu), ostatní tabulky a vazby zesvětlají. V liště se volí „Zvýraznit: přímé vazby“ (výchozí), „i nepřímé vazby“ nebo „nic“.
- Nepřímé vazby znamenají vše, na co tabulka odkazuje, a vše, co odkazuje na ni, přes libovolný počet kroků.
- Výřez „Zobrazit jen…“ má novou volbu „vybrané a vše propojené (přímé i nepřímé vazby)“: na plátně zůstanou jen tabulky spojené s vybranou, rozložené znovu.

## 0.40.0 – 2026-11-27

- Pull request z aplikace: po zapnutí v Nastavení (skupina Git) je v horní liště vedle větve odkaz „Pull request ↗“, který otevře stránku pro založení pull requestu z aktuální větve. Funguje pro repozitáře na GitHubu a v Azure DevOps (adresy https i ssh), adresu si aplikace přečte z `.git/config`. Aplikace sama nic neodesílá; commit a push se dál dělají v gitu.

## 0.39.0 – 2026-11-27

- Automatické rozložení diagramu už nedělá jeden nekonečný sloupec na vrstvu: vrstva s mnoha tabulkami se rozdělí do více sloupců tak, aby celý diagram měl tvar obrazovky (velký ukázkový model se 104 tabulkami má 13 sloupců po nejvýše deseti tabulkách). Tabulky svázané vazbami jsou ve sloupci u sebe.
- Nové rozložení „podle vazeb“ (Rozložit… v liště diagramu): tabulky propojené vazbami tvoří bloky bez ohledu na vrstvy, odkazované tabulky vlevo a ty, které na ně odkazují, vpravo; tabulky bez vazeb jsou na konci v mřížce. Hodí se pro modely, které nejsou stavěné po vrstvách.
- Rozmístění se dál ukládá s modelem (soubory `diagrams/`): tabulku lze po rozložení přesunout kamkoli a zůstane tam, i pro ostatní, kdo si model otevřou.

## 0.38.0 – 2026-11-27

- Užití sloupců: v mřížce sloupců tabulky je u každého sloupce vidět, v kolika tabulkách modelu je sloupec se stejným kódem (například „3×“). Najetím myší se vypíšou tabulky, kliknutím se otevře nový pohled Sloupce s tímto sloupcem.
- Nový pohled Sloupce (podzáložka u Tabulek): všechny sloupce modelu podle kódu s počtem užití, datovým typem a popisy. Sloupec, který je v různých tabulkách popsaný různě nebo někde popis nemá, je zvýrazněný; filtr „jen s rozdílným popisem“ ukáže jen ty.
- Řádek se rozbalí na jednotlivé výskyty: tabulka (kliknutím se otevře), popis EN a CZ k úpravě na místě a tlačítko „Použít všude“, které dá popis z tohoto řádku všem výskytům sloupce. Standardní sloupce a sloupce přebírané z domény se nepřepisují, ty se řídí typem tabulky a zdrojovou tabulkou.

## 0.37.0 – 2026-11-27

- Standardní sloupce se v mřížce sloupců tabulky i v mřížce mappingu sbalují tenkým řádkem na prvním místě: „▸ Standardní sloupce (6 skryto, kliknutím zobrazíte)“. Kliknutím se rozbalí, dalším kliknutím zase schovají. Zaškrtávátko „Skrýt standardní sloupce“ nad mřížkou zmizelo; volba se dál pamatuje a platí i pro diagram.

## 0.36.2 – 2026-11-27

- Pole v mřížkách (sloupce tabulky, vazby, výrazy mappingu, glosář, testovací data) zabírají celou buňku: kliknutí kamkoli do buňky ji začne upravovat, okraj kolem pole už klikání nezmenšuje.

## 0.36.1 – 2026-11-27

- Chybějící popis sloupce je v mřížce vidět jako nález: buňka je podbarvená a podtržená a stojí v ní „⚠ chybí popis“ (dřív jen nevýrazná kurzíva, která vypadala jako nápověda pole).

## 0.36.0 – 2026-11-27

- Celá aplikace je přeložená do angličtiny, španělštiny a francouzštiny: všechny pohledy, dialogy, nápovědy u tlačítek a také hlášky kontrol modelu a generátoru SQL. Jazyk se přepíná v horní liště a pamatuje se v prohlížeči, výchozí je čeština.
- Nepřekládá se nic, co vkládá uživatel: názvy a popisy tabulek a sloupců, názvy oblastí, typů tabulek a vrstev, glosář a SQL. Beze změny zůstává i generované SQL (včetně komentářů v něm), dokumentace modelu, šablona importu a tento přehled novinek.

## 0.35.0 – 2026-11-27

- Nálezy kontrol jsou vidět přímo v buňce mřížky sloupců: prázdný popis říká „chybí anglický popis“ / „chybí český popis“, popis končící tečkou, neznámý datový typ nebo příliš dlouhý kód mají buňku podtrženou a důvod napsaný hned pod hodnotou. Platí i pro standardní sloupce, jejichž popis z typu tabulky končí tečkou.
- Klávesové zkratky: Alt+1 až Alt+7 přepínají záložky, lomítko skočí do hledání v liště pohledu, Alt+N založí tabulku nebo mapping, Alt+I otevře import, Alt+C skočí na nový sloupec. V mřížce sloupců Enter přejde na stejné pole o řádek níž (Shift+Enter výš), Alt+↑/↓ posune sloupec a Alt+Delete ho odebere. V diagramu +, −, 0, Enter, F (tok dat vybraných) a Esc.
- Přehled všech zkratek se otevře klávesou ? nebo F1, případně tlačítkem „?“ v horní liště.
- Jazyky aplikace jsou čeština, angličtina, španělština a francouzština (místo původních sedmi). Nic, co vkládá uživatel, se nepřekládá.

## 0.34.0 – 2026-11-27

- Jazyk aplikace: v horní liště a na úvodní obrazovce je přepínač jazyka (od verze 0.35 CZ / EN / ES / FR). Volba se pamatuje v prohlížeči, výchozí je čeština.
- První přeložená část je horní lišta se záložkami, hlášky o změnách na disku, obnově práce a přejmenování a úvodní obrazovka. Ostatní pohledy zatím zůstávají česky a budou následovat; text bez překladu se vždy zobrazí česky.

## 0.33.0 – 2026-11-27

- Výřez diagramu: vyberte jednu nebo více tabulek a v liště zvolte „Zobrazit jen…“ – vybrané tabulky, jejich tok dat (vše, z čeho se přes mappingy plní a co se z nich plní dál), nebo vybrané a jejich sousedy podle vazeb. Výřez se rozloží sám, jde v něm posouvat tabulky i exportovat SVG a uložené rozmístění diagramu se nemění. Křížek ve štítku výřezu vrátí celý diagram.
- Karta vlastností tabulky zvýrazňuje pole, ke kterým mají kontroly co říct (kód, typ, popisy, oblasti): pole je orámované barvou úrovně a pod ním je napsáno, co je špatně.
- Popisy nekončí tečkou: výchozí standardy, ukázkový model i šablona importu jsou bez teček a nová kontrola „Popis končí tečkou“ (varování, lze vypnout) hlídá anglické i české popisy tabulek, sloupců a standardních sloupců. Tlačítko „Odebrat tečky z popisů“ na záložce Kontrola je odstraní v celém modelu najednou.

## 0.32.0 – 2026-11-27

- Zvýraznění nálezů kontrol přímo tam, kde jsou: řádek sloupce nebo vazby s chybou či varováním má barevný pruh, podbarvení a značku „!“, která po najetí myší řekne, co je špatně. Záložky Sloupce a Vazby v editoru tabulky mají tečku, když v nich něco je.
- Stejně jsou označené cílové sloupce v mappingu (například povinný sloupec bez výrazu) a sloupce v boxech diagramu. V seznamu tabulek je počet nálezů červený, pokud jde o chybu.
- Doporučení (chybějící popisy apod.) se v řádcích neznačí, zůstávají na záložce Kontrola.
- Tok dat: záložka „Linie sloupců“ v editoru tabulky je nově „Tok dat“ a nahoře má graf. Ukazuje vše, z čeho se tabulka přes mappingy plní (vlevo), a vše, co se z ní plní dál (vpravo), přes libovolný počet kroků.
- Tok jednoho sloupce: ve výběru nad grafem nebo klikem na kód sloupce v tabulce pod ním se graf přepne na jeden sloupec a sleduje ho přes výrazy mappingů od stagingu až po datamart. Klik na box otevře tabulku (u sloupce rovnou s jeho tokem), klik na šipku otevře mapping.

## 0.31.0 – 2026-11-27

- Import tabulek ze sešitu Excelu (.xlsx): v okně Import (záložka Tabulky) tlačítko „Načíst sešit .xlsx…“ načte více tabulek najednou včetně vazeb mezi nimi. Tlačítko „Stáhnout šablonu“ dá sešit s listy Tabulky, Sloupce a Vazby a malým příkladem.
- Listy se poznají podle záhlaví (česky i anglicky), ne podle názvu: seznam sloupců (tabulka, sloupec, datový typ, PK, povinný, popisy), volitelně seznam tabulek (název, typ tabulky, oblast, popisy) a seznam vazeb (tabulka, sloupec, cílová tabulka, cílový sloupec, kardinalita, název). Funguje i sešit s jedním listem na tabulku a vazba zapsaná přímo u sloupce jako `TABULKA.SLOUPEC`.
- Vazby se převedou na kódy vzniklých tabulek a sloupců (i když je generuje glosář) a mohou vést i na tabulky, které už v modelu jsou. Co se nepodařilo přiřadit, je před vytvořením vypsané pod náhledem.
- Sešit se čte přímo v prohlížeči, nic se nikam neposílá a aplikace kvůli tomu nepřibírá žádnou knihovnu.

## 0.30.3 – 2026-11-27

- Šířky i v ostatních mřížkách: v editoru typu tabulky (Standardy) mají název, kód a role šířku podle obsahu a mřížka se v úzkém okně posouvá do strany; glosář má pevné šířky pojmu, zkratky a domény a zbytek patří popisu.
- Popisy sloupců v mřížkách (sloupce tabulky, sloupce typu tabulky) se zalamují na více řádků a řádek s nimi roste, takže delší popis je vidět celý.
- Mřížka testovacích dat: sloupec je tak široký jako jeho nejdelší hodnota (například IBAN už není oříznutý).

## 0.30.2 – 2026-11-27

- Mřížka sloupců tabulky má šířky podle obsahu: název a kód dostaly víc místa, příznaky PK, BK a Null jsou úzké, takže dlouhé názvy a kódy už nejsou oříznuté. V úzkém okně se mřížka posouvá do strany, místo aby text ořezávala.

## 0.30.1 – 2026-11-27

- Mřížky (sloupce tabulky, vazby, výrazy mappingu, glosář) už nemají rámeček kolem každého pole. Hodnoty vypadají jako text; rámečky polí se ukážou na řádku pod myší a u pole, které právě upravujete.

## 0.30.0 – 2026-11-27

- Nový vzhled celé aplikace (návrh „B · Hustý“ vybraný ze tří variant): tmavá horní lišta se záložkami, kompaktnější řádky a písmo, ostré rohy, modrozelený akcent. Na obrazovku se vejde víc tabulek, sloupců a kroků.
- Seznamy vlevo mají vrstvy jako pruhy a vybraná položka je vyplněná barvou, takže je na první pohled vidět, kde jste.
- Nastavení modelu je tabulka vlastností ve skupinách (Model, SQL a vrstvy, Pojmenování, Ukládání): vlastnost, hodnota a vysvětlení vedle sebe. Nově ukazuje i schémata zvoleného členění vrstev.
- Tmavý režim má stejný vzhled v tmavých barvách.

## 0.29.0 – 2026-11-27

- Přehlednější Test v DuckDB: záložka má stejné rozvržení jako Tabulky. Vlevo je seznam (Průběh testu, SQL konzole a tabulky po vrstvách), vpravo hned nahoře obsah vybrané položky. Data tabulky už nejsou až na konci stránky a není potřeba se vracet do seznamu kroků.
- Tabulka v seznamu ukazuje, jak v poslední dávce dopadla (✓ nebo ✗), kolik má řádků a zda má testovací data (●) a očekávaný výsledek (◎). Seznam se prochází šipkami a vrstvy jdou sbalit.
- U vybrané tabulky jsou čtyři sekce: Data v databázi (načtou se sama a po každé dávce se obnoví), Testovací data, Očekávaný výsledek a Kroky, které se tabulky týkaly (testovací data, mapping, kvalita dat, očekávaný výsledek) s chybou a SQL.
- Tlačítko „Data“ v průběhu testu otevře tabulku s jejími daty, „SQL“ otevře krok v konzoli; výsledek dotazu je hned pod editorem.

## 0.28.1 – 2026-11-27

- Legendu diagramu lze sbalit kliknutím na „Legenda“ (pamatuje se v prohlížeči); v menším okně zakrývala velkou část diagramu.

## 0.28.0 – 2026-11-27

- Větev gitu v horní liště: když je otevřená složka kořenem repozitáře, ukazuje se vedle názvu modelu aktuální větev (čte se z `.git/HEAD`). Po přepnutí větve v gitu se údaj obnoví při návratu do okna.
- Vlastní dialogy: potvrzení (smazání, zahození změn, přepsání souborů), dotaz na název kopie tabulky a hlášky jsou okna aplikace místo systémových oken prohlížeče. Respektují tmavý režim, mazání má červené tlačítko, Enter potvrzuje a Esc ruší.
- Horní lišta se v užším okně zhustí a když se nevejde, zalomí se; tlačítka Uložit a Zavřít už nemohou vyjet mimo obrazovku.

## 0.27.0 – 2026-11-26

- Oprava: když přepis Source SQL po přejmenování změní název sloupce, který dotaz vrací (například `C.CUST_KEY` → `C.CUST_ID`), upraví se i výrazy cílových sloupců, které ho čtou (`SRC.CUST_KEY` → `SRC.CUST_ID`). Dosud zůstaly na starém názvu a plnění selhalo. Náhled před přepsáním tyto výrazy vypisuje.
- Čitelný oddálený diagram: pod 45 % přiblížení tabulky místo nečitelných řádků sloupců ukazují svůj kód velkým písmem a názvy oblastí se zvětší nad rámce. Export do SVG kreslí vždy plné tabulky.
- Přehledová mapa v levém dolním rohu diagramu ukazuje celý model a právě zobrazenou část; kliknutím nebo tažením se v diagramu přesunete.
- Seznamy tabulek a mappingů: vrstvy jdou sbalit kliknutím na jejich název (pamatuje se v prohlížeči) a ukazují počet položek; hledání prohledává i sbalené vrstvy. Šipkami nahoru a dolů se prochází seznam a položka se rovnou otevírá.

## 0.26.1 – 2026-11-26

- Nižší vlastnosti tabulky, aby byly sloupce vidět hned: u Oblastí se vypisují jen oblasti, do kterých tabulka patří (odebírají se křížkem), další se přidá z nabídky „+ Přidat oblast…“. Dosud se vypisovaly všechny oblasti modelu, což u modelu s desítkami oblastí zabralo půl obrazovky.
- Popisy tabulky mají jeden řádek a rostou s textem.

## 0.26.0 – 2026-11-26

- Jednotné ovládání: každý pohled se ovládá z jedné lišty pod záložkami. Vlevo v ní jsou podzáložky, hledání a filtry, vpravo akce (nová tabulka, import, uložit SQL, stáhnout dokumentaci…). Panel vlevo u Tabulek a Mappingů už jen vypisuje objekty k výběru.
- Tabulky a Mappingy: hledání, filtr oblasti a stavu, Hromadně, Import a Nová tabulka / Nový mapping se přesunuly z levého panelu do lišty. Formulář nové tabulky a hromadné akce se otevírají jako druhý řádek lišty. Lišta ukazuje, kolik objektů filtr zobrazuje.
- Výstupy (Generované SQL, Porovnání verzí, Test, Dokumentace): volby a tlačítka jsou v liště vedle podzáložek místo samostatných panelů na stránce.
- Kontrola, Oblasti, Glosář a Standardy: filtry a tlačítka „+ Nová oblast“, „+ Nové členění vrstev“, „+ Nový typ tabulky“, Import a Přegenerovat kódy jsou v liště.
- Lišta zůstává při posouvání stránky nahoře, takže ovládání je pořád po ruce.

## 0.25.0 – 2026-11-26

- Velký demo model: na úvodní obrazovce je vedle dema i „Velký demo model (104 tabulek)“. Je to ukázkový model čtyřikrát (banka, pojišťovna, hypotéky, úvěry) se 60 mappingy a 24 oblastmi, aby šlo vyzkoušet, jak se aplikace chová s modelem skutečné velikosti. Celý proběhne i na záložce Test.
- Oprava: po přejmenování tabulky se přejmenovaný cizí klíč propsal do tabulek, které na ni odkazují, ale ne do jejich historizovaných tabulek (např. `CNTRY_KEY` v `CUST_H`). Ty se srovnaly až při další úpravě zdrojové tabulky.

## 0.24.0 – 2026-11-26

- Svižnější psaní ve velkých modelech: po každé úpravě se zjišťuje, které soubory se změnily, a dosud se kvůli tomu celý model znovu převáděl do YAML. Teď se převádí jen to, co se opravdu změnilo (u modelu s 260 tabulkami z desítek milisekund na zlomek milisekundy na každý stisk klávesy).
- Plynulejší diagram: při posunu, přiblížení a tažení tabulky se už nepřekreslují všechny tabulky a vazby, jen to, co se hýbe.
- Rychlejší otevření modelu a kontrola změn ve složce po návratu do okna: soubory se čtou souběžně, ne jeden po druhém.
- Záložka prohlížeče ukazuje název modelu a tečkou (●) neuložené změny, takže je to vidět i při přepnutí do jiné záložky nebo okna.
- Seznamy tabulek a mappingů počítají nálezy kontrol jednou, ne zvlášť pro každý řádek.

## 0.23.2 – 2026-11-26

- Oprava: odkazy uvnitř dokumentace (kliknutí na tabulku v diagramu, obsah vlevo, odkazy mezi tabulkami) fungují i v náhledu v aplikaci a v dokumentaci otevřené v novém okně. Dosud fungovaly jen ve staženém souboru.

## 0.23.1 – 2026-11-26

- Dokumentaci lze otevřít v novém okně (Výstupy → Dokumentace → Otevřít v novém okně), bez stahování souboru. Otevře se s právě zvoleným rozsahem a volbami; odtud ji lze číst, vytisknout nebo uložit jako PDF.

## 0.23.0 – 2026-11-26

- Střídmější barvy: typy tabulek a oblasti mají tlumenou paletu místo sytých barev, klidnější je i modrá ovládacích prvků a značky klíčů a historizace v diagramu.
- Dokumentace používá barvu jen jako malou značku: typ, oblast a stav jsou neutrální štítky s barevným čtverečkem, klíče PK/BK/FK nenápadné rámečky, pruh a vodoznak návrhu jsou šedé.
- Model uložený starší verzí si při otevření vymění původní výchozí barvy typů tabulek a oblastí za tlumené (formát modelu 10). Barvy, které jste si zvolili sami, zůstávají.

## 0.22.0 – 2026-11-26

- Nová podoba dokumentace modelu: obsah v postranním panelu, souhrn v hlavičce, přehled tabulek u každé vrstvy, tabulky jako karty, barevné značky klíčů, popisy EN a CZ v jednom sloupci a seznam tabulek, které na tabulku odkazují.
- Dokumentace vždy obsahuje diagram. Kliknutím na tabulku v diagramu se přejde na její popis. Celý model se kreslí podle oblastí, oblast svým diagramem z aplikace (včetně ručního rozmístění); volí se, zda tabulky ukazují klíče, všechny sloupce nebo jen názvy.
- Rozsah dokumentace: celý model, jedna vrstva nebo jedna oblast. Stejný rozsah platí i pro seznamy v CSV.
- Dokumentace jako návrh: dokument je označený jako návrh k připomínkám (pruh v hlavičce a vodoznak), má datum a navíc ukazuje stavy rozpracovanosti a poznámky pro tým u tabulek a mappingů se souhrnem otevřených bodů.

## 0.21.0 – 2026-11-26

- Pořadí plnění: Výstupy → Generované SQL ukazují plán plnění. U každého mappingu je vidět, na které mappingy čeká, a etapa; mappingy stejné etapy na sobě nezávisejí a mohou běžet souběžně.
- Orchestrace: s vygenerovaným SQL se do `generated/<dialekt>/orchestration/` zapíše `load_plan.json` (pořadí, etapy a závislosti pro libovolný plánovač) a `airflow_dag.py` (hotový DAG pro Airflow, který spouští soubory z `load/` a dosazuje ID dávky a čas načtení).
- Kontroly kvality dat generované z modelu: unikátní primární klíč, unikátní business klíč (u verzovaných tabulek jedna aktuální verze na klíč) a cizí klíče bez osiřelých řádků. Jsou vidět ve Výstupech → Generované SQL a zapisují se do `generated/<dialekt>/tests/` (soubor na tabulku a `_summary.sql` s jedním řádkem za kontrolu).
- Záložka Test spouští kontroly kvality po každé dávce (krok „Kvalita dat“ u každé naplněné tabulky) a u porušené kontroly vypíše příklady klíčů.
- Nová kontrola modelu: mappingy, které na sobě závisejí v kruhu.

## 0.20.1 – 2026-11-26

- Přehlednější Kontrola: nahoře jsou jen kontroly, které něco našly, seřazené od chyb po doporučení a podle počtu nálezů; počet je hned před názvem kontroly.
- Nálezy lze přepnout na pohled podle tabulky nebo mappingu (co všechno je potřeba opravit na jednom objektu), filtrovat kliknutím na úroveň a rozbalit všechny najednou.
- Kontrolu lze vypnout přímo u nálezu. Úplný seznam kontrol s vypínači je pod nálezy ve sbalené sekci „Všechny kontroly“.

## 0.20.0 – 2026-11-26

- Úplnější DDL: popisy tabulek a sloupců se generují jako komentáře v databázi (`COMMENT ON`, v Databricks `ALTER COLUMN … COMMENT`, v MS SQL rozšířená vlastnost `MS_Description`). Jazyk popisů (anglicky, česky, negenerovat) se volí ve Výstupech → Generované SQL; kde popis ve zvoleném jazyce chybí, použije se druhý.
- Sekce DDL v editoru tabulky ukazuje celý skript tabulky: CREATE TABLE s primárním klíčem, popisy a cizí klíče z jejích vazeb.
- Soubory `generated/<dialekt>/ddl/<TABULKA>.sql` obsahují i popisy.
- Vlastnosti tabulky jsou zarovnané do čtvrtin: název, kód, typ a stav mají stejnou šířku a jejich okraje lícují s popisy, oblastmi a poznámkou pod nimi.

## 0.19.1 – 2026-11-26

- Přehlednější editor tabulky: vlastnosti jsou v jedné kartě se zarovnanou mřížkou (název, kód, typ a stav v jednom řádku, pod nimi popisy, oblasti a poznámka).
- Kartu vlastností lze sbalit, aby sloupce začínaly hned pod názvem; sbalená ukazuje oblasti, popis a poznámku. Volba se pamatuje.
- Historizovaná tabulka se vytváří tlačítkem v záhlaví a odkaz na ni je v řádku pod názvem; stav tabulky je vidět jako tečka u názvu.

## 0.19.0 – 2026-11-26

- Stabilní ID tabulek a sloupců: každá tabulka a každý sloupec má v YAML trvalé `id`, které se při přejmenování nemění. Dvě verze modelu (větve, složky) se tak shodnou na tom, která tabulka a který sloupec je který.
- Změnový skript a porovnání verzí poznají přejmenování sloupce i proti jiné složce samy, bez potvrzování, a to i když se sloupec zároveň přesunul. Potvrzují se už jen odhady u modelů bez ID.
- Přejmenování sloupce se do mappingů a testovacích dat propíše i tehdy, když se současně změní pořadí sloupců. Smazaný a nově přidaný sloupec se už nepovažuje za přejmenování.
- Starší model dostane ID při otevření; odvozují se z kódů, takže ve všech větvích vyjdou stejně. Po otevření se model ukáže jako změněný a uložením se ID zapíšou. Doporučení: převeďte model v hlavní větvi dřív, než v ostatních větvích začnete přejmenovávat.
- Formát modelu má verzi 9.

## 0.18.0 – 2026-11-26

- Ochrana před přepsáním cizích změn: když se soubory modelu na disku změní mimo aplikaci (přepnutí větve, `git pull`, ruční úprava), aplikace na to po návratu do okna upozorní a před uložením se zeptá, zda je přepsat. Nabídne také znovunačtení.
- Ověření DuckDB: stažené i lokální soubory databáze se před spuštěním porovnají s otiskem (SHA-256) pevně daným v aplikaci. Pozměněný nebo jiný soubor se nespustí.
- DuckDB si už sama nestahuje rozšíření z internetu. Dotaz, který rozšíření potřebuje (například `CURRENT_DATE` vyžaduje ICU), skončí srozumitelnou chybou. Kromě samotné databáze tak aplikace nic nestahuje.
- Parametry běhu `{{LOAD_TS}}` a `{{BATCH_ID}}` lze použít i v Source SQL a ve výrazech sloupců, například `CAST({{LOAD_TS}} AS DATE)` pro datum snímku. Ukázkový model tak počítá denní snímek zůstatků místo `CURRENT_DATE`.
- Vygenerované SQL pro PostgreSQL je nově ověřené spuštěním ve skutečné databázi (DDL s cizími klíči, celý ukázkový model ve třech dávkách, změnový skript).
- Automatické testy hotové aplikace v prohlížeči (otevření složky, uložení, obnova konceptu, Zpět/Znovu, test v DuckDB bez přístupu k síti), spouštěné i v CI.

## 0.17.0 – 2026-11-26

- Rozšířený ukázkový model: 26 tabulek místo 13 (účty, transakce, karty, pobočky a produkty se stagingem, historií, dimenzemi a dvěma fakty) v šesti oblastech.
- 15 mappingů pokrývá celý tok od stagingu po datamart: merge, SCD2, přírůstková fakta a detekce smazaných účtů. Všechny běží v DuckDB.
- Testovací data pro všechny stagingové tabulky a číselníky, očekávané výsledky pro dvě dimenze a ukázkové stavy s poznámkami.

## 0.16.0 – 2026-11-26

- Linie sloupců: u tabulky nová sekce „Linie sloupců“ ukazuje, ze kterých zdrojových sloupců se sloupec počítá a kam dál teče. V mappingu je zdroj vidět u každého cílového sloupce.
- Smazání ve zdroji: mapping lze označit jako úplný zdroj. Merge pak chybějící záznamy označí příznakem smazání (a vrácené znovu oživí), SCD2 uzavře jejich aktuální verzi.
- Očekávané výsledky testu: k tabulce lze zadat očekávaný obsah po spuštění mappingů (i převzetím z DuckDB). Test ho porovná se skutečností a vypíše chybějící a přebývající řádky.
- Formátování Source SQL jedním tlačítkem.
- Porovnání verzí: přehled změn po objektech (tabulky, mappingy, oblasti, glosář, nastavení) proti poslednímu uloženému stavu nebo jiné složce, spolu se změnovým skriptem.
- Kopie tabulky a hromadné akce nad tabulkami (oblast, stav, typ, smazání).
- Najít a nahradit v celém modelu (Ctrl+H) s náhledem změn: názvy, popisy, Source SQL a výrazy.
- Stav rozpracovanosti (návrh, hotovo, schváleno) a poznámka u tabulek a mappingů, s filtrem v seznamech.
- Vygenerované SQL lze ukládat automaticky při každém uložení modelu.
- DuckDB lze spustit z lokální složky bez přístupu k internetu. Knihovna pro práci s DuckDB je nově součástí aplikace.
- Formát modelu má verzi 8.

## 0.15.0 – 2026-11-26

- Změnový skript (Výstupy): CREATE a ALTER příkazy, které databázi převedou ze starší verze modelu na současnou. Porovnává se s posledním uloženým stavem nebo s jinou složkou s modelem (například s větví main). Přejmenování se potvrzují, mazání je ve výchozím stavu jen jako komentář.
- Mapování ze zdroje: u každého cílového sloupce lze vybrat sloupec zdrojové tabulky; doplní se do Source SQL a nastaví se výraz. Tlačítko „Spárovat se zdroji podle názvu“ to udělá pro všechny shodné sloupce najednou.
- Záchrana neuložené práce: rozpracované změny se průběžně zálohují v prohlížeči. Po zavření karty nebo pádu se při příštím otevření modelu nabídne jejich obnovení.
- Import glosáře z CSV nebo z buněk zkopírovaných z Excelu, s náhledem nových pojmů, změněných zkratek a kolizí.
- Kontrola SQL při psaní: volitelně se Source SQL i výrazy sloupců průběžně ověřují v DuckDB proti tabulkám modelu, včetně čísla řádku s chybou.

## 0.14.0 – 2026-11-26

- Méně záložek: SQL, Test a nová Dokumentace jsou pod záložkou Výstupy; Nastavení modelu, Glosář a Standardy pod záložkou Nastavení.
- Tlačítka Zpět a Vpřed mezi pohledy (←, →, Alt+šipky): po prokliku do tabulky nebo mappingu se vrátíte tam, odkud jste přišli.
- Editor tabulky je rozdělený na sekce Sloupce, Vazby, Mappingy, DDL a Kontrola; otevřená sekce se pamatuje.
- Diagram: výběr více tabulek (Shift+klik nebo Shift+tažení) a jejich společný přesun, pole „Najít tabulku“ s vystředěním a značka u tabulek s chybou nebo varováním.
- Dokumentace modelu: datový slovník jako jeden soubor HTML (tabulky po vrstvách, sloupce, popisy, vazby, plnění) a seznamy sloupců a tabulek v CSV pro Excel.
- Uložení vygenerovaného SQL do složky modelu: jeden soubor na tabulku a na mapping v `generated/<dialekt>/`, aby šlo SQL verzovat v gitu.

## 0.13.0 – 2026-11-26

- Datová linie: nový pohled v diagramu ukazuje, ze kterých tabulek se která plní. Šipky jsou mappingy, klik na tabulku zvýrazní celý její tok od zdrojů po cíle, klik na název mappingu ho otevře.
- Import tabulek: z příkazů CREATE TABLE nebo ze seznamu sloupců zkopírovaného z Excelu. Datové typy se převedou na logické, primární klíč zdroje se označí jako business klíč.
- Navazující tabulka jedním klikem: z tabulky vznikne další tabulka toku (ze stagingu doménová, z doménové dimenze) i s mappingem, který má předvyplněné Source SQL a výrazy sloupců.
- Hromadné úpravy sloupců: výběr více sloupců a nastavení typu, NULL/NOT NULL, přesun nebo smazání. Pořadí sloupců lze měnit přetažením.
- Testovací data v mřížce místo psaní CSV, s vložením buněk zkopírovaných z Excelu. Zápis jako CSV zůstává jako volba.

## 0.12.0 – 2026-11-26

- Zpět a Znovu: tlačítka ↶ ↷ v horní liště a zkratky Ctrl+Z a Ctrl+Shift+Z. Psaní do jednoho pole se vrací jako jeden krok, historie má až 100 kroků.
- Přehled neuložených změn: tlačítko „Změny“ ukáže nové, změněné a smazané soubory modelu a u každého rozdíl po řádcích. Uložit lze přímo z přehledu.
- Hledání v modelu (Ctrl+K): tabulky, sloupce, mappingy, oblasti, pojmy glosáře a záložky v jednom poli, bez ohledu na diakritiku.
- Přepis Source SQL po přejmenování: po přejmenování tabulky nebo sloupce aplikace nabídne náhled změn v ručně psaném SQL a po potvrzení je přepíše. Přepisují se odkazy na tabulku a sloupce zapsané s tabulkou nebo jejím aliasem.
- Přepis schémat v Source SQL už nezasahuje do řetězců a komentářů.

## 0.11.0 – 2026-11-26

- Typy tabulek lze upravovat přímo v aplikaci na záložce Standardy: název, vrstva, barva, prefix a sufix kódu, historizace a povinné sloupce včetně role a popisů. Nový typ lze založit prázdný nebo jako kopii.
- Uložením typu se přegenerují tabulky, které ho používají: standardní sloupce, kódy podle prefixu a sufixu a schéma podle vrstvy. Vazby, cizí klíče, mappingy, diagramy a testovací data se přizpůsobí.
- Editor nedovolí uložit typ s neplatným kódem, neznámým zástupným symbolem nebo datovým typem ani s duplicitní rolí. Typ, který používá nějaká tabulka, nelze smazat.
- Historizovaná tabulka se na zdrojovou tabulku váže vlastním klíčem, takže funguje i při rozdílném pojmenování klíčů obou typů.
- Přegenerování kódů z glosáře nově opraví i cizí klíče v podřízených tabulkách.

## 0.10.0 – 2026-11-26

- Diagram podle oblastí má volbu „tabulku v každé její oblasti“: tabulka ve více oblastech se zakreslí v každé z nich, mimo svou hlavní oblast jako zástupce (čárkovaný, průsvitný rámeček).
- Vazby vedou na tabulku ve stejné oblasti, pokud tam je, jinak na její hlavní výskyt. Zástupce ukazuje jen vazby uvnitř své oblasti.
- Zástupce má vlastní uložené umístění a lze ho přesouvat samostatně. Při odebrání tabulky z oblasti zmizí.
- Formát modelu má verzi 7.

## 0.9.0 – 2026-11-26

- Nový diagram „Celý model podle oblastí“: tabulky jsou seskupené podle oblasti a každá oblast je zakreslená jako barevný rámec s názvem a počtem tabulek.
- Celou oblast lze přesunout tažením za její název. Rozmístění se ukládá zvlášť (`diagrams/_areas.yaml`), původní diagram celého modelu zůstává.
- Tabulka ve více oblastech je zakreslená ve své hlavní oblasti, ostatní jsou u ní vyznačené barevnou tečkou. Hlavní oblast se volí v editoru tabulky.
- Rámce oblastí jsou i v exportu do SVG a fungují s filtrem vrstev.

## 0.8.0 – 2026-11-26

- Členění vrstev lze upravovat přímo v aplikaci na záložce Standardy: nové členění, přejmenování, přidání, odebrání a pořadí vrstev, název schématu a přiřazení typů tabulek do schémat.
- Úpravy se dělají v konceptu a uloží se najednou. Uložením aktivního členění se tabulky přesunou do nových schémat, mappingy se přejmenují a odkazy v Source SQL se přepíšou.
- Členění lze ze seznamu rovnou použít nebo smazat. Editor nedovolí uložit členění s neplatným nebo duplicitním názvem schématu ani s typem tabulek bez schématu.
- Kontrola modelu hlásí chybu, pokud je aktivní členění nepoužitelné (například po ruční úpravě YAML).

## 0.7.0 – 2026-11-26

- Vrstva je schéma v databázi. Členění vrstev (STG/REF/CORE/HIST/MART, L0/L1/L2, Bronze/Silver/Gold) teď určuje schéma každé tabulky v DDL, v plnicím SQL i v testu.
- Při změně členění se odkazy `schéma.tabulka` v Source SQL mappingů přepíšou na nová schémata a mappingy se přejmenují.
- Typ tabulky už nemá vlastní schéma, bere ho z vrstvy. Formát modelu má verzi 6.
- Oblasti zůstávají čistě logickým seskupením tabulek.

## 0.6.0 – 2026-11-26

- Tmavý režim: přepínač ☾/☀ v horní liště, výchozí se řídí nastavením systému. Export diagramu do SVG zůstává světlý.
- Popisy tabulek a sloupců zvlášť anglicky a česky. Dosavadní popis se převede na český, standardní sloupce mají oba.
- Slovo, které není v glosáři, lze přidat tlačítkem + přímo u názvu tabulky nebo sloupce i v kontrole modelu. Zkratka se navrhne a kódy se hned přegenerují.
- Standardní sloupce lze skrýt v editoru tabulky, v diagramu i v mappingu.
- Členění vrstev: STG/REF/CORE/HIST/MART, L0/L1/L2 nebo Bronze/Silver/Gold. Volí se v Nastavení, podle něj se seskupují seznamy a filtruje diagram. Další členění lze doplnit do standardů.
- Mappingy se pojmenovávají podle standardu vrstva_tabulka_vzor, například `CORE_CUST_MERGE`. Šablonu lze změnit v Nastavení, ručně zadané ID zůstává.
- Nová záložka Kontrola: přehled všech nálezů podle pravidel, která lze vypínat. Nová pravidla hlídají chybějící popisy, primární a business klíč, neznámý datový typ, nesoulad typů ve vazbě, tabulky bez oblasti, vazby nebo mappingu a další.
- Formát modelu má verzi 5. Stávající mappingy se při načtení přejmenují podle standardu.

## 0.5.0 – 2026-11-26

- Nová záložka Test: tabulky modelu se vytvoří v databázi DuckDB přímo v prohlížeči, načtou se testovací data a mappingy se spustí v pořadí podle zdrojů. U každého kroku je vidět výsledek, počet řádků a případná chyba databáze.
- Testovací data jako CSV pro každou tabulku, uložená v `testdata/<KÓD>.csv`. Stačí vyplnit vlastní sloupce, technické sloupce se doplní samy. Vzorek dat lze vygenerovat ze sloupců tabulky.
- Další dávka: po úpravě testovacích dat se znovu načte staging a mappingy se spustí s dalším ID dávky, takže je vidět aktualizace i nové verze SCD2.
- SQL konzole nad testovací databází se zvýrazněním, napovídáním a zobrazením výsledku.
- DuckDB se při prvním spuštění testu stáhne z internetu (cdn.jsdelivr.net, asi 36 MB), soubor aplikace se nezvětšil. Data modelu zůstávají v prohlížeči.
- Ukázkový model má testovací data a jeho mappingy běží i v DuckDB.
- Formát modelu má verzi 4.

## 0.4.0 – 2026-11-26

- Generování DDL: CREATE TABLE z logických datových typů pro Oracle, MS SQL, Databricks, Snowflake, PostgreSQL a DuckDB, včetně primárních klíčů, generovaných surrogate klíčů a volitelně schémat a cizích klíčů.
- Generování plnicího SQL z mappingů podle vzoru plnění: full load, incremental, merge/SCD1 a SCD2. Časová razítka, ID dávky, platnost od–do, příznak aktuální verze a hash doplní vzor sám.
- Nová záložka SQL: DDL celého modelu a plnicí skript všech mappingů v pořadí podle zdrojů, s volbou dialektu, kopírováním a stažením souboru.
- U tabulky je sekce DDL, u mappingu sekce Plnicí SQL.
- Parametry běhu `{{BATCH_ID}}` a `{{LOAD_TS}}` zůstávají v SQL jako zástupné symboly, na záložce SQL za ně lze dosadit hodnotu.
- Standardní sloupce mají v `standards/table-types.yaml` nově roli (např. `valid_to`, `batch_id`), podle které generátor pozná jejich význam. Starším modelům se role doplní při načtení.
- Kontrola modelu hlásí, co brání vygenerování plnění (chybějící klíč, povinný sloupec bez hodnoty).
- Formát modelu má verzi 3.

## 0.3.0 – 2026-11-26

- Mappingy: nová záložka, kde se pro cílovou tabulku popíše plnění. Vzor plnění (full load, incremental, merge/SCD1, SCD2), zdroje, Source SQL a výraz pro každý cílový sloupec.
- Editor Source SQL se zvýrazněním syntaxe podle dialektu a napovídáním tabulek a sloupců modelu (Ctrl+mezerník).
- SQL dialekt se bere z nastavení modelu a každý mapping si ho může přepsat.
- Zdroje lze zjistit ze SQL, ze zdrojů vygenerovat kostru dotazu a sloupcům předvyplnit výrazy. Náhled výsledného dotazu.
- Mappingy se ukládají do `mappings/<ID>.yaml` a při přejmenování tabulky nebo sloupce se upraví samy. Kontrola modelu hlídá neexistující cílové tabulky a sloupce.
- Formát modelu má verzi 2. Starší verze aplikace model s mappingy neotevře, aktualizujte ji.
- Ukázkový model obsahuje tři mappingy (zákazník, jeho historie a dimenze).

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
