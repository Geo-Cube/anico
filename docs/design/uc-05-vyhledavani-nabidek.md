# US-05 Vyhledat nabídku – technický návrh (`animal-service` + frontend)

Stav: implementováno a v `dev`. Backend `GET /offers` je z PR #59. Frontend `/nabidky` vznikl v PR #61 jako prototyp
nad ukázkovými daty a v PR #63 byl napojený na API včetně návratu z detailu. Dokument popisuje implementaci zpětně,
podle kódu. Závazné vstupy: business specifikace `apps/animal-service/docs/business-use-cases.md` (UC-05, WF 01),
[`anico-domain.md`](../anico-domain.md), [ADR-0008](../adr/0008-nabidky-vnorene-ve-zvireti.md),
[návrh UC-04](uc-04-nabidky.md) a [návrh UC-06](uc-06-detail-nabidky.md). Kontrakt API je
[`apps/animal-service/openapi.json`](../../apps/animal-service/openapi.json) (operace `listActiveOffers`).
Testovací plán: [`docs/qa/uc-05-test-plan.md`](../qa/uc-05-test-plan.md).

## 1. Kontext a rozhodnutí

Nabídky jsou vnořené v dokumentu zvířete (`animals.offers[]`, ADR-0008). Stav nabídky se neukládá; odvozuje se
z `validFrom`, `validTo` a příznaku `withdrawn` k okamžiku čtení (`offerStatus`). Vyhledávání proto filtruje podle časů,
ne podle uloženého stavu, a nepotřebuje žádný plánovač ani zápis.

| #   | Rozhodnutí                                                                                                                                                                                                                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Výsledky obsahují jen nabídky `ACTIVE` k serverovému `now` jedné operace: nestažené, `validFrom ≤ now`, `validTo` chybí nebo `validTo > now`. `SCHEDULED`, `WITHDRAWN` a `EXPIRED` se nezobrazují nikomu, ani vlastníkovi.                                                    |
| R2  | Vlastní aktivní nabídka se ve výsledcích objeví (spec CAF). Poptávku na ni nejde odeslat; rozhoduje o tom detail (`canSendInquiry`, UC-06), ne seznam.                                                                                                                        |
| R3  | Filtry `species`, `breedId` a `sex` se berou z **aktuálního** zvířete, `regionId` z nabídky. Nejde o snímek: změna profilu se ve výsledcích projeví hned.                                                                                                                     |
| R4  | `breedId` je platný jen s odpovídajícím `species` (refine v `ListOffersQuerySchema`). Jinak 400, aby klient nedostal tiše prázdný nebo nefiltrovaný výsledek.                                                                                                                 |
| R5  | Řazení od nejnovější nabídky: `offers.createdAt` sestupně, při shodě `offers._id` sestupně. Řadí se podle vzniku nabídky, ne zvířete.                                                                                                                                         |
| R6  | Stránkování kurzorem `before` = ID poslední nabídky předchozí stránky, `limit` 1–100 (výchozí 20). Offset se nepoužívá: přibývání a stahování nabídek mezi stránkami tak nezpůsobí přeskočení ani opakování položek.                                                          |
| R7  | Odznak **Ověřeno** se počítá stejně jako v detailu: `verified = approvedDocumentTypes(documents).length > 0` (aktuální `APPROVED` verze). `documentTypes` jsou v pořadí katalogu. Stav `PENDING`/`REJECTED` se nezveřejňuje.                                                  |
| R8  | Číst může jen ověřený chovatel (guard `verifiedBreeder`): 401 bez identity, 403 neověřený, 503 při výpadku projekce `verifiedBreeders`. Obrana do hloubky: výsledky obsahují jen nabídky vlastníků, kteří jsou v projekci `verifiedBreeders` (stejně jako R4 v návrhu UC-06). |
| R9  | Položka nese jen souhrn karty: nabídku bez auditu a zvíře bez dokladů, čipu, průkazu původu, popisu a fotek (kromě `primaryPhotoId`). Všechno ostatní je v detailu (UC-06).                                                                                                   |
| R10 | Počet výsledků (`total`) se nevrací. Spec ho nevyžaduje a `countDocuments` nad agregací by znamenal druhý průchod kolekcí.                                                                                                                                                    |

## 2. API

`GET /offers` (gateway `/api/animal/offers`) → 200 `OfferList` (`OfferListSchema` v `@anico/shared-schemas`).

| Parametr   | Typ                                       | Význam                                       |
| ---------- | ----------------------------------------- | -------------------------------------------- |
| `species`  | `dog` \| `horse`                          | druh zvířete                                 |
| `breedId`  | ID z katalogu `catalogs/*.json`           | plemeno; jen spolu s odpovídajícím `species` |
| `regionId` | ID kraje z `catalogs/regions.json`        | kraj nabídky                                 |
| `sex`      | `male` \| `female`                        | pohlaví zvířete                              |
| `limit`    | celé číslo 1–100, výchozí 20              | velikost stránky                             |
| `before`   | ID nabídky (24 hex, obě velikosti písmen) | kurzor `nextCursor` z předchozí stránky      |

Dotaz je `strictObject`. Neznámý parametr, opakovaný parametr (pole) i operátor (`regionId[$ne]=…`) proto skončí 400
`Validation failed`, a to ještě před guardem chovatele (stejné pořadí kontrol jako u detailu). Do Mongo se tak dostanou
jen hodnoty z výčtů a katalogů.

```json
{
  "items": [
    {
      "id": "6740a1b2c3d4e5f601234567",
      "animalId": "6740a1b2c3d4e5f601234500",
      "regionId": "jihomoravsky",
      "validFrom": "2026-11-18T15:30:00.000Z",
      "validTo": null,
      "message": null,
      "animal": {
        "name": "Rex z Modrého údolí",
        "species": "dog",
        "breedId": "labradorsky-retrivr",
        "sex": "male",
        "birthDate": "2022-05-14",
        "city": "Brno",
        "primaryPhotoId": "6740a1b2c3d4e5f60123aaaa"
      },
      "verification": { "verified": true, "documentTypes": ["PEDIGREE"] }
    }
  ],
  "nextCursor": "6740a1b2c3d4e5f601234567"
}
```

- `nextCursor` je ID poslední položky, **pokud je stránka plná** (`items.length === limit`), jinak `null`. Plná poslední
  stránka tedy vrátí kurzor a další požadavek vrátí `{ items: [], nextCursor: null }`. Frontend v takovém případě jednou
  zbytečně zobrazí **Načíst další**. Je to záměrná jednoduchost: zjištění „je ještě další?“ by stálo `limit + 1` čtení.
- Kurzor, který neodpovídá žádné nabídce, vrátí prázdnou stránku (200), ne chybu.
- Kurzorová nabídka se dohledává bez ohledu na stav. Stránkování proto pokračuje správně, i když byla mezi stránkami
  stažena nebo vypršela.
- Schéma vynucuje `verified === (documentTypes.length > 0)`. Volitelná pole zvířete jsou `null`, nikdy nechybí.

### Chybové kódy (`{ error }`, validace `{ error, issues }`)

| Kód | Kdy                                                                                                             |
| --- | --------------------------------------------------------------------------------------------------------------- |
| 400 | `Validation failed`: neznámá hodnota, neznámý nebo opakovaný parametr, `limit` mimo rozsah, `breedId` bez druhu |
| 401 | chybí nebo je neplatná podepsaná identita (hlavičky `x-user-*` se ignorují)                                     |
| 403 | chovatel není ověřený                                                                                           |
| 503 | projekci ověřených chovatelů nelze přečíst                                                                      |

## 3. Vrstvy a tok

1. `offers-router.ts`: `ListOffersQuerySchema.parse(req.query)` → 400 → `offers.listActive(req.auth, query)` → DTO se
   skládá pole po poli → `contract(OfferListSchema, …)`.
2. `application/offers.ts` `listActive`: guard `verifiedBreeder` (401/403/503, repozitář se nevolá) → jedno `now()` →
   `repository.findActive(filter, now)` → `approvedDocumentTypes` → pohled bez `documents` → `nextCursor`.
3. Port `OfferRepository.findActive(filter, now): Promise<ActiveOfferSource[]>` (`domain/ports.ts`): `ActiveOfferFilter`
   a `ActiveOfferSource` (nabídka, souhrn zvířete, doklady zúžené na `documentType`, `isCurrent` a `assessmentStatus`).
4. `infrastructure/mongoose-offers-repository.ts` `findActive`, viz kap. 4.

Doména, use case ani port nezávisí na Expressu, Mongoose ani Zodu.

## 4. Datový přístup

S kurzorem jde o dva příkazy nad `animals`, bez kurzoru o jeden; nic se nezapisuje.

1. **Kurzor** (jen s `before`): `findOne({ 'offers._id': before }, { _id: 0, 'offers._id': 1, 'offers.createdAt': 1 })`
   přes index `animals_offer_id`; kurzorovou nabídku vybere až aplikace. Projekce `$elemMatch` by vrátila celou nabídku
   včetně poptávek, proto se nepoužívá. Když nabídka neexistuje, vrátí se `[]`.
2. **Agregace**:
   - `$match` zvířete: `species`/`breedId`/`sex` a `offers: { $elemMatch: aktivní ∧ regionId }`. Projdou jen zvířata,
     která mají aspoň jednu odpovídající nabídku. Aktivitu vyjadřuje `blockingOfferMatch(now)` z `offer-filters.ts`
     (`withdrawn: { $ne: true }`, nevypršelá) a navíc `validFrom ≤ now`.
   - `$lookup` do `verifiedBreeders` (`ownerUserId` = `breederId`, unikátní index `verified_breeders_breeder_unique`,
     nejvýše jeden dokument) a `$match` na existenci shody: zvířata neověřených vlastníků vypadnou **před** `$unwind`
     a `$limit`, takže stránka je plná a kurzor sedí.
   - `$unwind: '$offers'` a druhý `$match` nad rozbalenou nabídkou se stejnými podmínkami a kurzorem
     (`createdAt < c` ∨ (`createdAt = c` ∧ `_id < c_id`)). Bez druhého `$match` by se zvíře se starou staženou nabídkou
     v kraji A a aktivní nabídkou v kraji B vrátilo i pro filtr A.
   - `$sort { offers.createdAt: -1, offers._id: -1 }` → `$limit` → inkluzní `$project`: profil zvířete,
     `photos._id`/`isPrimary`, `documents.documentType`/`isCurrent`/`assessmentStatus` a vyjmenovaná pole nabídky
     (`_id`, `regionId`, `validFrom`, `validTo`, `message`, `createdAt`, `createdBy`, `withdrawn`).
     Poptávky (`offers.inquiries`), reference na soubory, `variants`, `rejectionReason`, `reviewedBy` ani `submittedBy`
     se z DB nečtou.
3. `ownerUserId` a audit nabídky se načtou jen kvůli doménovému `OfferRecord`; router je do odpovědi nepřevezme.

**Indexy a objem (rozhodnutí 29. 11. 2026: neřešit).** Pro vyhledávání neexistuje žádný specializovaný index. První
`$match` prochází kolekci `animals` a řazení probíhá v paměti nad aktivními nabídkami. Pro objem MVP to stačí: na zvíře
připadá nejvýše jedna blokující nabídka, takže počet aktivních nabídek ≤ počet zvířat. Prostý multikey index nad
`offers.*` by nepomohl: řazení po `$unwind` index neobslouží a podmínka `withdrawn: { $ne: true }` sedí i na zvířata bez
nabídek. Až vyhledávání zpomalí (desítky tisíc zvířat nebo pomalé `GET /offers` v monitoringu), dalším krokem je
vyčlenění nabídek do vlastní kolekce s indexem (ADR-0008, „Důsledky“), nebo částečný index s podmínkou na existenci
nabídky. Obojí znamená novou migraci a měření.

## 5. Frontend (`apps/frontend/src/features/offers/`)

- **Routa `/nabidky`** (`OfferSearchPage`) je za `VerifiedBreederGate`. Neověřený chovatel uvidí výzvu k ověření a API
  se nevolá. Nepřihlášený je přesměrován na `/prihlaseni?returnTo=<adresa včetně filtrů>`.
- **Filtry jsou v URL** (`?species=&breedId=&regionId=&sex=`). Platný filtr čte jen `parseOfferFilter`; neplatné hodnoty
  a plemeno bez odpovídajícího druhu tiše zahodí. Klient proto nikdy nepošle požadavek, který by backend odmítl 400.
- **Koncept vs. použitý filtr:** formulář drží rozpracovaný výběr (`draft`). Do URL a do API se dostane až po
  **Vyhledat**. Změna druhu zruší plemeno, bez druhu je Plemeno nedostupné. **Vymazat filtry** smaže URL i rozpracovaný
  výběr. Formulář má `key={search}`, takže se po změně adresy (např. návratu z detailu) založí znovu.
- **Data:** `useInfiniteQuery` s klíčem `['offers', 'list', filter]`, stránka `limit=20`, další stránka přes
  `before=nextCursor` (**Načíst další**). Odpověď se validuje `OfferListSchema`; pole mimo kontrakt vede na chybový stav.
- **Stavy:** načítání, chyba s **Zkusit znovu**, prázdný výsledek „Nenašli jsme žádnou nabídku“ (filtry zůstávají).
- **Karta (WF 01):** zmenšenina hlavní fotky (`/offers/:id/photos/:photoId/file?size=thumbnail`) nebo zástupný obrázek
  „Bez fotografie“, jméno, druh a plemeno, pohlaví a kraj, odznak Ověřeno nebo „Bez ověřených dokladů“. Odkaz vede na
  `/nabidky/:offerId` se stejným `search`, takže **Zpět na nabídky** v detailu, ve formuláři poptávky i v potvrzení
  vrátí výsledky se zachovanými filtry.

## 6. Bezpečnost

- Identita pochází jen z `req.auth` (`@anico/auth`), nikdy z těla ani z `x-user-*`.
- Vrstvený whitelist výstupu: inkluzní `$project` → úzký typ portu `ActiveOfferSource` → explicitní mapování v routeru
  → `strictObject` `OfferListSchema` přes `contract`. Odpověď nikdy neobsahuje `ownerUserId`, audit
  (`createdBy`, `createdAt`, `withdrawn`), `inquiries`, `documents`, soubory a jejich názvy ani kontakty.
- Vstup je `strictObject` výčtů a katalogů, takže operátory Mongo nelze podstrčit.
- Seznam je jen čtení a nemění data nabídek ani zvířat (post-condition UC-05).

## 7. Mimo rozsah

- Fulltext, řazení podle jiného klíče, počet výsledků, uložená hledání a notifikace.
- Vyřízení poptávek a sdílení kontaktů (US-08–US-10).
- Vyřízení poptávek majitelem (US-08); vytvoření a stažení nabídky v UI popisuje [návrh UC-04](uc-04-nabidky.md) §10.
