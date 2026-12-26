# Co máme a co zbývá

**Stav k 29. 11. 2026.** Poslední úspěšné nasazení na dev je `2af9bd5` (merge PR #64), job `deploy-dev` 29. 11.
prošel. Zdraví aplikací po tomto nasazení tu ověřené není; naposledy potvrzené `healthy` je release `eab2989`
(PR #61). Všechny PR do #64 jsou v `dev`. Kód UC-01–UC-03, backend nabídek (US-04, US-05, US-06, UC-07),
frontend detailu a vyhledávání nabídek jsou nasazené; frontendy US-04 (PR #65) a US-08 (PR #75) jsou v `dev`. **Kolo testování
v prohlížeči proti devu nemá zapsaný žádný výsledek**. Připravený kód nebo uložené credentials
nejsou totéž jako ověřené nasazení.

## 1. Funguje a je ověřené

| Oblast                  | Co máme                                                                                                                                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vývojový základ         | npm workspaces + Turborepo, React/Vite, Express/TypeScript, MongoDB/Mongoose, sdílené Zod kontrakty, generátory služeb/modulů/FE funkcí                                                                                |
| Kontroly změn           | Prettier, Husky, Vitest/Supertest, dočasná testovací MongoDB a NATS, coverage, Gitleaks, chráněné `dev`/`main` a code-owner review; akce v CI připnuté na SHA, Dependabot (PR #50)                                     |
| Automatizace testů      | CI před publikací image spouští kontrakty a Playwright. Aktuální větev navíc ověřuje US-04–UC-07 samostatným kontraktem nabídek, rozšířeným E2E a orientační zátěží vyhledávání.                                       |
| Opravy v aktuální větvi | E-mail z OIDC nad 254 znaků se k novému účtu neuloží (starší účty, tokeny i čekající události zůstávají platné), zkrácený soubor nepůjde dokončit a doplnění dokladu po souběhu zobrazí hlášku i po obnovení historie. |
| QA nabídek              | [US-04](qa/uc-04-test-plan.md), [US-05](qa/uc-05-test-plan.md), [US-06](qa/uc-06-test-plan.md), [UC-07](qa/uc-07-test-plan.md).                                                                                        |
| Týmový dev              | Automatické CI → GHCR → Coolify; frontend, auth, breeder a animal ze stejného commitu                                                                                                                                  |
| Přístup týmu            | Cloudflare GitHub Access pro dev a administraci, databázový tunel a osobní DB oprávnění podle služby; osobní DB konfigurace týmu fungují (potvrzeno 9. 11.)                                                            |
| Google a Microsoft      | Skutečné přihlášení a odhlášení obou poskytovatelů na `dev.anico.online` potvrzené v prohlížeči                                                                                                                        |
| Ochrana API             | Gateway ověřuje relaci, backendy ověřují podepsaný JWT přes `@anico/auth`; anonymní a podvržené požadavky odmítnuté (401), aplikační a DB porty nejsou veřejné                                                         |
| Lokální přihlášení      | Google/Microsoft login, osobní DB, podepsaná identita do lokálního i sdíleného API a logout jsou ověřené. Gateway 3 i migrace jsou nasazené; po logoutu chráněná API vracejí 401                                       |
| Role                    | Nový účet dostává `breeder`. První Google vlastník je jmenovaný a audit ověřený; API pro jmenování admina existuje a je testované. Vlastník nechal Google/Microsoft účty oddělené                                      |
| Události (NATS)         | Privátní JetStream, outbox a publisher registrací (PR #25/#26); stream `ANICO_BREEDER_VERIFICATIONS` a consumer `animal-verified-breeders` nasazené 6. 11. (PR #37), pending 0                                         |
| Konfigurace serveru     | Pulumi + Ansible, firewall, Docker log rotation, oddělené sítě a secrets; ověřený release zaregistrovaný pro obnovu                                                                                                    |
| Monitoring devu         | [GlitchTip](../infrastructure/MONITORING.md) na VPS (kontejnery `anico-glitchtip*` healthy) a `anico-watchdog.timer` pro Healthchecks.io běží (29. 11.); DSN jako secret soubor                                        |

## 2. Nasazené na devu, ale neověřené průchodem v prohlížeči

Testy (unit, integrační, frontend na MSW) jsou zelené; chybí skutečný průchod proti devu.
Scénáře a protokol: [testování na devu](qa/dev-testovani.md) – pokrývá UC-01–UC-03, US-05 (vyhledání nabídek) a US-06 (detail nabídky napříč rolemi).

| Oblast                         | Co je hotové                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UC-01 Ověření chovatele        | `breeder-service` (`/api/breeder`, DB `anico_breeder`): převzetí profilu, `PATCH /breeders/me` před prvním podáním, žádost s certifikátem, rozhodnutí admina včetně `RETURNED` ([ADR-0004](adr/0004-vraceni-zadosti-k-doplneni.md)), historie, OpenAPI                                                                                                                                                      |
| UC-01 frontend                 | Administrace `/administrace/chovatele` (WF 04–09, PR #38) včetně **Vrátit k doplnění**, filtru Vrácené a historie verzí. Formulář žádosti `/overeni-chovatele` (WF 02–03) a **Doplnit žádost** s nepovinným novým certifikátem (PR #44). Stav ověření (WF 10, 11)                                                                                                                                           |
| UC-02 Profily zvířat           | `animal-service` (`/api/animal`): profil a fotografie jedním zápisem ([ADR-0006](adr/0006-profil-a-fotografie-zvirete-jednim-zapisem.md)), jen pro ověřeného vlastníka (jinak 403, cizí 404). Frontend WF 01–08 (PR #39), odmítnutí neplatného data narození (PR #46)                                                                                                                                       |
| UC-03 Doklady zvířat           | Podání, verze nad zamítnutou, stažení, historie, fronta a posouzení adminem ([ADR-0005](adr/0005-doklady-zvirat-vnorene-ve-zvireti.md)). Frontend chovatele i administrace WF 01–09 (PR #40); náhled fotografií zvířete při posouzení dokladu (PR #55)                                                                                                                                                      |
| Projekce ověřených chovatelů   | Schválení → outbox `breeder.verified` → NATS → `verifiedBreeders` v animal-service ([ADR-0007](adr/0007-projekce-overenych-chovatelu-pres-nats.md)). Přihlášení obou služeb k NATS ověřené; **první skutečné schválení až do animal API zatím není doložené**                                                                                                                                               |
| US-04 Nabídky (backend)        | Modul `offers` v `animal-service` (PR #54): `POST /offers`, `GET /offers/mine`, `POST /offers/:offerId/withdraw`; nabídky vnořené ve zvířeti, stav odvozený z času, jedna `SCHEDULED`/`ACTIVE` nabídka na zvíře ([ADR-0008](adr/0008-nabidky-vnorene-ve-zvireti.md), [návrh](design/uc-04-nabidky.md))                                                                                                      |
| US-05 Vyhledávání (backend)    | `GET /offers` (PR #59): aktivní nabídky ověřeným chovatelům, filtry `species`, `breedId` (jen s odpovídajícím `species`), `regionId`, `sex`, řazení od nejnovější nabídky, stránkování `limit` + `before`/`nextCursor`, kontrakt `OfferListSchema` ([návrh](design/uc-05-vyhledavani-nabidek.md), [testovací plán](qa/uc-05-test-plan.md)); dokumentace, scénáře DEV-UC05-1 až 6 a rozšířené testy v PR #64 |
| US-06 Detail nabídky           | `GET /offers/:offerId` a soubor fotografie nabídky (PR #57, [návrh](design/uc-06-detail-nabidky.md)); frontend `/nabidky/:offerId` napojený na API a úklid duplicit frontendu (PR #58, [plán](design/frontend-dry-a-uc-06.md)); tlačítko **Odeslat poptávku** podle `canSendInquiry` (PR #62)                                                                                                               |
| UC-07 Odeslání poptávky        | Backend `POST /offers/:offerId/inquiries`, vnořené `animals.offers[].inquiries[]`, stav `PENDING` (PR #56, [příručka pro frontend](../apps/animal-service/docs/UC-07-FRONTEND.md)); frontend formulář a potvrzení (PR #62), E2E v `nabidky.spec.ts`                                                                                                                                                         |
| US-08 Čtení poptávek (backend) | Stránkované seznamy a detail poptávek (PR #70, stabilní pořadí odeslaných PR #74); MongoDB řadí/limituje, přijatý `pendingCount` pokrývá celý seznam, ověření odesílatele jen pro stránku; expirace a její důvod odvozené z nabídky, přístup ověřen při čtení, bez identity/kontaktů protistrany ([API](../apps/animal-service/docs/US-08-API.md))                                                          |
| US-08 frontend                 | PR #71 a #75: `/moje-poptavky` se záložkami Přijaté (počet čekajících z `pendingCount`) a Odeslané, **Načíst další** podle `nextCursor`, po 409 vypršelého kurzoru odeslaných znovu první stránka; detail `/moje-poptavky/prijate/:inquiryId` a `/moje-poptavky/odeslane/:inquiryId`; potvrzení UC-07 rozhodnuté poptávky (409) přesměruje na detail odeslané. V `dev` přes PR #75                          |
| US-05 frontend                 | `/nabidky` volá `GET /api/animal/offers` (PR #61 prototyp, PR #63 napojení): filtry v URL, **Vyhledat**/**Vymazat filtry**, **Načíst další**, prázdný a chybový stav; **Zpět na nabídky** z detailu, formuláře i potvrzení poptávky zachová filtry. Nasazeno s `2af9bd5`                                                                                                                                    |
| US-04 frontend                 | `/moje-nabidky/nova` (výběr vlastního zvířete bez neukončené nabídky, `?animalId=` z detailu zvířete předvybere; kraj, začátek **Ihned** nebo zadaný, nepovinný konec a zpráva), `/moje-nabidky` (seznam ze `GET /offers/mine` se stavem, **Stáhnout nabídku** s potvrzením), odkaz v navigaci a na přehledu; 409 odkáže na stávající nabídku. V `dev` přes PR #65                                          |
| Testovací účty                 | Admin/owner založí účet bez Google/Microsoft a přepne se do něj (`/testovaci-ucty`, PR #43); jen na devu, pojistka v kódu i IaC. `npm run qa:fixtures` generuje soubory k nahrání                                                                                                                                                                                                                           |
| API dokumentace                | OpenAPI + Swagger UI mimo produkci pro breeder, auth a animal (PR #42)                                                                                                                                                                                                                                                                                                                                      |
| Auth za proxy                  | Allowlist důvěryhodných proxy pro IP limit (PR #51) je v releasu auth i v konfiguraci devu ([hranice důvěry](AUTENTIZACE.md#ip-limit-a-důvěra-proxy)); gateway nepředává session cookie backendům (PR #49)                                                                                                                                                                                                  |

Lokální zátěžové testy (`npm run test:load`, ruční workflow `Load tests`) existují; prahy jsou orientační,
nikoli SLA ([zátěžové testy](../load/README.md)).

## 3. Začleněno do `dev`, nasazení a průchod neověřené

- **Smazání účtu a osobních údajů** – připraveno ve větvi, nenasazeno: žádost v Můj účet se sedmidenní lhůtou, událost
  `user.deleted` smaže data v breeder-service a animal-service ([osobní údaje](OSOBNI-UDAJE.md)). Zálohy a potvrzení lhůty zbývají.
- **Sjednocení s aktuální byznys analýzou** – [PR #68](https://github.com/Geo-Cube/anico/pull/68), začleněno do `dev`:
  - zvíře s jakoukoli nabídkou nelze smazat (409 `Animal has offers`, [ADR-0008](adr/0008-nabidky-vnorene-ve-zvireti.md) Změny);
  - stažení nabídky používá příznak `withdrawn`; přechodová verze dočasně zachovává a zapisuje `withdrawnAt`
    pro návrat na předchozí image, bez změny veřejného API;
  - formulář nabídky s výběrem zvířete (`/moje-nabidky/nova`), dialog stažení zmiňuje vypršení poptávek;
  - cizí ukončená nabídka → 410 „Nabídka již není aktivní“; nabídky neověřených vlastníků skryté ve vyhledávání i detailu;
  - odesílatel si přečte svou poptávku `GET /offers/:offerId/inquiries/:inquiryId`, potvrzení `/nabidky/:offerId/poptavka/:inquiryId`;
  - filtr stavu dokladů v Moje zvířata (`GET /animals?documentsState=`), popisky Ověřená / K posouzení / Zamítnutá / Nedoložená;
  - druhy a jejich názvy jen z JSON katalogů plemen (`speciesName`);
  - admin u dokladu vidí všechna data zvířete; číslo čipu je jen informační;
  - Můj účet: uložené jméno a e-mail, stanice, datum podání a rozhodnutí, konečnost zamítnutí; popisky stavů dle analýzy;
    administrace „Odesláno“ = první podání; UI netvrdí odeslání e-mailu.
  - archivace a obnovení zvířete v Moje zvířata; archivace zároveň stáhne neukončenou nabídku a její nevyřízené poptávky vyprší;
  - jméno chovatele ve frontě a detailu dokladů přes událost `breeder.verified` v2. Compose spouští breeder-service
    až po připravenosti animal-service včetně odběratele ([ADR-0007](adr/0007-projekce-overenych-chovatelu-pres-nats.md)).
  - před mergem je potřeba uložit [společný bod obnovy MongoDB a JetStreamu](DEV-NASAZENI.md#obnova-předchozího-celého-releasu-po-migracích-pr-68);
    po migracích se samotné staré image nespustí. Návrat obnovuje i data, ne jen kontejnery.
- **UC-10 Kontakt po schválení poptávky (backend)** – [PR #72](https://github.com/Geo-Cube/anico/pull/72), začleněno do `dev`:
  `GET /api/animal/inquiries/:inquiryId/contact` vrací účastníkovi schválené poptávky aktuální kontakt protistrany
  (jméno, příjmení, e-mail, název stanice) s `Cache-Control: no-store`
  ([návrh](design/uc-10-kontakt-po-schvaleni.md), [ADR-0010](adr/0010-kontakt-protistrany-pres-nats-request-reply.md)).
  Kontakt se čte z breeder-service přes NATS request-reply a nic se necachuje. Schválenou poptávku
  zapisuje UC-09 (níže).
  Před nasazením aplikací je nutné nasadit nová oprávnění brokeru (`npm run deploy:dev-events -w @anico/infrastructure`);
  když image předběhne broker, responder po nasazení oprávnění obnoví odběr sám (do 30 s), bez restartu.
- **UC-09 Vyřízení poptávky** – [PR #76](https://github.com/Geo-Cube/anico/pull/76), začleněno do `dev`:
  `PATCH /api/animal/offers/:offerId/inquiries/:inquiryId/decision` uloží `APPROVED` (povinný `consent: true`)
  nebo `REJECTED` a `decidedAt` jedním podmíněným zápisem (vlastník zvířete, aktivní nabídka, stav `PENDING`).
  Detail přijaté poptávky nabízí u čekající poptávky na aktivní nabídku schválení se souhlasem a zamítnutí.
  Při 409 (už vyřízeno) nebo 410 (nabídka skončila) se detail načte znovu a akce zmizí.
- **UC-10 Kontakt po schválení poptávky (frontend)** – [PR #78](https://github.com/Geo-Cube/anico/pull/78), začleněno
  do `dev`: stránka `/moje-poptavky/:inquiryId/kontakt` ukáže účastníkovi schválené poptávky
  kontakt protistrany (WF 01 odesílatel, WF 02 majitel nabídky). Detail schválené poptávky v obou směrech
  nabízí „Zobrazit kontakt“; u 409 stránka ukáže jen aktuální stav poptávky, 400/404 jako nedostupnou poptávku
  ([návrh](design/uc-10-kontakt-po-schvaleni.md#frontend)).
- Nasazení těchto změn na dev ani jejich průchod v prohlížeči tu ověřené nejsou.
- Starší nezačleněné větve (`feat/add-animal`, `feature/animal-profile-ui`, `pr-do-dev` – dřívější verze UC-05)
  mají po jednom commitu z 2.–25. 11.; podle názvů je nejspíš nahradily začleněné PR. Smazání jen po potvrzení autorů.

## 4. Zbývá – implementace

1. **US-05 výkon vyhledávání** – `GET /offers` nemá specializovaný index; podle rozhodnutí z 29. 11. se pro MVP neřeší
   ([návrh §4](design/uc-05-vyhledavani-nabidek.md#4-datový-přístup)).
2. **US-04 rozšíření** – úprava, reaktivace a smazání nabídky nejsou ani v backendu; Moje nabídky nestránkují
   (`nextCursor` je vždy `null`).
3. **UC-03 rozšíření** ([návrh §5](design/uc-03-doklady.md#5-co-chybí-možná-budoucí-rozšíření)). Filtr podle stavu
   dokladů je hotový (§3). Úklid osiřelých souborů v GridFS se podle rozhodnutí 9. 11. 2026
   zatím nedělá: soubory zůstávají, nic se automaticky nemaže a historie dokladů zůstává celá.
4. **Další doménové služby** musí samy zapojit `@anico/auth`, kontrolu rolí/vlastnictví, image, routu a DB účet
   ([integrace identity](INTEGRACE-IDENTITY.md)). Hotovo pro auth, breeder a animal.
5. **Zpracování registrací `user.registered`** – rozhodnuto 1. 12. 2026: breeder-service ho nezpracovává. Převzetí účtu
   (UC-01) zajišťuje založení profilu z identity při prvním požadavku po registraci. Události zůstávají v brokeru
   pro případného budoucího příjemce ([provoz a předání](REGISTRACNI-UDALOSTI.md)).
6. **Známé problémy z 9. 11.** – opravené v této větvi viz §1. Záchyt E11000 při registraci se ponechává:
   filtr `upsert` má `$or`, takže automatické zopakování MongoDB při shodě unikátního klíče není garantované.

## 5. Probíhá – ověření

1. **Kolo testování UC-01–UC-03, US-04–US-06 a poptávek UC-07–UC-10 na devu** podle [protokolu](qa/dev-testovani.md).
   Výsledky v protokolu čekají na ruční ověření.
2. **První skutečné schválení chovatele** a jeho propsání do animal API (projekce přes NATS) – součást kola.

## 6. Zatím neřešíme (rozhodnutí 9. 11. 2026)

- **Skutečné odesílání e-mailů po rozhodnutí** ([ADR-0003](adr/0003-e-mail-po-ulozeni-rozhodnuti.md)).
  `breeder-service` používá `loggingDecisionNotifier`, který jen loguje; v UI je zpráva simulovaná.
- **[Dokončení profilu po přihlášení](ONBOARDING-PROFILU.md)** (`onboardingCompletedAt`, `ProfileGate`) – závisí
  na rozhodnutí o IČO a dalších údajích níže.

Čeká na rozhodnutí vlastníka produktu:

- **IČO a adresa chovatele** a přesný seznam onboardingových údajů (O17 v [návrhu UC-01](design/uc-01-overeni-chovatele.md)).
- Otevřené otázky v [doménovém kontextu §6](anico-domain.md#6-otevřené-otázky-nerozhodnuto-v-analýze--neuhaď-ohlas):
  APPROVED doklad po změně čipu/druhu/plemene (2), pole pro chovatele koní (3), limity souborů (7 –
  implementace zvolila vlastní hodnoty, potvrdit). Body 6 (403/404) a 8 (zakládání adminů, `reviewedBy`)
  jsou vyřešené implementací; dokument je zatím neoznačuje.
- Právní potvrzení zvolené [retence osobních údajů](OSOBNI-UDAJE.md) (O6): údaje po dobu účtu, po žádosti o smazání pryč
  do 30 dnů. Implementované, nenasazené.
- Chybí původní analytické podklady v repozitáři (`docs/business/`, O15).

Odloženo dle domluvy:

- **Apple** přihlášení.
- **Produkce:** aplikace, databáze a NATS běží na VPS od 26. 12. 2026, dočasně do 9. 1. 2027 a bez záloh.
  Přihlášení přes Google a Microsoft se ověří až po veřejném otevření. Pořadí kroků správce:
  [zavedení produkce](PRODUKCE.md).
- **Zálohy a test úplné obnovy** DB, souborů a Coolify, včetně šifrované kopie IaC state a secrets mimo Mac/VPS.
  Před prvními skutečnými produkčními daty.

Bez výslovného propojení Google a Microsoft vytvoří dva oddělené AniCo účty; existující účty
se automaticky neslučují. GitHub Access je vstup do týmového prostředí, Google/Microsoft
jsou přihlášení uživatele aplikace.

## Nejbližší pořadí

Ověřit, že aktuální `dev` je nasazený a zdravý → průchod v prohlížeči na devu: první schválení chovatele, UC-02/UC-03,
US-04–US-06 a poptávky UC-07–UC-10 (odeslání, Moje poptávky, schválení a zamítnutí, kontakt) → opravy nalezených chyb.
E-maily, onboarding, Apple ani produkci nyní neřešíme.

[Auth kontrakt a příkazy](AUTENTIZACE.md) · [vývojářský návod](MANUAL-PRO-VYVOJARE.md) ·
[lokální přihlášení](LOKALNI-PRIHLASENI.md) · [nasazování](NASAZOVANI.md) ·
[provozní checklist](../infrastructure/NEXT-STEPS.md)
