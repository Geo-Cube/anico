# @anico/breeder-service

## 0.2.0

### Minor Changes

- e108238: Uživatel může v Můj účet požádat o smazání účtu a sedm dní žádost zrušit. Po lhůtě se účet
  nevratně uzavře a breeder-service i animal-service smažou jeho profil, žádost, zvířata, soubory,
  nabídky a poptávky. Provoz má inventuru a úklid osiřelých souborů a přehled největších dokumentů
  zvířat. V produkci je publisher událostí auth-service povinný.
- 1ecf567: Ověřený chovatel může archivovat a obnovit zvíře. Archivace stáhne jeho neukončenou nabídku a zachová historii. Administrace dokladů zobrazuje jméno chovatele z projekce událostí ověření; před nasazením publisheru verze 2 musí běžet consumer s podporou obou verzí.
- fe8e151: Backends report unexpected errors (5xx) and info+ Pino logs to GlitchTip when
  `SENTRY_DSN` is set; without it the Sentry SDK is not initialized. Events and
  forwarded logs carry no cookies, headers, request bodies, query strings, users or
  IP addresses; auth-service and animal-service send only the error type instead of
  the message. Pino redaction stays effective, and `/health` and `/ready` requests
  are no longer access-logged.
- cd4847c: Odstranění zrušeného příznaku chovatelské stanice a atomická úprava jména, příjmení a e-mailu přes PATCH /breeders/me pouze před prvním podáním žádosti.
- e4f4cd0: Přidává vrácení žádosti o ověření chovatele k doplnění (`RETURNED`, povinný důvod): chovatel žádost opraví a znovu odešle, certifikát může ponechat nebo nahradit. Každé rozhodnutí se ukládá do historie (`reviewHistory`), žádost nese `lastSubmittedAt` a `returnReason`, fronta admina bez filtru vrací jen čekající žádosti a souhrn počítá i vrácené. Podání samo převezme profil z identity. E-mail informuje o vrácení a u zamítnutí upozorní, že je konečné. Žádost nese revizi podání (`revision`, +1 při každé opravě) a rozhodnutí admina ji musí uvést: rozhodnutí o revizi, která mezitím byla vrácena a opravena, vrací 409 `Verification revision mismatch` s aktuálním stavem a nic nezmění, takže staré rozhodnutí nikdy neschválí neposouzenou opravu. Služba generuje OpenAPI ze Zod schémat, mimo produkci nabízí Swagger UI na `/docs` a CI ověřuje runtime kontejner. Před nasazením je nutné spustit migrace `20261105110409-verification-return-history` a `20261105160000-verification-submission-revision`.
- d8a5e8e: Chovatel už nevidí, kdo o jeho žádosti rozhodl: `VerificationRequestSchema`
  (`MyAccount` z `GET /breeders/me`, odpovědi podání, úpravy profilu a 409)
  neobsahuje `reviewedBy` ani `reviewHistory`. Obě pole má jen
  `AdminVerificationRequestSchema` pro role `admin` a `owner`.
- 5306ca8: Přidává samostatnou breeder-service a API ověření chovatele (UC-01): převzetí účtu podle ověřené identity z auth-service, podání žádosti s certifikátem, administrátorskou frontu a konečné rozhodnutí. Zachovává existující přihlašování, podporuje neúplný profil z identity před podáním žádosti, rediguje autentizační hlavičky a uklízí neúspěšné GridFS uploady.
- cd4847c: Schválení chovatele atomicky ukládá událost breeder.verified do MongoDB outboxu. NATS publisher čeká na JetStream ACK, používá lease s náhodným tokenem a exponenciální retry; migrace idempotentně doplňuje události dříve ověřených chovatelů.
- e108238: Příprava na produkci. Backendy přecházejí na Mongoose 9 a sharp 0.35 s opravami bezpečnostních chyb.
  V `APP_ENV=prod` je povinný soubor s připnutými veřejnými klíči (`AUTH_JWKS_FILE`) a přihlášení k brokeru;
  služba bez nich nenastartuje. Opožděná oprava žádosti chovatele už nepřepíše novější kolo. Zaseknutá projekce
  ověření se hlásí jako chyba v logu. Zvíře s historií nabídek nad 12 MiB nepřijme další nabídku ani poptávku
  (507 `Animal offer history is full`), ostatní úpravy fungují dál. Odhlášení v prohlížeči ukončí i vývojovou
  relaci, kterou povolilo, a přihlášení přes Apple zneplatní předchozí relaci.

  Frontend po nasazení nové verze nabídne na chybové stránce opětovné načtení, výběr plemene na telefonu se otevře
  šipkou z klávesnice a náhledy zvířat ve výběru nabídky se načítají postupně.

- 281d750: UC-10: účastník schválené poptávky si přečte kontakt protistrany přes
  `GET /inquiries/:inquiryId/contact` (animal-service). Odesílatel dostane kontakt vlastníka
  nabídky (`OFFER_OWNER`), vlastník kontakt odesílatele (`REQUESTER`). Odpověď obsahuje jen
  jméno, příjmení, e-mail a název stanice a vždy `Cache-Control: no-store`. Neexistující i cizí
  poptávka vrací stejnou 404, neschválená poptávka 409 jen se stavem. Kontakt se čte z aktuálního
  profilu v breeder-service dotazem přes NATS (`anico.dev.breeder.contact.get.v1`, ADR-0010),
  nic se nekopíruje ani necachuje. Schválenou poptávku zapíše až vyřízení poptávek (UC-09).

### Patch Changes

- cd4847c: Animal-service ověřuje oprávnění z místní projekce verifiedBreeders aktualizované durable konzumentem událostí breeder.verified z NATS JetStream. Odstraňuje synchronní HTTP vazbu i přeposílání identity. Lokální launcher spouští broker se scoped účty a dočasnými credentials; publisher přijímá i loopback adresu tohoto brokeru.
- 2e77df5: `provision` už nezachytává E11000: souběžné upserty na unikátní `breederId`
  MongoDB (od 4.2) opakuje sám, takže větev s dohledáním existujícího chovatele
  byla nedosažitelná. Chování se nemění; souběh dál hlídá integrační test.
- 4c8cba0: Doplňuje testy nabídek a poptávek a odděluje jejich aplikační operace. Opakování po chybě stránkování znovu načte chybnou stránku. Stažení poškozeného souboru se přeruší, souběžné doplnění dokladu zůstane viditelné a e-mail z OIDC nad 254 znaků se k novému účtu neuloží; čtecí schémata identity a `user.registered` délku dál neomezují.

  auth-service: limit požadavků lze nastavit přes `AUTH_RATE_LIMIT_PER_MINUTE` (výchozí 120, v produkci jen snížit).

- 0800189: Reuse each developer account across isolated personal service databases. Add workspace remote commands and validate the existing authentication database separately from the selected service database.

  Give breeder-service a distinct local port and an authenticated container build.
  Accept personal breeder databases using their existing scoped personal login
  database, and remove orphan GridFS chunks
  when a certificate upload fails before its metadata can be stored.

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
