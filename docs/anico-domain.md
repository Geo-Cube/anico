# AniCo – doménový kontext pro agenty (MVP: US-01 až US-06, UC-07 až UC-10)

Kompaktní výtah z business analýzy (BPMI DL Business Model – Tým 5). Je to **jediný zdroj pravdy pro agenty**.
Při rozporu s původní analýzou vyhrává analýza – rozpor nahlas ohlas a oprav tento soubor.
Odkazuj se na ID: `UC-01`, `UC-03/A3`, `WF 05`, `US-02`.

## 1. Rozsah

- AniCo: platforma pro bezpečné propojování ověřených chovatelů (psi, koně) za účelem krytí.
- **V MVP zpracováno:** UC-01 Ověřit chovatele, UC-02 Přidat zvíře (+ zobrazit/upravit/odstranit, fotografie), UC-03 Doložit údaje o zvířeti (doklady, posouzení, nové verze). Od 19. 11. 2026 též US-04 Vytvořit nabídku ([ADR-0008](adr/0008-nabidky-vnorene-ve-zvireti.md)), od 20. 11. 2026 UC-07 Odeslat poptávku (bez vyřízení), od 21. 11. 2026 US-06 Detail nabídky a od 28. 11. 2026 US-05 Vyhledat nabídky ([návrh](design/uc-05-vyhledavani-nabidek.md)). Od 1. 12. 2026 sjednoceno s aktuální analýzou (BPMI DL Business Model – Tým 5). Aktuální stav: [STAV-PROJEKTU.md](STAV-PROJEKTU.md).
- **Od 11. 12. 2026 zpracováno UC-10 Zobrazit kontakt po schválení poptávky** (backend `GET /inquiries/:inquiryId/contact`, [návrh](design/uc-10-kontakt-po-schvaleni.md), [ADR-0010](adr/0010-kontakt-protistrany-pres-nats-request-reply.md)). Stavy poptávky `APPROVED`/`REJECTED` a `decided_at` v modelu přineslo US-08 Čtení poptávek ([API](../apps/animal-service/docs/US-08-API.md)).
- **Od 15. 12. 2026 zpracováno UC-09 Vyřízení poptávky** (`PATCH /offers/:offerId/inquiries/:inquiryId/decision`: vlastník zvířete schválí s povinným souhlasem, nebo zamítne čekající poptávku na aktivní nabídku; zápis `APPROVED`/`REJECTED` a `decided_at` jedním podmíněným zápisem) a **frontend UC-10** (Zobrazit kontakt u schválené přijaté i odeslané poptávky). Číslování UC-05 až UC-07 podle `apps/animal-service/docs/business-use-cases.md`. E-mailová upozornění, zprávy v aplikaci a telefon nejsou v rozsahu.
- Registraci a přihlášení zajišťuje **základní správa uživatelů** (externí vůči AniCo). AniCo si po registraci „převezme účet“ (identifikátor účtu = `breeder_id`): profil vzniká z ověřené identity (JWT) při prvním požadavku na `breeder-service`, tj. při prvním otevření úvodní stránky / Můj účet po registraci, s `is_verified=False`. Událost `user.registered` se záměrně nezpracovává (rozhodnutí 1. 12. 2026: krok „Převzetí účtu“ tím je splněn bez další infrastruktury). Jméno, příjmení a e-mail mohou do prvního podání chybět, pokud je poskytovatel přihlášení nedodá; povinné jsou při podání žádosti.

## 2. Aktéři a oprávnění

| Aktér          | Co smí                                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Vlastník AniCo | Jmenuje administrátory (přes správu uživatelů). V UC nemá scénář.                                                                    |
| Administrátor  | Posuzuje žádosti chovatelů a doklady zvířat, stahuje přílohy, vidí historii rozhodnutí a fotografie posuzovaného zvířete (ADR-0009). |
| Chovatel       | Spravuje svůj účet; po schválení vlastní zvířata, fotografie, doklady. K soukromým přílohám jiného chovatele **nemá přístup**.       |

- Admin práva zajišťuje správa uživatelů. **Schválení chovatelského účtu admin práva nepřiděluje.**
- Vlastníka a admina systém určuje **z přihlášení**, nikdy z payloadu požadavku (`breeder_id` u zvířete se přebírá z identity).
- Oprávnění se kontroluje při: otevření stránky/endpointu, práci se souborem (čtení, stažení, smazání), každé změně dat. Při každém čtení i zápisu.
- **Smazání účtu:** přihlášený uživatel o něj požádá v Můj účet a sedm dní ho může zrušit. Potom se nevratně smaže profil, žádost, zvířata, doklady, fotografie, nabídky i odeslané poptávky; platí i pro zvíře s nabídkou. Vlastník (`owner`) účet takto smazat nemůže. Viz [osobní údaje](OSOBNI-UDAJE.md).
- Po odhlášení nové přihlášení + nová kontrola práv.

## 3. Stavy účtu a dostupnost funkcí

| Stav účtu                        | Popisek UI         | Dostupné                                                                                        |
| -------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------- |
| Bez žádosti, `is_verified=False` | Zatím neověřený    | Můj účet, první doložení údajů                                                                  |
| `PENDING`, `is_verified=False`   | K posouzení        | Můj účet, stav žádosti; podané údaje nelze měnit                                                |
| `RETURNED`, `is_verified=False`  | Vráceno k doplnění | Můj účet, důvod vrácení a oprava téže žádosti (lze nahradit certifikát)                         |
| `REJECTED`, `is_verified=False`  | Zamítnuto          | Můj účet, výsledek a důvod; **další podání v MVP nedostupné**                                   |
| `APPROVED`, `is_verified=True`   | Účet ověřený       | Můj účet, Moje zvířata, doklady; vlastní nabídky, vyhledání a detail nabídek, odeslání poptávky |

Správa zvířat a dokladů vyžaduje `is_verified=True` – ověřuje se **znovu na serveru při každé operaci**, ne jen při zobrazení menu.

## 4. Datový model (zkráceně)

Vazby: Chovatel 1—0..1 Žádost o ověření; Chovatel 1—0..N Zvíře; Zvíře 1—0..N Doklad zvířete (verze); Zvíře 1—0..N Nabídka. Fotografie a Soubor jsou vnořené struktury.

**Chovatel:** `breeder_id` (= id účtu, neměnné), `first_name`, `last_name`, `email_address`, `breeding_station_name` / `breeding_station_number` (NULL do prvního podání, pak povinné), `is_verified`. Jméno, příjmení a e-mail lze samostatně upravit jen před prvním podáním (`NOT_SUBMITTED`); oprava vrácené žádosti zůstává dle ADR-0004.

**Žádost o ověření (`verification_request`):** `verification_request_id`, `breeder_id` (max. 1 žádost na chovatele), `status` PENDING/RETURNED/APPROVED/REJECTED, `submitted_at` (první podání, neměnné), `last_submitted_at` (poslední podání včetně opravy), `revision` (1, +1 při opravě), `return_reason` (povinný při RETURNED), `review_history[]` (výsledek, revize, admin, čas, důvod), `breeding_station_certificate` (Soubor, povinný), `reviewed_by`, `reviewed_at`, `rejection_reason` (NULL při podání a schválení, povinný při REJECTED).

**Zvíře (`animal`):** `animal_id`, `breeder_id` (neměnný vlastník), `animal_name` (povinné dle rozhodnutí vlastníka produktu 2026-11-06, odchylka od Products; oříznuté, 1–120 znaků), `species` (Pes/Kůň), `breed` (povinné, musí odpovídat druhu), `sex` MALE/FEMALE (povinné), volitelné: `birth_date` (≤ dnes), `coat_color`, `weight_kg` (> 0), `city`, `pedigree_number`, `microchip_number` (text, zachovat celý zápis – žádné ořezávání nul/mezer bez rozhodnutí), `description`, `photos[]`.
Přesná adresa se neeviduje.

**Doklad zvířete (`animal_document`):** `document_id` (id verze), `animal_id` (neměnné napříč řetězcem), `document_type` PEDIGREE/HEALTH_RESULTS/BREEDING_APPROVAL (neměnné napříč řetězcem), `version_number` (1, +1), `previous_document_id` (NULL u v1, jinak odkaz na nahrazenou REJECTED verzi), `file`, `assessment_status` PENDING/APPROVED/REJECTED, `submitted_at`, `reviewed_by`, `reviewed_at`, `rejection_reason`.

**Fotografie:** `photo_id`, `file`, `is_primary`. **Soubor:** `file_name`, `file_reference` (reference na uložený soubor; před použitím ověřit oprávnění).

**Číselník druhů a plemen:** JSON katalogy `packages/shared-schemas/catalogs/dog-breeds.json` a `horse-breeds.json` (každý nese kód a český název druhu a jeho plemena), česky, aplikace je za běhu **nemění**. Povolené druhy i plemena se odvozují a validují jen z nich; uložené kódy druhů jsou `dog`/`horse`.

## 5. Invarianty a pravidla (testovatelné)

### UC-01 – Ověření chovatele

> Vrácení k doplnění (`RETURNED`, povinný důvod, oprava téže žádosti, neomezený počet kol, historie rozhodnutí) je
> součástí aktuální analýzy; implementace viz [ADR-0004](adr/0004-vraceni-zadosti-k-doplneni.md). „Jedna žádost“
> a konečnost níže platí pro `APPROVED` a `REJECTED`.

1. Chovatel podá **nejvýše jednu** žádost za život. Druhé podání → zobrazí se existující žádost, nová se nevytvoří (A3). Platí i po REJECTED.
2. Podání = **jedna transakce**: úprava profilu chovatele + vytvoření žádosti + uložení přílohy. Při chybě nezůstane nic částečně uloženo.
3. Po podání se data chovatele ani příloha žádosti nemění. `reviewed_by/at/rejection_reason` = NULL, `status=PENDING`, `is_verified` zůstává False.
4. Povinné: jméno, příjmení, e-mail, název a reg. číslo stanice, certifikát (PDF/JPEG/PNG).
5. Rozhodnutí admina je **konečné a neměnné**. Smí se uložit jen ze stavu PENDING; kontrola stavu a zápis jsou **atomické** (dva admini nesmí uložit dvě rozhodnutí; druhý dostane uložený výsledek, A4).
6. Schválení: `status=APPROVED` + `is_verified=True` + `reviewed_by/at` + `rejection_reason=NULL` – **společně**.
7. Zamítnutí: důvod **povinný**; `is_verified` zůstává False; společně s výsledkem.
8. Po rozhodnutí e-mail chovateli (u zamítnutí s důvodem a informací, že je konečné). **Selhání e-mailu rozhodnutí nevrací** – výsledek je vždy vidět v Můj účet. E-maily se zatím skutečně neodesílají (ADR-0003, `loggingDecisionNotifier`); UI proto odeslání e-mailu netvrdí.
9. Fronta admina: výchozí `PENDING`; rozhodnuté žádosti z ní mizí. Filtr Čekající/Vrácené/Schválené/Zamítnuté. „Odesláno“ = `submitted_at`.
10. Můj účet zobrazuje uložená data profilu (jméno, příjmení, e-mail, stanice), stav, datum podání a datum rozhodnutí. Kdo rozhodl, chovatel **nevidí** (administrátoři zůstávají anonymní; rozhodnutí 1. 12. 2026). U `REJECTED` uvádí, že zamítnutí je konečné.

### UC-02 – Zvíře a fotografie

1. Povinné: `animal_name` (nelze vymazat ani při úpravě), `species`, `breed` (shodné s druhem dle číselníku), `sex`. Ostatní volitelné (prázdné → NULL). `weight_kg > 0` je-li vyplněno; `birth_date ≤ dnes`.
2. `microchip_number` je **jen informační**; jeho absence nebrání uložení profilu ani posouzení dokladu.
3. Fotografie volitelné, JPEG/PNG. Neprázdný seznam má **právě jednu** `is_primary=True`. Bez výběru je hlavní první. Po odebrání hlavní se hlavní stane první zbývající. Prázdný seznam je legální.
4. Vytvoření a úprava (profil + fotografie + soubory) = **jedna transakce**. Úprava zachovává `animal_id`, `breeder_id`, `photo_id` zachovaných fotek a **dřívější rozhodnutí o dokladech**.
5. Odebrané fotografie → smazat i nepotřebné soubory z úložiště.
6. **Odstranění zvířete:** nevratné, jedna transakce; smaže profil, fotografie, **všechny verze dokladů** a jejich soubory. Účet chovatele a jeho žádost zůstávají. Odstraněné zvíře/doklady zmizí i z fronty admina. **Zvíře s jakoukoli nabídkou (i staženou nebo skončenou) nelze odstranit** → 409 `Animal has offers`; podmínka je součástí atomického smazání.
7. Chovatel smí číst/měnit/mazat **jen svá** zvířata a přílohy.
8. **Archivace zvířete:** `active` je povinný příznak (výchozí `true`). Ověřený vlastník může zvíře archivovat (`false`) a obnovit (`true`). Moje zvířata ukazují výchozí aktivní seznam a samostatný pohled Archivovaná. Archivace není smazání: fotografie, doklady, nabídky a poptávky zůstávají. Profil a doklady jsou pro chovatele jen ke čtení; novou nabídku nelze vytvořit.
9. Archivace jedním zápisem stáhne aktivní nebo naplánovanou nabídku; její nevyřízené poptávky tím vyprší. Obnovení zvířete dřívější nabídku ani poptávky neobnovuje.

### UC-03 – Doklady

> **Rozhodnutí vlastníka (6. 11. 2026, [ADR-0005](adr/0005-doklady-zvirat-vnorene-ve-zvireti.md)):** odchylka R7
> (jedna řada verzí podle typu) je zrušena. Každá příloha zakládá samostatný doklad v1 i při opakování typu
> v jednom nebo dalším podání; existující doklady se nemění. Nová verze vzniká jen explicitní náhradou aktuální
> `REJECTED` verze. Tím je rozhodnuta otevřená otázka §6/1.

1. Podání obsahuje ≥ 1 přílohu; ke každé povinný typ. Doklady PDF/JPEG/PNG. Každá příloha = **samostatný doklad** s v1, `previous_document_id=NULL`, `PENDING`. Celé podání v jedné transakci.
2. Admin posuzuje **každý doklad zvlášť**; rozhodnutí se týká konkrétní verze. Schválení/zamítnutí jen ze `PENDING` a jen u **aktuální** verze; atomicky (A4 jako u UC-01). Zamítnutí vyžaduje důvod.
3. Výsledek posouzení verze se **už nemění**. `is_verified` účtu se doklady **nedotýká**.
4. Nová verze: jen na **aktuální verzi ve stavu REJECTED**. Zvíře a typ se přebírají. `version_number = předchozí + 1`, `previous_document_id` = nahrazovaná verze, status `PENDING`, `reviewed_*`/`rejection_reason` = NULL. Původní soubor a rozhodnutí zůstávají.
5. **Každá verze má nejvýše jednoho přímého nástupce** – druhá náhrada téže verze se odmítne (A3) a zobrazí se aktuální verze. Vynutit na úrovni DB (unique na `previous_document_id`), nejen v kódu.
6. Aktuální verze = poslední v řetězci. Do fronty admina patří jen aktuální `PENDING` verze, ne historické.
7. „Stav dokladů“ zvířete v UI je odvozený údaj: priorita PENDING > APPROVED > REJECTED; bez dokladů „Nedoložená“. **Není uložen.** Filtr v Moje zvířata (API i UI): Všechna / Ověřená / K posouzení / Zamítnutá / Nedoložená.
8. Historii verzí (soubor, čas, admin, rozhodnutí, důvod) smí vidět vlastník zvířete a admin; jinak odmítnout. Chovateli se posuzující admin nezobrazuje.
9. Admin při posuzování dokladů smí prohlížet fotografie daného zvířete (jen číst, [ADR-0009](adr/0009-posuzovatel-cte-fotografie-zvirete.md)). Fotografie zůstávají volitelné; jejich absence posouzení nebrání. V detailu dokladu vidí všechna data zvířete (pohlaví, datum narození, barva, hmotnost, obec, číslo průkazu původu, čip).
10. Čekající doklady archivovaného zvířete zůstávají ve frontě a lze je posoudit. Fronta a detail posouzení zobrazují jméno a příjmení chovatele z projekce ověřených chovatelů ([ADR-0007](adr/0007-projekce-overenych-chovatelu-pres-nats.md)).

### US-04 – Nabídky

> **Rozhodnutí uživatele (19. 11. 2026, [ADR-0008](adr/0008-nabidky-vnorene-ve-zvireti.md)):** US-04 je v rozsahu;
> nabídky jsou vnořené ve zvířeti (`animal-service`, modul `offers`). Podrobnosti: [návrh UC-04](design/uc-04-nabidky.md).

**Nabídka (`offer`):** `offer_id`, `animal_id`, `region` (číselník 14 krajů), `valid_from`, `valid_to` (NULL = bez omezení), `message` (volitelná, ≤ 1000 znaků), `created_at/by`, příznak `withdrawn`. Čas ani autor stažení se v API nezobrazují; `withdrawnAt` se dočasně uchovává jen kvůli kompatibilitě při rollbacku ([ADR-0008](adr/0008-nabidky-vnorene-ve-zvireti.md)). Vlastník = vlastník zvířete.

1. Nabídku smí vytvořit a stáhnout **jen ověřený chovatel (UC-01)** pro **své** zvíře; ověřuje se na serveru při každé operaci. Ověření dokladů zvířete **není** podmínkou.
2. Zvíře má **nejvýše jednu** naplánovanou (`SCHEDULED`) nebo aktivní (`ACTIVE`) nabídku. Druhá → 409 s odkazem na stávající. Kontrola a zápis jsou **atomické** (dvě souběžná vytvoření: jedno projde).
3. Stav nabídky je **odvozený z času**, není uložen: `WITHDRAWN` (`withdrawn=true`) → `EXPIRED` (`valid_to ≤ teď`) → `SCHEDULED` (`valid_from > teď`) → jinak `ACTIVE`. Hranice: `valid_from = teď` je `ACTIVE`, `valid_to = teď` je `EXPIRED`. Popisky: Naplánovaná, Aktivní, Platnost skončila, Stažená.
4. Čas: `valid_from` chybí = ihned; `valid_from` nesmí být starší než 60 s; `valid_to` musí být po `valid_from` i po teď (nabídka nesmí vzniknout už skončená); obě data nejpozději v roce 9999 UTC.
5. Nabídku **nelze upravit, znovu aktivovat ani smazat.** Stáhnout lze jen `SCHEDULED` a `ACTIVE`; stažená a skončená je konečná. Po stažení nebo skončení lze vytvořit novou. Potvrzení stažení uvádí, že nevyřízené poptávky vyprší.
6. Zvíře s jakoukoli nabídkou nelze smazat (UC-02/6); nabídky a poptávky tak zůstávají oběma účastníkům.
7. Cizí i neexistující zvíře/nabídka → 404, neověřený chovatel → 403.
8. Formulář **Vytvořit nabídku** (`/moje-nabidky/nova`, volitelně `?animalId=`) nabízí jen vlastní zvířata bez `SCHEDULED`/`ACTIVE` nabídky; bez zvířete odkáže do Moje zvířata, když mají všechna zvířata neukončenou nabídku, vysvětlí proč.
9. Poptávky: UC-07 (odeslání, `POST /offers/:offerId/inquiries`) existuje – poptávky jsou vnořené v nabídce (`animals.offers[].inquiries[]`), stav `PENDING`/`APPROVED`/`REJECTED`/`EXPIRED` (Čeká na vyřízení / Schválená / Zamítnutá / Vypršela) a `decidedAt` (čas vyřízení, jinak `null`). `APPROVED`/`REJECTED` a `decidedAt` zapisuje vyřízení poptávky (UC-09); rozhodnutí je konečné a nemění nabídku ani ostatní poptávky. `senderBreederId` nese **ID uživatele** odesílatele z přihlášení (`req.auth.userId`, stejný klíč jako `ownerUserId`), ne `breederId` z breeder-service; příjemce se neukládá, je to vlastník zvířete nabídky. Platný stav poptávky odvozuje `inquiryStatus` při čtení, bez zápisu: `PENDING` u nabídky `WITHDRAWN` nebo `EXPIRED` je `EXPIRED`, vyřízená poptávka si stav drží. Důvod vypršení (`expiredReason`) se neukládá; odvozuje ho čtení poptávek (US-08).
10. Odesílatel si svou poptávku přečte `GET /offers/:offerId/inquiries/:inquiryId` (jiní 404) i po ukončení nabídky; potvrzení `/nabidky/:offerId/poptavka/:inquiryId` přežije obnovení stránky. Pohled majitele nabídky patří do US-08.
11. Kontakt (UC-10): `GET /inquiries/:inquiryId/contact` vrátí účastníkovi `APPROVED` poptávky kontakt protistrany. Odesílatel dostane kontakt vlastníka zvířete (`OFFER_OWNER`), vlastník kontakt odesílatele (`REQUESTER`). Obsahuje jen jméno, příjmení, e-mail a název stanice; čte se vždy z aktuálního profilu v breeder-service a nikam se nekopíruje. Pořadí odpovědí: 401 → 403 → 400 → 404 (neexistující i cizí poptávka stejně) → 409 jen se stavem. Stav nabídky se nefiltruje. Jediné místo, kde se zpřístupňují osobní údaje jiného uživatele. Frontend: **Zobrazit kontakt** v detailu schválené poptávky vede na `/moje-poptavky/:inquiryId/kontakt`; kontakt se nikdy nezobrazí z cache předchozí návštěvy.

### US-06 – Detail nabídky

> **Rozhodnutí uživatele (21. 11. 2026):** detail čte `animal-service` (modul `offers`) jedním dotazem; podrobnosti:
> [návrh UC-06](design/uc-06-detail-nabidky.md).

1. Detail smí číst **jen ověřený chovatel (UC-01)**; ověřuje se na serveru při každém čtení i při čtení souboru fotky (neověřený → 403).
2. **Viditelnost:** vlastník vidí svou nabídku ve **všech** stavech (`SCHEDULED`, `ACTIVE`, `WITHDRAWN`, `EXPIRED`). Cizí chovatel vidí jen `ACTIVE` nabídku **ověřeného vlastníka**. Cizí ukončená (`WITHDRAWN`/`EXPIRED`) → 410 `OFFER_NOT_ACTIVE` bez dat, UI „Nabídka již není aktivní“ bez možnosti odeslání. Cizí `SCHEDULED`, neexistující nebo nabídka neověřeného vlastníka → 404 `Offer not found`. Vyhledávání `GET /offers` filtruje neověřené vlastníky v DB (`$lookup` na `verifiedBreeders`).
3. Údaje zvířete jsou **aktuální** (žádný snapshot), včetně čipu a čísla průkazu původu. Fotky v pořadí pole `photos` s příznakem `is_primary`; soubory jen přes nabídku se stejnou viditelností.
4. **Ověřeno:** `verified` = alespoň jedna aktuální verze dokladu ve stavu `APPROVED`; `documentTypes` = unikátní typy takových verzí v pořadí `PEDIGREE`, `HEALTH_RESULTS`, `BREEDING_APPROVAL`. Stav `PENDING`/`REJECTED` se nezveřejňuje.
5. **`canSendInquiry`** (počítá server) = nabídka je `ACTIVE` ∧ čtenář není vlastník ∧ čtenář nemá k nabídce `PENDING` poptávku (`EXPIRED` poptávka neblokuje). Jinak `inquiryUnavailableReason` (priorita): `OWN_OFFER` > `INQUIRY_PENDING`; je-li `canSendInquiry` pravda, je důvod `null`.
6. V odpovědi **nikdy**: identita vlastníka, audit nabídky (`created_*`), poptávky (cizí odesílatelé, zprávy), reference na soubory a názvy souborů, detaily verzí dokladů (důvody zamítnutí, posuzovatel), kontakty.

### Soubory (průřezově)

- Formát a úspěšné uložení kontroluje systém. Technické limity (velikost apod.) určuje implementace.
- Otevření/stažení po ověření oprávnění, pod uloženým `file_name`. Vestavěný náhled PDF se neřeší.
- Chyba ukládání/nahrávání → původní data beze změny, krátká chybová zpráva, lze opakovat.
- Soubor bez záznamu a záznam bez souboru jsou chyby konzistence – chraň se proti nim (pořadí operací, úklid při rollbacku).

### UI zprávy

Krátká zavíratelná zpráva nahoře; zavření nemění data. Výsledek a důvod zamítnutí zůstávají trvale v obsahu stránky.

## 6. Otevřené otázky (nerozhodnuto v analýze – neuhaď, ohlas)

1. **Rozhodnuto vlastníkem 6. 11. 2026:** další doklad téhož typu je povolen jako samostatná řada v1, i když existuje aktuální `PENDING`/`APPROVED` doklad; viz UC-03 výše.
2. Co se stane s **APPROVED dokladem**, když chovatel později změní `microchip_number` / `species` / `breed` zvířete? Analýza říká, že dřívější rozhodnutí zůstane (UC-02 CAF) – riziko, že „ověřený“ doklad už neodpovídá profilu.
3. Chovatel koní: analýza mluví o „jménu hospodářství a reg. čísle hospodářství“, datový model má jen `breeding_station_name/number`. Použít stejná pole?
4. Odkaz na kontrolu čipu koně: Processes uvádí integrovaný zemědělský registr, UC-03 Centrální přístupové místo pro evidenci koní. (Jen manuální kontrola admina, systém ji neautomatizuje.)
5. Zda smazání zvířete s dokladem ve stavu PENDING vyžaduje něco navíc (analýza: prostě se smaže a zmizí z fronty).
6. Chování při přístupu k cizímu zvířeti/souboru: 403 vs. 404 (zvolit a držet jednotně; doporučení: 404 pro cizí zdroje chovatele, 403 pro chybějící roli).
7. Limity souborů (velikost, počet fotek, počet dokladů v jednom podání) – „určí implementace“.
8. Kdo/jak zakládá administrátory a odkud se bere `reviewed_by` (id admina ze správy uživatelů) – závislost na externím systému.

## 7. Zdroje

`01-business-discipline.md`, `02-processes.md`, `03-business-actors.md`, `04-products.md`, `05-business-use-cases.md` (umístění v repozitáři: `docs/business/` (zatím v repozitáři chybí – doplnit)).
