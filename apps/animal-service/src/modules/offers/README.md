# offers

Nabídky zvířat podle US-04: vlastník s ověřeným účtem vytvoří nabídku svého zvířete v kraji
s volitelnou dobou platnosti a zprávou, vypíše své nabídky a nabídku stáhne. Zvíře má nejvýše
jednu blokující (`SCHEDULED`/`ACTIVE`) nabídku; stav se odvozuje z časů a příznaku `withdrawn`, neukládá se.
Stažení je nevratné, nabídku nelze upravit ani smazat.

- `domain`: `OfferRecord` (`withdrawn: boolean`), `InquiryRecord` (`decidedAt`), odvození stavu (`offerStatus`), pravidla
  platnosti (`planValidity`), viditelnost (`offerVisibility` → `VISIBLE`/`NOT_ACTIVE`/`HIDDEN`), odvozený
  stav poptávky (`inquiryStatus`: `PENDING` stažené či vypršelé nabídky je `EXPIRED`), možnost poptávky
  (`hasPendingInquiry`, `inquiryAvailability`), protistrana poptávky (`inquiryCounterparty`), `OfferError`
  a porty `OfferRepository` (včetně `findSentInquiry`, `findInquiry`), `BreederVerification`
  a `BreederContacts`, bez frameworků.
- `application`: jeden soubor na operaci. `offerUseCases` jednou sestaví závislosti, případy použití
  ověřují chovatele přes port a neznají Express ani Mongoose.
- `infrastructure`: Mongoose adaptér nad `offers[]`; společný model `animals` pro zvířata, doklady
  a nabídky je v `src/database/animal-model.ts`. Vytvoření, stažení i odeslání poptávky jsou
  samostatné podmíněné atomické zápisy.
- `http`: `POST /offers` (201), `GET /offers/mine`, `POST /offers/:offerId/withdraw`;
  `http/domain-errors.ts` převádí význam doménové chyby na HTTP stav při zachování `current` a `issues`.
  UC-07 přidává `POST /offers/:offerId/inquiries` (201 `SentInquiry`) a
  `GET /offers/:offerId/inquiries/:inquiryId` (odeslaná poptávka jen pro odesílatele, jinak 404
  `Inquiry not found`; funguje i po ukončení nabídky); kontrakt je popsán v
  [frontend integrační příručce](../../../docs/UC-07-FRONTEND.md). US-08 přidává
  `GET /inquiries/received`, `GET /inquiries/sent` a jejich detailové endpointy podle
  účastníka; čtení stav poptávek nemění, odvozuje expiraci a nevydává kontakty ani identitu
  protistrany. Seznamy používají kurzorové `limit`/`before`, řazení a omezení stránky
  probíhá v MongoDB; přijaté `pendingCount` se počítá pro celou historii. První stránka
  odeslaných s další stránkou uloží dočasné pořadí do `sentInquiryOrders` (TTL 1 h)
  ([API kontrakt](../../../docs/US-08-API.md)).
  UC-09 přidává `PATCH /offers/:offerId/inquiries/:inquiryId/decision` (`APPROVED` s povinným
  `consent: true`, nebo `REJECTED`): `decideInquiry` ověří chovatele a repozitář zapíše stav
  a `decidedAt` jedním `findOneAndUpdate` s filtrem na vlastníka zvířete, aktivní nabídku a `PENDING`.
  Neúspěch rozliší na 404 (cizí i neexistující), 410 (nabídka není aktivní) a 409 (už vyřízeno).
  UC-06 přidává `GET /offers/:offerId` (detail) a `GET /offers/:offerId/photos/:photoId/file`.
  US-05 přidává `GET /offers` (vyhledávání aktivních nabídek): jedna agregace nad `animals`
  (`$lookup` do `verifiedBreeders` a `$match` jen ověřených vlastníků před `$unwind`/`$limit`,
  řazení `createdAt` + `_id` sestupně), položka nese souhrn zvířete
  a `verification` jako detail, `nextCursor` = ID poslední nabídky plné stránky
  ([návrh](../../../../../docs/design/uc-05-vyhledavani-nabidek.md)).
  UC-10 přidává `GET /inquiries/:inquiryId/contact`: kontakt protistrany jen účastníkovi `APPROVED`
  poptávky (odesílatel → `OFFER_OWNER`, vlastník zvířete → `REQUESTER`). Autorizace je jen v use case
  `getInquiryContact`. Cizí i neexistující poptávka vrací stejnou 404 `INQUIRY_NOT_FOUND`, neschválená
  409 jen se stavem. Kontakt čte `infrastructure/nats-breeder-contacts.ts` při každém požadavku
  z breeder-service (NATS request-reply, nic se necachuje). Stav nabídky se nefiltruje a všechny
  odpovědi mají `Cache-Control: no-store`
  ([návrh](../../../../../docs/design/uc-10-kontakt-po-schvaleni.md),
  [ADR-0010](../../../../../docs/adr/0010-kontakt-protistrany-pres-nats-request-reply.md)).

Detail nabídky (UC-06) čte každý ověřený chovatel (`offerVisibility`): vlastník svou nabídku v každém
stavu (ověření vlastníka se nevolá); u cizí nabídky se nejdřív ověří vlastník přes `BreederVerification`
(výpadek 503). Neověřený vlastník nebo cizí `SCHEDULED` → 404 jako u neexistující nabídky, cizí
`EXPIRED`/`WITHDRAWN` → 410 `OFFER_NOT_ACTIVE` bez dat, cizí `ACTIVE` → 200. Údaje zvířete jsou aktuální,
jeden Mongo dotaz s inkluzní projekcí; `verification` vychází z aktuálních schválených verzí
dokladů (`approvedDocumentTypes`), soubory dokladů, poptávky ostatních, vlastník ani kontakty se
nevracejí (DTO se skládá po polích, `toDetailDto`). `canSendInquiry` = cizí nabídka ∧ čtenář nemá
`PENDING` poptávku, jinak `inquiryUnavailableReason` (`OWN_OFFER`, `INQUIRY_PENDING`). Fotografie jsou
v detailu jen `{ id, isPrimary }`; soubor se čte přes
`/offers/:offerId/photos/:photoId/file`, vždy jako JPEG zmenšenina bez metadat (`thumbnail`/`preview`,
bez `size` `preview`; originál s EXIF a plným rozlišením se nevrací ani u fotek bez uložených
zmenšenin), vydá se jen pro viditelnost `VISIBLE` (jinak 404) ověřovanou při každém požadavku a `Content-Disposition` nese neutrální
název `<photoId>.jpg`, ne původní název souboru vlastníka.

Vlastník a `createdBy` se berou z `req.auth`, nikdy z těla; v odpovědích se nevracejí. Stažení ukládá
jen příznak `withdrawn: true` (kdo a kdy stáhl, se v záznamu neeviduje); auditní stopou vzniku
a stažení je log událostí `offer.created` a `offer.withdrawn` bez osobních údajů.
[Parametry a API](../../../README.md).
