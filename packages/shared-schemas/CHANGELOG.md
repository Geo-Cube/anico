# @anico/shared-schemas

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
- c680638: Přidává doklady zvířat (UC-03) do `animal-service`: podání více dokladů najednou (každý samostatný doklad `PENDING`, verze 1, uloženo jedním zápisem), kontrolu formátu podle obsahu a limitu 10 MiB (nic se neuloží), novou verzi zamítnutého dokladu (každá verze jen jednou), novou verzi při podání stejného typu (ADR-0005), historii verzí, bezpečné stažení pro ověřeného vlastníka nebo admina, frontu aktuálních `PENDING` dokladů a atomické posouzení adminem. Ověření chovatele se zjišťuje z breeder-service (`BREEDER_SERVICE_URL`, fail closed). Smazání zvířete odstraní i všechny verze dokladů a soubory v GridFS. Sdílená schémata přidávají kontrakty dokladů; API popisuje `apps/animal-service/openapi.json`. Vyžaduje migraci `20261105160825-animal-documents`.
- b466a50: Nabídky zvířat (US-04): chovatel s ověřeným účtem vytvoří nabídku vlastního zvířete pro
  zvolený kraj s volitelným začátkem a koncem platnosti a zprávou, vypíše své nabídky
  a aktivní nebo naplánovanou nabídku stáhne. Zvíře může mít nejvýše jednu aktivní nebo
  naplánovanou nabídku. Sdílené schéma nově obsahuje katalog krajů (`regions.json`,
  `RegionIdSchema`, `regions()`) a kontrakty nabídek (`CreateOfferSchema`, `OfferSchema`,
  `MyOfferListSchema`). Nabídky jsou pole `offers[]` v dokumentu zvířete; migrace
  `animal-offers` přidává index `animals_offer_id`.
- 4a7aa62: Zmenšeniny fotografií zvířat: animal-service při nahrání vytvoří přes `sharp`
  JPEG `thumbnail` (do 800 px) a `preview` (do 1920 px) v bucketu
  `animalPhotoVariants` (otočené podle EXIF, bez metadat včetně GPS) a vrací je přes
  `GET /animals/:id/photos/:photoId/file?size=`. Obrázek, který nejde dekódovat,
  je 415. Odebrání fotografie i smazání zvířete maže i zmenšeniny; starší
  fotografie bez zmenšenin vracejí originál. Karty a náhledy ve frontendu načítají
  `thumbnail`, hlavní fotografie detailu `preview`, originál jen na vyžádání.
  Obrazovky zvířat mají vzhled podle návrhu z v0 (sdílený `PageHeader`, boční
  filtr s čipy, karty s věkem a obcí) a celý frontend vyká.
- db44299: Dokončuje profily zvířat (UC-02) v `animal-service`: údaje podle Products (povinné druh, plemeno a pohlaví `male`/`female`; volitelné jméno, datum narození, barva, hmotnost, obec, číslo průkazu původu, číslo čipu a popis, nevyplněné ukládané jako `null`), fotografie JPEG/PNG ověřené podle obsahu s právě jednou hlavní, vytvoření a úpravu profilu i fotografií jedním požadavkem a jedním zápisem (JSON nebo multipart), odebrání fotografií včetně souborů a odstranění zvířete včetně fotografií a všech verzí dokladů. Správa zvířat vyžaduje ověřeného chovatele z breeder-service (403/503) a cizí zvíře vrací 404. Fronta dokladů nově ukazuje číslo čipu zvířete. Sdílená schémata přidávají `AnimalProfileSchema`, `AnimalPhotoSchema`, `AnimalPhotoIdSchema` a `MAX_PHOTOS_PER_ANIMAL`; `AnimalSexSchema` už nepřijímá `unknown`. Migrace `20261105220513-animal-profiles` se při výskytu `unknown` zastaví. API popisuje `apps/animal-service/openapi.json`.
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

- cd4847c: Odstranění zrušeného příznaku chovatelské stanice a atomická úprava jména, příjmení a e-mailu přes PATCH /breeders/me pouze před prvním podáním žádosti.
- e4f4cd0: Přidává vrácení žádosti o ověření chovatele k doplnění (`RETURNED`, povinný důvod): chovatel žádost opraví a znovu odešle, certifikát může ponechat nebo nahradit. Každé rozhodnutí se ukládá do historie (`reviewHistory`), žádost nese `lastSubmittedAt` a `returnReason`, fronta admina bez filtru vrací jen čekající žádosti a souhrn počítá i vrácené. Podání samo převezme profil z identity. E-mail informuje o vrácení a u zamítnutí upozorní, že je konečné. Žádost nese revizi podání (`revision`, +1 při každé opravě) a rozhodnutí admina ji musí uvést: rozhodnutí o revizi, která mezitím byla vrácena a opravena, vrací 409 `Verification revision mismatch` s aktuálním stavem a nic nezmění, takže staré rozhodnutí nikdy neschválí neposouzenou opravu. Služba generuje OpenAPI ze Zod schémat, mimo produkci nabízí Swagger UI na `/docs` a CI ověřuje runtime kontejner. Před nasazením je nutné spustit migrace `20261105110409-verification-return-history` a `20261105160000-verification-submission-revision`.
- d8a5e8e: Chovatel už nevidí, kdo o jeho žádosti rozhodl: `VerificationRequestSchema`
  (`MyAccount` z `GET /breeders/me`, odpovědi podání, úpravy profilu a 409)
  neobsahuje `reviewedBy` ani `reviewHistory`. Obě pole má jen
  `AdminVerificationRequestSchema` pro role `admin` a `owner`.
- 5306ca8: Přidává samostatnou breeder-service a API ověření chovatele (UC-01): převzetí účtu podle ověřené identity z auth-service, podání žádosti s certifikátem, administrátorskou frontu a konečné rozhodnutí. Zachovává existující přihlašování, podporuje neúplný profil z identity před podáním žádosti, rediguje autentizační hlavičky a uklízí neúspěšné GridFS uploady.
- 641f4d1: Add shared dog and horse breed JSON catalogs with stable IDs
  for frontend/backend validation, options and filtering.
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

- 48bf564: feat(offers): add active offers listing and filtering endpoint (us-05)
- 14ad327: US-06: ověřený chovatel si přes `GET /offers/:offerId` zobrazí detail nabídky (vlastník v každém stavu, cizí
  chovatel jen aktivní nabídku, jinak 404) s aktuálními údaji zvířete, schválenými typy dokladů a příznakem
  `canSendInquiry` s důvodem. Fotky nabídky se otevírají přes `GET /offers/:offerId/photos/:photoId/file` se
  stejnou viditelností. Data se čtou jedním dotazem a odpověď je whitelist bez identity vlastníka, poptávek
  a souborových referencí. Sdílené kontrakty nově obsahují `OfferDetailSchema`.
- b44e89a: Odstraňuje kontrakty ukázkové breeding-service (`CreateBreedingPlanSchema`, `BreedingPlanSchema`, `HealthResponseSchema` a jejich typy), protože služba byla odstraněna. Health odpovědi backendů dál popisuje `ServiceHealthResponseSchema`.

  Vývojové proxy frontendu už nesměrují `/api` bez názvu služby na vybraný backend a nepovažují `/api/health` ani `/api/ready` za veřejné cesty sdíleného dev API.

- cd4847c: Jméno zvířete je povinné při vytvoření i úpravě, v API odpovědích a administrační frontě. Formulář vyžaduje vyplnění jména; migrace zastaví převod záznamů bez jména.
- c69f880: feat(offers): add inquiry decision endpoint (US-09)
- 5966be0: UC-07: ověřený chovatel odešle PENDING poptávku k aktivní cizí nabídce přes
  `POST /offers/:offerId/inquiries`. Poptávky jsou atomicky vnořené do záznamu nabídky,
  duplicita stejného odesílatele je vynucena jedním podmíněným zápisem a kontakty se nezpřístupní.
  Sdílené kontrakty nově obsahují zprávu, stav a potvrzení poptávky.
- 281d750: UC-10: účastník schválené poptávky si přečte kontakt protistrany přes
  `GET /inquiries/:inquiryId/contact` (animal-service). Odesílatel dostane kontakt vlastníka
  nabídky (`OFFER_OWNER`), vlastník kontakt odesílatele (`REQUESTER`). Odpověď obsahuje jen
  jméno, příjmení, e-mail a název stanice a vždy `Cache-Control: no-store`. Neexistující i cizí
  poptávka vrací stejnou 404, neschválená poptávka 409 jen se stavem. Kontakt se čte z aktuálního
  profilu v breeder-service dotazem přes NATS (`anico.dev.breeder.contact.get.v1`, ADR-0010),
  nic se nekopíruje ani necachuje. Schválenou poptávku zapíše až vyřízení poptávek (UC-09).
- 026f8d9: US-08 přidává chráněné seznamy a detail přijatých i odeslaných poptávek.
  API odvozuje vypršení z nabídky, vrací aktuální údaje zvířete a nabídky
  a při čtení nezpřístupňuje kontakty ani identitu protistrany. Seznamy jsou
  stránkované kurzorem; `pendingCount` přijatých poptávek zahrnuje celý seznam.

### Patch Changes

- cd4847c: Každá příloha podání dokladů zakládá samostatnou řadu v1 i při opakování typu. Nová verze vzniká pouze explicitní náhradou aktuálního zamítnutého dokladu; historie a konflikty rozlišují řady podle odkazů verzí.
- 47b4a6d: Add named domain module and React feature generators, shared starter contracts,
  combined frontend/backend remote development, local API proxies and cross-platform
  setup and diagnostics. Keep technical health endpoints separate from business modules.

  Separate shared-dev frontend, personal backend and hybrid fullstack modes with
  server-side Cloudflare Access sessions; prepare a verified MongoDB binary before CI tests.

- 659b847: Po přihlášení přes Microsoft se místo e-mailu zobrazí jméno. Když token neobsahuje `given_name` ani
  `family_name`, zobrazí se celé jméno z `name` (`displayName` v `/session?include=displayName`; bez parametru se odpověď nemění); nedělí se
  a do žádosti o ověření se nepředvyplňuje. Účtu bez jména a příjmení se oba údaje doplní při dalším
  přihlášení, jakmile je poskytovatel pošle; už uložené se nepřepisují.
- 4c8cba0: Doplňuje testy nabídek a poptávek a odděluje jejich aplikační operace. Opakování po chybě stránkování znovu načte chybnou stránku. Stažení poškozeného souboru se přeruší, souběžné doplnění dokladu zůstane viditelné a e-mail z OIDC nad 254 znaků se k novému účtu neuloží; čtecí schémata identity a `user.registered` délku dál neomezují.

  auth-service: limit požadavků lze nastavit přes `AUTH_RATE_LIMIT_PER_MINUTE` (výchozí 120, v produkci jen snížit).

- f6907bb: Add a generic service health contract for generated backend workspaces.
- feb638d: Stránkování odeslaných poptávek (`GET /inquiries/sent`) drží rozdělení na čekající
  a ostatní z první stránky: uloží se na 1 hodinu (kolekce `sentInquiryOrders`, nová
  migrace s TTL indexem) a další stránky řadí podle něj. Poptávka, jejíž nabídka během
  procházení vyprší nebo je stažena, nebo která je mezitím rozhodnuta, se už neobjeví
  na dvou stránkách. Vypršený kurzor vrací `409`. `InquiryListQuerySchema` je nahrazené
  schématy `ReceivedInquiryListQuerySchema` a `SentInquiryListQuerySchema` s vlastními
  formáty kurzoru; dřívější kurzory vrací `400`.
