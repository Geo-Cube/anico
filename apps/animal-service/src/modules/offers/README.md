# offers

Nabídky zvířat podle US-04: vlastník s ověřeným účtem vytvoří nabídku svého zvířete v kraji
s volitelnou dobou platnosti a zprávou, vypíše své nabídky a nabídku stáhne. Zvíře má nejvýše
jednu blokující (`SCHEDULED`/`ACTIVE`) nabídku; stav se odvozuje z časů a stažení, neukládá se.
Stažení je nevratné, nabídku nelze upravit ani smazat.

- `domain`: `OfferRecord`, `InquiryRecord`, odvození stavu (`offerStatus`), pravidla platnosti
  (`planValidity`), viditelnost detailu (`offerVisibleTo`), odvozený stav poptávky (`inquiryStatus`:
  `PENDING` stažené či vypršelé nabídky je `EXPIRED`), možnost poptávky (`hasPendingInquiry`,
  `inquiryAvailability`), `OfferError` a port `OfferRepository`, bez frameworků.
- `application`: jeden soubor na operaci. `offerUseCases` jednou sestaví závislosti, případy použití
  ověřují chovatele přes port a neznají Express ani Mongoose.
- `infrastructure`: Mongoose adaptér nad `offers[]`; společný model `animals` pro zvířata, doklady
  a nabídky je v `src/database/animal-model.ts`. Vytvoření, stažení i odeslání poptávky jsou
  samostatné podmíněné atomické zápisy.
- `http`: `POST /offers` (201), `GET /offers/mine`, `POST /offers/:offerId/withdraw`;
  `http/domain-errors.ts` převádí význam doménové chyby na HTTP stav při zachování `current` a `issues`.
  UC-07 přidává `POST /offers/:offerId/inquiries` (201); vstupní a potvrzovací kontrakt
  je popsán v [frontend integrační příručce](../../../docs/UC-07-FRONTEND.md).
  UC-06 přidává `GET /offers/:offerId` (detail) a `GET /offers/:offerId/photos/:photoId/file`.
  US-05 přidává `GET /offers` (vyhledávání aktivních nabídek): jedna agregace nad `animals`
  (`$unwind` nabídek, řazení `createdAt` + `_id` sestupně), položka nese souhrn zvířete
  a `verification` jako detail, `nextCursor` = ID poslední nabídky plné stránky
  ([návrh](../../../../../docs/design/uc-05-vyhledavani-nabidek.md)).

Detail nabídky (UC-06) čte každý ověřený chovatel: vlastník svou nabídku v každém stavu, ostatní
jen `ACTIVE`, jinak 404 jako u neexistující nabídky (`offerVisibleTo`). Údaje zvířete jsou aktuální,
jeden Mongo dotaz s inkluzní projekcí; `verification` vychází z aktuálních schválených verzí
dokladů (`approvedDocumentTypes`), soubory dokladů, poptávky ostatních, vlastník ani kontakty se
nevracejí (DTO se skládá po polích, `toDetailDto`). `canSendInquiry` = `ACTIVE` ∧ cizí nabídka ∧
čtenář nemá `PENDING` poptávku, jinak `inquiryUnavailableReason` (`OWN_OFFER`, `NOT_ACTIVE`,
`INQUIRY_PENDING`). Fotografie jsou v detailu jen `{ id, isPrimary }`; soubor se čte přes
`/offers/:offerId/photos/:photoId/file`, vždy jako JPEG zmenšenina bez metadat (`thumbnail`/`preview`,
bez `size` `preview`; originál s EXIF a plným rozlišením se nevrací ani u fotek bez uložených
zmenšenin), viditelnost se ověřuje při každém požadavku a `Content-Disposition` nese neutrální
název `<photoId>.jpg`, ne původní název souboru vlastníka.

Vlastník a audit (`createdBy`, `withdrawnBy`) se berou z `req.auth`, nikdy z těla; v odpovědích
se nevracejí. Událost vzniku a stažení se loguje (`offer.created`, `offer.withdrawn`) bez osobních
údajů. [Parametry a API](../../../README.md).
