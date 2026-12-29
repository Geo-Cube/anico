# @anico/frontend

## 0.2.0

### Minor Changes

- e108238: Uživatel může v Můj účet požádat o smazání účtu a sedm dní žádost zrušit. Po lhůtě se účet
  nevratně uzavře a breeder-service i animal-service smažou jeho profil, žádost, zvířata, soubory,
  nabídky a poptávky. Provoz má inventuru a úklid osiřelých souborů a přehled největších dokumentů
  zvířat. V produkci je publisher událostí auth-service povinný.
- b41f69d: Administrátor si při posouzení dokladu otevře náhled fotografií zvířete
  (`…/fotografie`) a vrátí se k témuž posouzení se zachovaným rozepsaným důvodem
  zamítnutí. animal-service nově vrací seznam fotografií `GET /animals/:animalId/photos`
  (`AnimalPhotoListSchema`) a posuzovatel (`admin` | `owner`) smí číst fotografie
  i jejich soubory zvířete, které má doklady; profil a zápisy zůstávají jen vlastníkovi (ADR-0008).
  Fotografie jsou volitelné, jejich absence posouzení nebrání.
- 1ecf567: Ověřený chovatel může archivovat a obnovit zvíře. Archivace stáhne jeho neukončenou nabídku a zachová historii. Administrace dokladů zobrazuje jméno chovatele z projekce událostí ověření; před nasazením publisheru verze 2 musí běžet consumer s podporou obou verzí.
- 42e2950: Obrazovky dokladů zvířat UC-03 volají animal-service: profil zvířete s přehledem
  dokladů, stavy, výsledky a důvody zamítnutí (WF 01, 08), nahrání více dokladů
  s povinným typem u každého souboru jedním požadavkem (WF 02, 03), historie verzí,
  otevření a stažení souboru a „Doplnit doklad“ jen u aktuální zamítnuté verze
  (WF 09). Formulář neodešle podání bez souboru nebo typu; nepodporovaný formát
  a soubor nad 10 MiB zůstanou v seznamu označené. Administrátor má frontu
  čekajících dokladů (WF 04), detail s historií, schválení potvrzené v dialogu
  a zamítnutí s povinným důvodem (WF 05, 06) a návrat do fronty se zavíratelnou
  zprávou (WF 07); konflikt 409 zobrazí uložený výsledek. Stažení souborů sdílí
  hook `useFileDownload`, dialogy schválení a zamítnutí mají texty podle kontextu.
  Odpověď historie dokladu (`AnimalDocumentHistory`) nově nese `animal`
  (`DocumentAnimalSchema`, stejné údaje jako položka fronty), aby admin viděl
  zvíře i u už posouzeného dokladu.
- 4a7aa62: Zmenšeniny fotografií zvířat: animal-service při nahrání vytvoří přes `sharp`
  JPEG `thumbnail` (do 800 px) a `preview` (do 1920 px) v bucketu
  `animalPhotoVariants` (otočené podle EXIF, bez metadat včetně GPS) a vrací je přes
  `GET /animals/:id/photos/:photoId/file?size=`. Obrázek, který nejde dekódovat,
  je 415. Odebrání fotografie i smazání zvířete maže i zmenšeniny; starší
  fotografie bez zmenšenin vracejí originál. Karty a náhledy ve frontendu načítají
  `thumbnail`, hlavní fotografie detailu `preview`, originál jen na vyžádání.
  Obrazovky zvířat mají vzhled podle návrhu z v0 (sdílený `PageHeader`, boční
  filtr s čipy, karty s věkem a obcí) a celý frontend vyká.
- 04fed7f: Napojení správy zvířat UC-02 na animal-service: stránkovaný seznam, detail,
  vytvoření a úprava profilu s fotografiemi jedním požadavkem, hlavní fotografie
  a potvrzené smazání. HTTP klient podporuje multipart při zachování CSRF,
  validace odpovědí a rozlišení chyb přihlášení, oprávnění a dostupnosti.
  Úprava odesílá pouze změněné údaje, aby nepřepisovala nezměněná pole souběžných
  úprav. Potvrzení smazání používá přístupný dialog s ovládáním klávesnicí
  a návratem focusu na spouštěč.
- 4a7aa62: Obrazovky zvířat UC-02 (WF 01–08): karty Mých zvířat s hlavní fotografií
  a stavem dokladů, filtr podle druhu, plemene vybraného druhu a pohlaví (v adrese),
  přidání ve dvou krocích (údaje, fotografie s výběrem hlavní) a stejné kroky při
  úpravě, uložení jedním požadavkem, tlačítko Zrušit bez ukládání, české chyby
  u polí (povinné jméno a plemeno, datum narození ≤ dnes, hmotnost > 0, JPEG/PNG
  už při výběru) a zavíratelné zprávy o výsledku uložení a smazání. Neověřenému
  chovateli se místo správy zvířat zobrazí výzva k ověření účtu.
  Odpověď zvířete v animal-service nese odvozený `documentsState` (UC-03/7);
  `AnimalDocumentsStateSchema` se přesunulo do schématu zvířete.
  `Alert` umí zavírací tlačítko (`onDismiss`), nový sdílený `Field`.
  Pravidlo „datum narození ≤ dnes“ posuzuje český kalendářní den (`todayInCzechia`)
  místo UTC ve formuláři i v API.
- 5f77ec8: Add AniCo identity contracts, JWT verification middleware and an auth service with
  OIDC provider adapters, server-side sessions, role management and repeatable personal DB fixtures.

  Prepare isolated dev auth runtime secrets, three-image deployment, protected API gateway and Google sign-in UI.

- d8a5e8e: Administrace ověření chovatelů UC-01 (WF 04, 05, 07, 08, 09) volá breeder-service
  místo simulace: přehled s počty čekajících žádostí a dokladů, fronta s filtrem
  stavu, detail s otevřením a stažením certifikátu, schválení a zamítnutí
  s povinným důvodem a revizí podání; schválení se potvrzuje v dialogu. Konflikt 409 zobrazí uložený výsledek.
  Zastaralá revize se hlásí zvlášť. HTTP klient předává tělo chyby a umí stahovat
  soubory (`apiBlob`).
  Chovatel vidí na přehledu a v Mém účtu stav ověření: neověřený účet v červeném
  rámečku, ověřený s tlačítkem Pokračovat ke zvířatům.
- 16c989a: Formulář žádosti o ověření chovatele UC-01 (WF 02, 03) na `/overeni-chovatele`:
  předvyplněné údaje, klientská validace polí a osvědčení (PDF/JPEG/PNG do 5 MiB),
  chyby serveru 400/409/413/415 u konkrétního pole a potvrzení odeslání. Odkaz vede
  z karty stavu na přehledu i ze Správy zvířat u neověřeného účtu.
  Vrácení k doplnění (ADR-0004) v UI: administrátor vrací čekající žádost s povinným
  důvodem, má filtr a počet Vrácené a v detailu historii posouzení s označením verze
  opraveného podání. Chovatel vidí důvod a žádost doplní; bez nového souboru zůstává
  uložené osvědčení.
- 6b32a60: Testovací účty na devu: admin nebo owner založí účet bez Google/Microsoft identity
  (roli admin jen owner) a přepne do něj prohlížeč; vlastní relace zůstává a návrat ji
  obnoví. Zapíná `AUTH_TEST_ACCOUNTS_ENABLED=true`; služba s ním nenastartuje mimo
  `APP_ENV=dev` a origin `dev.anico.online`/lokální a IaC ho pro produkci odmítne. Po vypnutí
  testovací relace přestanou platit. Frontend má stránku `/testovaci-ucty` a lištu
  testovacího účtu s návratem. Session nese volitelné `canUseTestAccounts` a `testAccountActor`.
- 993bf4c: Share session, provider, connection, safe return path and login error contracts.
  Auth-service returns to a safe in-app `returnTo` after login and redirects failed
  callbacks to `/prihlaseni` or `/ucet` with a fixed error code; the local
  development bridge preserves both.

  Rebuild the frontend on Tailwind CSS, React Router and TanStack Query: dedicated
  login page, protected routes distinguishing 401/403/outage, account page,
  cache cleared on logout and the simulated breeder administration on its own URLs.

- fe8e151: Report frontend errors to GlitchTip on the team dev (`dev.anico.online`) only:
  React render errors, unhandled errors and API outages go through the same-origin
  tunnel `/api/monitoring/envelope` without user data, cookies, headers, query
  strings or API response bodies. Expected API answers (401, 403, other 4xx) and
  aborted requests are not reported. Route render errors show a Czech fallback.
- da576d8: Formuláře používají jednotné ovládací prvky místo nativních prohlížečových:
  výběry (kraj, typ dokladu, zvíře) se stejným vzhledem ve všech prohlížečích,
  vyhledávání v seznamu plemen bez ohledu na diakritiku, přepínací tlačítka pro druh,
  pohlaví a začátek platnosti nabídky a vlastní zaškrtávací pole. Datum narození
  a platnost nabídky se zadávají po částech (den, měsíc, rok, čas) s kalendářem;
  neúplné datum formulář odmítne. Na telefonech se dlouhé seznamy, kalendář
  a filtry nabídek otevírají jako spodní panel.
- 0bdce44: Detail přijaté poptávky (US-09) umožní vlastníkovi aktivní nabídky čekající
  poptávku schválit s povinným souhlasem se zpřístupněním kontaktu nebo zamítnout.
  Obě akce volají `PATCH /offers/:offerId/inquiries/:inquiryId/decision` a odpověď
  ověřují sdíleným `DecideInquiryResponseSchema`. Konflikt 409 i ukončená nabídka
  (410) detail znovu načtou, takže neplatné akce zmizí. Odkaz na kontakt protistrany
  zůstává skrytý, dokud nebude frontend UC-10.
- de10223: US-06: stránka `/nabidky/:offerId` čte detail nabídky z `GET /api/animal/offers/:offerId` (`OfferDetailSchema`)
  místo ukázkových dat; fotky jen ve zmenšeninách přes nabídku, hlášky podle důvodu nedostupnosti poptávky a
  společná hláška pro nedostupnou nabídku (404). Frontend sjednocuje opakovaný kód: chyby API, formátování,
  stavy načítání a chyb, galerii, dialogy rozhodnutí, soubory, tabulky front a testovací pomocníky.
- 3ddcbce: Vyhledávání nabídek (UC-05) čte `GET /api/animal/offers` (`OfferListSchema`) místo ukázkových dat: filtry
  Druh, Plemeno, Kraj a Pohlaví ze sdílených katalogů platí po „Vyhledat“ a drží se v URL, další stránka přes
  `nextCursor`, prázdný výsledek a chyba s opakováním. Karta otevře detail nabídky (US-06) se stejnými filtry
  a „Zpět na nabídky“ v detailu, formuláři i potvrzení poptávky vrátí výsledky se zachovanými filtry.
- cd4847c: Jméno zvířete je povinné při vytvoření i úpravě, v API odpovědích a administrační frontě. Formulář vyžaduje vyplnění jména; migrace zastaví převod záznamů bez jména.
- c9eaa5c: Odeslání poptávky (UC-07) ve frontendu: detail nabídky nabízí „Odeslat poptávku“ podle
  `canSendInquiry`, formulář `/nabidky/:offerId/poptavka` bere údaje z detailu nabídky a místo
  formuláře ukáže vlastní, neaktivní nebo už poptanou nabídku; potvrzení `…/odeslano` vychází
  z odpovědi serveru. Animal-service u neaktivní nabídky vrací 409 dřív, než ověřuje vlastníka,
  a nevyřízenou poptávku stažené nebo vypršelé nabídky čte jako „Vypršela“ (`EXPIRED`, bez zápisu).
- 3ef509d: Kontakt protistrany schválené poptávky (UC-10): stránka
  `/moje-poptavky/:inquiryId/kontakt` načte `GET /inquiries/:inquiryId/contact`
  a ukáže jméno, e-mail a stanici protistrany s kopírováním e-mailu a odkazem
  `mailto:`. Detail schválené přijaté i odeslané poptávky na ni odkazuje tlačítkem
  „Zobrazit kontakt“. Odpověď 409 zobrazí jen aktuální stav poptávky
  (`InquiryRecordStatusSchema`), 400 a 404 nedostupnou poptávku. Kontakt a akce
  se při každém otevření ukážou až po načtení aktuálních údajů, nikdy z cache.
- 3b3105b: US-04: zveřejnění nabídky krytí z detailu zvířete (`/zvirata/:animalId/nabidka`, `POST /api/animal/offers`) s krajem,
  nepovinným začátkem a koncem platnosti a zprávou; stránka `/moje-nabidky` (`GET /offers/mine`) se stavem nabídek a
  stažením po potvrzení (`POST /offers/:offerId/withdraw`). Detail zvířete s naplánovanou či aktivní nabídkou odkáže na
  ni místo nové; odkaz „Moje nabídky“ v navigaci a na přehledu.
- 7d0c985: Moje poptávky (US-08) ve frontendu: `/moje-poptavky` se záložkami Přijaté a Odeslané
  čte `GET /inquiries/received|sent` s kurzorovým stránkováním (**Načíst další**); počet
  čekajících přijatých bere z `pendingCount`, důvod vypršení z `expiredReason`. Vypršelé
  uložené pořadí odeslaných (409) načte seznam znovu od první stránky. Detail
  `/moje-poptavky/prijate|odeslane/:inquiryId` čte příslušný endpoint; cizí či neexistující
  poptávka je „není dostupná“. Potvrzení UC-07 rozhodnuté poptávky (409) přesměruje na
  detail odeslané poptávky.

### Patch Changes

- e38cf4a: Formulář zvířete odmítne neplatné nebo neúplné datum narození (např. 31. 2. 2024)
  hláškou u pole místo tichého uložení zvířete bez data. Při úpravě tak neplatné
  zadání nesmaže uložené datum. Pole data už React nepřepisuje, takže Firefox
  rozepsané datum nezahodí.
- cd4847c: Odstranění zrušeného příznaku chovatelské stanice a atomická úprava jména, příjmení a e-mailu přes PATCH /breeders/me pouze před prvním podáním žádosti.
- 5acd80e: Přehled už netvrdí, že se obrazovky teprve připravují.
- 47b4a6d: Add named domain module and React feature generators, shared starter contracts,
  combined frontend/backend remote development, local API proxies and cross-platform
  setup and diagnostics. Keep technical health endpoints separate from business modules.

  Separate shared-dev frontend, personal backend and hybrid fullstack modes with
  server-side Cloudflare Access sessions; prepare a verified MongoDB binary before CI tests.

- 454b0f3: Redesign the login page: split brand panel and a minimal, centered sign-in with
  only Google and Microsoft. Logout and session-expiry confirmations appear as a
  dismissible notice above the page instead of inside the login form.
- 659b847: Po přihlášení přes Microsoft se místo e-mailu zobrazí jméno. Když token neobsahuje `given_name` ani
  `family_name`, zobrazí se celé jméno z `name` (`displayName` v `/session?include=displayName`; bez parametru se odpověď nemění); nedělí se
  a do žádosti o ověření se nepředvyplňuje. Účtu bez jména a příjmení se oba údaje doplní při dalším
  přihlášení, jakmile je poskytovatel pošle; už uložené se nepřepisují.
- 4c8cba0: Doplňuje testy nabídek a poptávek a odděluje jejich aplikační operace. Opakování po chybě stránkování znovu načte chybnou stránku. Stažení poškozeného souboru se přeruší, souběžné doplnění dokladu zůstane viditelné a e-mail z OIDC nad 254 znaků se k novému účtu neuloží; čtecí schémata identity a `user.registered` délku dál neomezují.

  auth-service: limit požadavků lze nastavit přes `AUTH_RATE_LIMIT_PER_MINUTE` (výchozí 120, v produkci jen snížit).

- e108238: Příprava na produkci. Backendy přecházejí na Mongoose 9 a sharp 0.35 s opravami bezpečnostních chyb.
  V `APP_ENV=prod` je povinný soubor s připnutými veřejnými klíči (`AUTH_JWKS_FILE`) a přihlášení k brokeru;
  služba bez nich nenastartuje. Opožděná oprava žádosti chovatele už nepřepíše novější kolo. Zaseknutá projekce
  ověření se hlásí jako chyba v logu. Zvíře s historií nabídek nad 12 MiB nepřijme další nabídku ani poptávku
  (507 `Animal offer history is full`), ostatní úpravy fungují dál. Odhlášení v prohlížeči ukončí i vývojovou
  relaci, kterou povolilo, a přihlášení přes Apple zneplatní předchozí relaci.

  Frontend po nasazení nové verze nabídne na chybové stránce opětovné načtení, výběr plemene na telefonu se otevře
  šipkou z klávesnice a náhledy zvířat ve výběru nabídky se načítají postupně.

- b44e89a: Odstraňuje kontrakty ukázkové breeding-service (`CreateBreedingPlanSchema`, `BreedingPlanSchema`, `HealthResponseSchema` a jejich typy), protože služba byla odstraněna. Health odpovědi backendů dál popisuje `ServiceHealthResponseSchema`.

  Vývojové proxy frontendu už nesměrují `/api` bez názvu služby na vybraný backend a nepovažují `/api/health` ani `/api/ready` za veřejné cesty sdíleného dev API.

- 44701bf: Make the whole application usable on phones and tablets: the main navigation
  collapses into a menu below 1280 px, tables become card lists below 1280 px,
  animal and offer filters fold away on small screens, form, dialog and decision
  buttons stack full-width on phones, dialogs scroll when taller than the screen,
  form fields keep 16 px text on touch screens (no iOS zoom), focused fields stay
  clear of the sticky header, and long names, e-mails and photos no longer widen
  the page.
- cbd8f64: Add reproducible production container images. Expose backend readiness separately
  from liveness and verify container startup, persistence and shutdown on amd64/arm64.
- Updated dependencies [e108238]
- Updated dependencies [b41f69d]
- Updated dependencies [1ecf567]
- Updated dependencies [42e2950]
- Updated dependencies [c680638]
- Updated dependencies [cd4847c]
- Updated dependencies [b466a50]
- Updated dependencies [4a7aa62]
- Updated dependencies [db44299]
- Updated dependencies [4a7aa62]
- Updated dependencies [5f77ec8]
- Updated dependencies [cd4847c]
- Updated dependencies [e4f4cd0]
- Updated dependencies [d8a5e8e]
- Updated dependencies [5306ca8]
- Updated dependencies [641f4d1]
- Updated dependencies [6b32a60]
- Updated dependencies [47b4a6d]
- Updated dependencies [993bf4c]
- Updated dependencies [48bf564]
- Updated dependencies [659b847]
- Updated dependencies [14ad327]
- Updated dependencies [4c8cba0]
- Updated dependencies [b44e89a]
- Updated dependencies [cd4847c]
- Updated dependencies [f6907bb]
- Updated dependencies [c69f880]
- Updated dependencies [5966be0]
- Updated dependencies [281d750]
- Updated dependencies [026f8d9]
- Updated dependencies [feb638d]
  - @anico/shared-schemas@0.2.0
