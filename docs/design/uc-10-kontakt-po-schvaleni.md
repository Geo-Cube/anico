# UC-10 – Zobrazení kontaktu po schválení poptávky

Navazuje na [odeslání poptávky](uc-07-poptavka.md). Rozhodnutí o umístění a kanálu je v
[ADR-0010](../adr/0010-kontakt-protistrany-pres-nats-request-reply.md).

## Přístup a kontrakt

`GET /api/animal/inquiries/:inquiryId/contact` vrací účastníkovi **schválené** poptávky kontakt protistrany:

| Čtenář                                  | Protistrana                                        | `counterparty.role` |
| --------------------------------------- | -------------------------------------------------- | ------------------- |
| odesílatel poptávky (`senderBreederId`) | vlastník zvířete z nabídky (`animals.ownerUserId`) | `OFFER_OWNER`       |
| vlastník zvířete z nabídky              | odesílatel poptávky                                | `REQUESTER`         |

Kontroly v tomto pořadí:

| Situace                                        | Odpověď                                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| bez platné identity                            | 401 `{"error":"Authentication required"}` (sdílený `@anico/auth`, bez `code`)              |
| účet není ověřený                              | 403 `{"error":"Breeder is not verified","code":"ACCOUNT_NOT_VERIFIED"}`                    |
| ID není 24 hex                                 | 400 `{"error":"Invalid inquiry id","code":"INVALID_INQUIRY_ID"}`                           |
| poptávka neexistuje, nebo čtenář není účastník | 404 `{"error":"Inquiry not found","code":"INQUIRY_NOT_FOUND"}` (obě odpovědi jsou totožné) |
| účastník, stav ≠ `APPROVED`                    | 409 `{"error":"Inquiry is not approved","code":"INQUIRY_NOT_APPROVED","status":"PENDING"}` |
| ověření čtenáře nelze zjistit                  | 503 `{"error":"Breeder verification unavailable"}`                                         |
| breeder-service kontakt nevrátila              | 503 `{"error":"Contact unavailable","code":"CONTACT_UNAVAILABLE"}`                         |
| jinak                                          | 200 `InquiryContact`                                                                       |

`status` v 409 je odvozený stejně jako u odeslané poptávky: `PENDING` u stažené nebo vypršelé nabídky je
`EXPIRED`. ID se čte až po ověření účtu, proto má neověřený účet s neplatným ID 403. Kontakt se čte až po
autorizaci; u 404 a 409 se na breeder-service nikdo neptá.

```json
{
  "inquiry": {
    "id": "…",
    "status": "APPROVED",
    "submittedAt": "…",
    "decidedAt": "…"
  },
  "offer": { "id": "…", "regionId": "praha" },
  "animal": { "name": "Luna" },
  "counterparty": {
    "role": "OFFER_OWNER",
    "firstName": "Olga",
    "lastName": "Vlastníková",
    "emailAddress": "olga@example.test",
    "breedingStationName": "Od Olgy"
  }
}
```

Názvy polí jsou v camelCase podle konvence API. Odpovídají analýze takto: `submitted_at` → `submittedAt`,
`decided_at` → `decidedAt`, `offer.region` → `offer.regionId` (ID z číselníku krajů),
`animal.animal_name` → `animal.name`, `first_name` → `firstName`, `last_name` → `lastName`,
`email_address` → `emailAddress`, `breeding_station_name` → `breedingStationName`.
`decidedAt` je `null` jen u dat bez času vyřízení; vyřízení (US-08) ho zapíše vždy.

## Pravidla

- **Whitelist:** `InquiryContactSchema` je strict a DTO se skládá pole po poli (`toContactDto`). Odpověď
  nikdy nenese ID účastníků, zprávu poptávky, číslo stanice, telefon ani adresu. Stejná čtyři pole omezuje
  už kontrakt mezi službami (`BreederContactSchema`).
- **Aktuální kontakt:** breeder-service čte dokument chovatele při každém dotazu a do poptávky se nic
  nekopíruje. Ověřený chovatel dnes profil přes API měnit nemůže (`PATCH /breeders/me` jen před prvním
  podáním). Kontrakt ale zaručuje, že se projeví jakákoli změna uložených údajů.
- **Stav nabídky se nefiltruje:** kontakt platí i po stažení či vypršení nabídky a po archivaci zvířete.
- **Jen čtení:** endpoint nic nezapisuje a čtení se neloguje (pino-http zapíše jen údaje požadavku s ID
  v cestě a stav odpovědi, nikdy tělo).
- **`Cache-Control: no-store`:** nastavuje se v `app.ts` pro cestu kontaktu ještě před autentizací, takže
  platí i pro 401 a chyby. Na nasazeném devu odpovídá na nepřihlášený požadavek už gateway (auth-service).

## Data

Poptávka nese `status` (`PENDING`, `APPROVED`, `REJECTED`, `EXPIRED`) a `decidedAt`. `APPROVED`/`REJECTED`
a `decidedAt` zapíše vyřízení poptávky (US-08), které zatím neexistuje. Testy proto schválenou poptávku
zakládají přímo v databázi. Bez US-08 vrací endpoint v provozu jen 404 nebo 409.

## Testy

- `apps/animal-service/tests/unit/inquiry-contact.test.ts`: určení protistrany, pořadí kontrol,
  shodná 404, stavy 409, nedostupný kontakt, žádné zápisy, čtení kontaktu při každém volání.
- `apps/animal-service/tests/http/inquiry-contact.test.ts`: skutečné HTTP a MongoDB. Pokrývá pohled
  odesílatele i vlastníka, `PENDING`, `REJECTED` a `EXPIRED` (409), cizího ověřeného chovatele a neexistující
  ID (stejná 404), neplatné ID (400), neověřený účet (403), nepřihlášeného (401), ukončenou nabídku
  a archivované zvíře (200), změnu e-mailu, whitelist polí, `Cache-Control` a logy bez osobních údajů.
- `apps/breeder-service/tests/unit/breeder-contact.test.ts`: jen ověřený chovatel, jen čtyři pole.
- `contracts/tests/breeder-contact-request.test.ts`: skutečný `nats-server` s oprávněními z IaC, obě
  strany kanálu, změna e-mailu v DB a zákaz pro jiné účty.
