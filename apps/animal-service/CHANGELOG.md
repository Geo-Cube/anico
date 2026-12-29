# @anico/animal-service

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
- cd4847c: Animal-service ověřuje oprávnění z místní projekce verifiedBreeders aktualizované durable konzumentem událostí breeder.verified z NATS JetStream. Odstraňuje synchronní HTTP vazbu i přeposílání identity. Lokální launcher spouští broker se scoped účty a dočasnými credentials; publisher přijímá i loopback adresu tohoto brokeru.
- 6e9fac4: Přidává Swagger UI na `/docs` a OpenAPI JSON na `/openapi.json` mimo produkci pro auth-service a animal-service. Auth-service získává verzionovaný OpenAPI 3.1 kontrakt přihlášení, relací, správy účtů, lokálního vývoje a privátního ověřování gateway. Animal-service zpřístupňuje existující kontrakt zvířat, fotografií a dokladů. UI používá lokální assets a relativní adresy pro gateway prefixy; produkční konfigurace dokumentaci vypíná a ochrana obchodních endpointů se nemění.
- fe8e151: Backends report unexpected errors (5xx) and info+ Pino logs to GlitchTip when
  `SENTRY_DSN` is set; without it the Sentry SDK is not initialized. Events and
  forwarded logs carry no cookies, headers, request bodies, query strings, users or
  IP addresses; auth-service and animal-service send only the error type instead of
  the message. Pino redaction stays effective, and `/health` and `/ready` requests
  are no longer access-logged.
- 48bf564: feat(offers): add active offers listing and filtering endpoint (us-05)
- 14ad327: US-06: ověřený chovatel si přes `GET /offers/:offerId` zobrazí detail nabídky (vlastník v každém stavu, cizí
  chovatel jen aktivní nabídku, jinak 404) s aktuálními údaji zvířete, schválenými typy dokladů a příznakem
  `canSendInquiry` s důvodem. Fotky nabídky se otevírají přes `GET /offers/:offerId/photos/:photoId/file` se
  stejnou viditelností. Data se čtou jedním dotazem a odpověď je whitelist bez identity vlastníka, poptávek
  a souborových referencí. Sdílené kontrakty nově obsahují `OfferDetailSchema`.
- e108238: Příprava na produkci. Backendy přecházejí na Mongoose 9 a sharp 0.35 s opravami bezpečnostních chyb.
  V `APP_ENV=prod` je povinný soubor s připnutými veřejnými klíči (`AUTH_JWKS_FILE`) a přihlášení k brokeru;
  služba bez nich nenastartuje. Opožděná oprava žádosti chovatele už nepřepíše novější kolo. Zaseknutá projekce
  ověření se hlásí jako chyba v logu. Zvíře s historií nabídek nad 12 MiB nepřijme další nabídku ani poptávku
  (507 `Animal offer history is full`), ostatní úpravy fungují dál. Odhlášení v prohlížeči ukončí i vývojovou
  relaci, kterou povolilo, a přihlášení přes Apple zneplatní předchozí relaci.

  Frontend po nasazení nové verze nabídne na chybové stránce opětovné načtení, výběr plemene na telefonu se otevře
  šipkou z klávesnice a náhledy zvířat ve výběru nabídky se načítají postupně.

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
- 7c0f67a: Fotky nabídky (`GET /offers/:offerId/photos/:photoId/file`) se vracejí jen jako JPEG zmenšeniny bez
  metadat, bez `size` `preview`; originál s EXIF (např. polohou GPS) a plným rozlišením cizí chovatel
  nedostane. Fotografie nahrané před zavedením zmenšenin dostanou se `size` zmenšeninu vytvořenou
  z originálu místo originálu, i na route vlastníka.
- 4c8cba0: Doplňuje testy nabídek a poptávek a odděluje jejich aplikační operace. Opakování po chybě stránkování znovu načte chybnou stránku. Stažení poškozeného souboru se přeruší, souběžné doplnění dokladu zůstane viditelné a e-mail z OIDC nad 254 znaků se k novému účtu neuloží; čtecí schémata identity a `user.registered` délku dál neomezují.

  auth-service: limit požadavků lze nastavit přes `AUTH_RATE_LIMIT_PER_MINUTE` (výchozí 120, v produkci jen snížit).

- c9eaa5c: Odeslání poptávky (UC-07) ve frontendu: detail nabídky nabízí „Odeslat poptávku“ podle
  `canSendInquiry`, formulář `/nabidky/:offerId/poptavka` bere údaje z detailu nabídky a místo
  formuláře ukáže vlastní, neaktivní nebo už poptanou nabídku; potvrzení `…/odeslano` vychází
  z odpovědi serveru. Animal-service u neaktivní nabídky vrací 409 dřív, než ověřuje vlastníka,
  a nevyřízenou poptávku stažené nebo vypršelé nabídky čte jako „Vypršela“ (`EXPIRED`, bez zápisu).
- feb638d: Stránkování odeslaných poptávek (`GET /inquiries/sent`) drží rozdělení na čekající
  a ostatní z první stránky: uloží se na 1 hodinu (kolekce `sentInquiryOrders`, nová
  migrace s TTL indexem) a další stránky řadí podle něj. Poptávka, jejíž nabídka během
  procházení vyprší nebo je stažena, nebo která je mezitím rozhodnuta, se už neobjeví
  na dvou stránkách. Vypršený kurzor vrací `409`. `InquiryListQuerySchema` je nahrazené
  schématy `ReceivedInquiryListQuerySchema` a `SentInquiryListQuerySchema` s vlastními
  formáty kurzoru; dřívější kurzory vrací `400`.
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
- Updated dependencies [1929080]
- Updated dependencies [48bf564]
- Updated dependencies [659b847]
- Updated dependencies [14ad327]
- Updated dependencies [4c8cba0]
- Updated dependencies [e108238]
- Updated dependencies [b44e89a]
- Updated dependencies [cd4847c]
- Updated dependencies [f6907bb]
- Updated dependencies [c69f880]
- Updated dependencies [5966be0]
- Updated dependencies [281d750]
- Updated dependencies [026f8d9]
- Updated dependencies [feb638d]
  - @anico/shared-schemas@0.2.0
  - @anico/auth@0.2.0
