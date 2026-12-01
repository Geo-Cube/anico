# US-04 Vytvořit nabídku – technický návrh (`animal-service`)

Stav: implementováno v modulu `apps/animal-service/src/modules/offers` na větvi `feature/us04-create-offer-api`,
nenasazeno; frontend `/moje-nabidky/nova` a `/moje-nabidky` (`apps/frontend/src/features/offers/`, viz §10). Závazné vstupy: [`anico-domain.md`](../anico-domain.md) §3, §5 US-04 a rozhodnutí
R1–R6 uživatele z 19. 11. 2026 v [ADR-0008](../adr/0008-nabidky-vnorene-ve-zvireti.md). Kontrakt API:
[`apps/animal-service/openapi.json`](../../apps/animal-service/openapi.json) (generuje `npm run openapi -w
@anico/animal-service`, drift hlídá test). Testovací plán: [`docs/qa/uc-04-test-plan.md`](../qa/uc-04-test-plan.md).

## 1. Mapování na API

| Požadavek                               | Endpoint (ve službě; gateway prefix `/api/animal`) |
| --------------------------------------- | -------------------------------------------------- |
| Vytvoření nabídky (ihned / naplánovaně) | `POST /offers` → 201                               |
| Moje nabídky se stavem a zvířetem       | `GET /offers/mine` → 200                           |
| Stažení nabídky                         | `POST /offers/:offerId/withdraw` → 200 (bez těla)  |

Žádné `PUT`/`PATCH`/`DELETE` ani reaktivace; seznam rout hlídá `tests/unit/openapi-document.test.ts`.
`Location` se neposílá, `GET /offers/{id}` vznikne až v US-06.

## 2. Datový model

Pole `offers[]` v dokumentu kolekce `animals` (ADR-0008). Záznam: `_id` (= `offerId`, ObjectId, API 24 hex),
`regionId` (katalog `packages/shared-schemas/catalogs/regions.json`, 14 krajů), `validFrom`, `validTo`
(`null` = bez omezení), `message` (`null` nebo ≤ 1000 znaků po trimu), `createdAt`, `createdBy`, `withdrawn`
(boolean, výchozí `false`). Čas ručního stažení se podle analýzy neeviduje; stažení zaznamenává log události
`offer.withdrawn` (§6). Vlastník je `animals.ownerUserId`. API nevrací `createdBy` ani `withdrawn` (jen odvozený `status`).
Migrace `offer-withdrawn-flag` (`20261201170000-offer-withdrawn-flag.mjs`) převede starší záznamy: `withdrawnAt != null`
→ `withdrawn: true`, nabídky bez příznaku → `withdrawn: false`, a odstraní `withdrawnAt`/`withdrawnBy` (`arrayFilters`,
`offers.$[]`); je idempotentní. Chybějící příznak se při čtení bere jako nestaženo.
Migrace `animal-offers` přidává jen index `animals_offer_id` `{ 'offers._id': 1 }` (ne partial, dotaz podle
`offers._id` by partial index s `offers.0` nepoužil); bez backfillu, chybějící pole = žádné nabídky.
Odpovědi zvířat (seznam, detail, úprava) a doklady `offers` nenačítají (projekce).

### Odvozený stav

`offerStatus(offer, now)` v `offers/domain/offer.ts`, pořadí pravidel:

| Pořadí | Podmínka                             | Stav        |
| ------ | ------------------------------------ | ----------- |
| 1      | `withdrawn === true`                 | `WITHDRAWN` |
| 2      | `validTo != null` a `validTo <= now` | `EXPIRED`   |
| 3      | `validFrom > now`                    | `SCHEDULED` |
| 4      | jinak                                | `ACTIVE`    |

Hranice: `validFrom == now` → `ACTIVE`; `validTo == now` → `EXPIRED`. Stažená nabídka je vždy `WITHDRAWN`, i když
by jinak byla `EXPIRED`. Stav se neukládá. `canWithdraw(status)` je pravda pro `SCHEDULED` a `ACTIVE`; tytéž
dva stavy jsou „blokující“ (brání druhé nabídce). Mongo podoba: `blockingOfferMatch(now)` →
`{ withdrawn: { $ne: true }, $or: [{ validTo: null }, { validTo: { $gt: now } }] }`, jediné místo překladu; shodu s
`offerStatus` pro všechny stavy a hranice ověřuje integrační test UC04-STS-5 nad skutečnou MongoDB.

### Časová pravidla (`planValidity`)

- `validFrom` chybí → efektivně `now` (uloží se čas serveru); nabídka je ihned `ACTIVE`.
- `validFrom < now − 60 s` (`OFFER_START_TOLERANCE_MS`) → 400, `issues[].path = ['validFrom']`. V toleranci se uloží
  zadaný čas (nabídka je hned `ACTIVE`).
- `validTo != null && validTo <= max(efektivní validFrom, now)` → 400, `path = ['validTo']` (nabídka nesmí vzniknout
  už skončená, i když je `validFrom` v toleranci v minulosti).
- `validFrom` i `validTo` musí být nejpozději v roce 9999 UTC, jinak 400.
- Hlásí se všechny chyby najednou. `validTo` chybí / `null` = bez omezení.
- Doménové chyby mají tvar jako Zod: `{ error: 'Validation failed', issues: [{ code: 'custom', path, message }] }`.

| Invariant                                           | Vynucení                                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Nejvýše jedna `SCHEDULED`/`ACTIVE` nabídka na zvíře | `updateOne` s `ownerUserId` a `$not $elemMatch blockingOfferMatch(now)` + `$push` (jeden zápis)  |
| Nabídku vytvoří/stáhne jen vlastník zvířete         | `ownerUserId` je součástí filtru zápisu; cizí i neexistující 404                                 |
| Stažení jen `SCHEDULED`/`ACTIVE`, jednou            | `findOneAndUpdate` s `$elemMatch { _id, blockingOfferMatch(at) }`                                |
| Žádná úprava, reaktivace ani smazání nabídky        | endpointy neexistují; `PUT`/`PATCH`/`DELETE` se nepřidávají                                      |
| Stav vždy aktuální                                  | odvozuje se z času při každém čtení, plánovač není potřeba                                       |
| Audit změny je součástí změny                       | `createdBy`/`createdAt` ve stejném zápisu; stažení = příznak `withdrawn` + log `offer.withdrawn` |

## 3. Oprávnění a pořadí kontrol

1. Identita z `req.auth` (`@anico/auth`), jinak 401.
2. Jen stažení: neplatné `offerId` → 400 se kontroluje před guardem chovatele (stejně jako `animalRoute` u dokladů).
3. Guard `verifiedBreeder` (`animal/application/verified-breeder.ts`): projekce `verifiedBreeders`
   ([ADR-0007](../adr/0007-projekce-overenych-chovatelu-pres-nats.md)); chybějící projekce 403, chyba čtení DB 503.
   Jde o ověření chovatele (UC-01); ověření dokladů zvířete není podmínkou nabídky.
4. Jen vytvoření: tělo se čte a validuje až po guardu (Zod `CreateOfferSchema`), neplatné → 400.
5. Vlastnictví zvířete / nabídky; cizí i neexistující 404.
6. Časová pravidla (`planValidity`), pak podmíněný zápis.

`POST /offers/:offerId/withdraw` nepřijímá tělo. Identita se nikdy nebere z těla ani z `x-user-*`.

## 4. API kontrakt

`POST /offers` – tělo (`strictObject`, neznámé pole → 400):

```json
{
  "animalId": "<24 hex>",
  "regionId": "jihomoravsky",
  "validFrom": "2026-11-20T08:00:00.000Z",
  "validTo": null,
  "message": "…"
}
```

`validFrom` (ISO s offsetem; chybí = ihned), `validTo` (ISO | `null` | chybí), `message` (trim, max 1000,
prázdný → `null`) jsou volitelné; `animalId` a `regionId` povinné. Odpověď 201 `OfferSchema`:
`id, animalId, regionId, validFrom, validTo, message, status, canWithdraw, createdAt` (bez `withdrawnAt`, `strictObject`).

`GET /offers/mine` – 200 `{ items: [{ …Offer, animal: { id, name, species, breedId } }], nextCursor: null }`.
Řazení: `ACTIVE`/`SCHEDULED` nahoře, pak ostatní; uvnitř skupiny `createdAt` sestupně. Jediný dotaz do `animals`
(`find({ ownerUserId, 'offers.0': { $exists: true } })` s projekcí `name, species, breedId, ownerUserId, offers`).
`nextCursor` je připravený pro budoucí stránkování, parametry zatím nejsou.

`POST /offers/:offerId/withdraw` – 200 s aktualizovanou nabídkou (`status: WITHDRAWN`, `canWithdraw: false`).

### Chybové kódy (`{ error: string }`)

| Kód | Kdy                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400 | `Validation failed` + `issues`: neplatné JSON/ID, neznámý kraj, `message` > 1000, neznámé pole, `validFrom` v minulosti, `validTo ≤ validFrom`    |
| 401 | chybí/neplatná identita                                                                                                                           |
| 403 | chovatel není ověřený                                                                                                                             |
| 404 | `Animal not found` / `Offer not found` – neexistuje nebo patří jinému chovateli                                                                   |
| 409 | `Animal already has an active offer` + `current: { id, status }`; `Offer cannot be withdrawn` + `current: { id, status }` (`WITHDRAWN`/`EXPIRED`) |
| 503 | projekci ověřených chovatelů nelze přečíst                                                                                                        |

## 5. Souběh

Bez transakcí a zámků ([ADR-0008](../adr/0008-nabidky-vnorene-ve-zvireti.md)): každá změna je jeden podmíněný zápis
jednoho dokumentu.

- **Vytvoření:** `load` → 404 / `planValidity` → `append`. Při `false` se zvíře znovu načte a znovu se přečtou
  hodiny (pro `current.status` i pro opakování): zmizelo/cizí → 404; existuje blokující nabídka → 409 s `current`;
  jinak (konkurent ji mezitím stáhl nebo skončila) se zopakuje, nejvýše 3 pokusy. Dva souběžné `POST` pro totéž
  zvíře vždy dají `[201, 409]`.
- **Stažení:** podmíněný `findOneAndUpdate`; `null` → `findOwned`: nic → 404, jinak 409 s aktuálním stavem.
  Z dvou souběžných stažení projde jedno, druhé dostane 409.
- Jedno `now()` na operaci (`now?: () => Date` v závislostech use case), doménové funkce dostávají `now` argumentem.
- Smazání zvířete (UC-02/6) smaže i nabídky jedním `findOneAndDelete`, bez osiřelých záznamů.

## 6. Audit

Záznam nabídky nese `createdAt`/`createdBy` zapsané atomicky se vznikem (`createdBy` = `req.auth.userId`). Stažení
ukládá jen příznak `withdrawn: true`; kdo a kdy nabídku stáhl, se v záznamu neeviduje (analýza čas ručního stažení
nevyžaduje). Router logguje `req.log.info({ event: 'offer.created' | 'offer.withdrawn', offerId, animalId })`
bez osobních údajů – to je auditní stopa stažení. Samostatná audit služba neexistuje a není v rozsahu.

## 7. Co není implementováno

- Úprava nabídky (`PUT`/`PATCH`), reaktivace, smazání nabídky. Nová nabídka vzniká až po stažení nebo skončení.
- `GET /offers/{id}` (detail, Location) – US-06; vyhledávání/tržiště – US-07.
- Stránkování `GET /offers/mine` (tvar odpovědi je připravený).
- Blokace smazání zvířete s aktivní nabídkou (R3: ponecháno chování UC-02).
- Nasazení na dev.
- Notifikace.

## 8. Vazba na UC-07 (poptávky)

[UC-07](uc-07-poptavka.md) přidává poptávky do `offers[].inquiries[]`. Stažení nastaví jen
`withdrawn: true`: stav nevyřízené poptávky se odvodí jako `EXPIRED`, bez dalšího zápisu. Odesílatel ji čte přes
`GET /offers/:offerId/inquiries/:inquiryId` (UC-07). Detail nabídky viz [návrh US-06](uc-06-detail-nabidky.md).

## 9. Co má znovu použít US-06 a další

- `offerStatus` a `canWithdraw` v `apps/animal-service/src/modules/offers/domain/offer.ts` – jediná definice stavu;
  stav nepřepisovat ani neukládat.
- `blockingOfferMatch(now)` v `offers/infrastructure/offer-filters.ts` – jediný překlad „blokující nabídky“ do Mongo
  (tržiště US-07 filtruje aktivní nabídky stejným pravidlem).
- Index `animals_offer_id` (`offers._id`) pro dohledání zvířete podle id nabídky: detail US-06 je jedno čtení jednoho
  dokumentu (zvíře + fotky + nabídka) bez dalšího dotazu.
- `OfferSchema`, `RegionIdSchema`, `regions()` v `@anico/shared-schemas`.

## 10. Frontend

- **Vytvořit nabídku** `/moje-nabidky/nova`: vstup tlačítkem „Vytvořit nabídku“ z „Moje nabídky“, z detailu zvířete
  odkazem s `?animalId=<id>` (zvíře je předvybrané). Stránka načte všechna vlastní zvířata
  (`GET /animals?limit=100` po stránkách kurzorem `before`) a `GET /offers/mine`; v poli „Zvíře“ nabízí jen zvířata
  bez `SCHEDULED`/`ACTIVE` nabídky („Vyberte zvíře.“ při nevyplnění). Stavy: žádné zvíře → „Nemáte žádné zvíře“
  s odkazem na Moje zvířata; předvybrané zvíře s blokující nabídkou → „Zvíře už má zveřejněnou nabídku“; všechna
  zvířata mají blokující nabídku → „Žádné zvíře nelze vybrat“ s odkazem na Moje nabídky. Zrušit vede na detail
  předvybraného zvířete, jinak na `/moje-nabidky`. Stará route `/zvirata/:animalId/nabidka` neexistuje.
- **Moje nabídky** `/moje-nabidky`: popisky stavů „Naplánovaná“, „Aktivní“, „Platnost skončila“, „Stažená“ (bez času
  stažení). Potvrzovací dialog stažení upozorní, že nevyřízené poptávky k nabídce vyprší.
