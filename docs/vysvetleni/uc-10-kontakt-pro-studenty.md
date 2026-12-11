# UC-10 polopatě: jak jsme zpřístupnili kontakt po schválení poptávky

Tento text je určený studentovi, který zná základy programování a webu, ale projekt AniCo nikdy neviděl.
Vysvětluje, **co** se změnilo, **proč** to tak je a **jak** si to ověřit. Odborné pojmy jsou vysvětlené
na místě, kde se poprvé objeví.

---

## 1. O co jde

AniCo propojuje ověřené chovatele psů a koní. Chovatel A vystaví **nabídku** (např. fena Luna je
k dispozici ke krytí). Chovatel B pošle na nabídku **poptávku** („Mám zájem, ozvěte se“).

Až dosud si B a A nemohli předat kontakt. Úkol UC-10 zní:

> Když je poptávka **schválená**, ať si oba účastníci mohou zobrazit kontakt na toho druhého.

Je to **jediné místo v celém systému, kde jeden uživatel vidí osobní údaje jiného uživatele**
(jméno, e-mail). Proto má bezpečnost přednost před pohodlím: raději odpověď odmítnout, než ukázat
něco navíc.

### Kdo je kdo

| Pojem                           | Význam v kódu                                                   |
| ------------------------------- | --------------------------------------------------------------- |
| odesílatel poptávky (requester) | `senderBreederId`, uživatel, který poptávku poslal              |
| vlastník nabídky (offer owner)  | `ownerUserId` zvířete, ke kterému nabídka patří                 |
| protistrana (counterparty)      | „ten druhý“: pro odesílatele vlastník, pro vlastníka odesílatel |

---

## 2. Kde data žijí a proč je to problém

Projekt je rozdělený na **mikroslužby**. Každá služba je samostatný program se svou databází:

| Služba            | Co ví                                                                |
| ----------------- | -------------------------------------------------------------------- |
| `auth-service`    | kdo je přihlášený (identita, role)                                   |
| `breeder-service` | profily chovatelů: jméno, e-mail, název stanice, zda je účet ověřený |
| `animal-service`  | zvířata, nabídky a poptávky                                          |

Abychom rozhodli, **jestli** smí uživatel kontakt vidět, potřebujeme poptávku a nabídku
(`animal-service`). Abychom kontakt **vrátili**, potřebujeme profil chovatele (`breeder-service`).
Data jsou ve dvou různých službách a služby si navzájem nesahají do databází. Musí se tedy nějak
„zeptat“.

---

## 3. Výsledný endpoint

```
GET /api/animal/inquiries/{inquiryId}/contact
```

- `GET` = jen čtení, nic se nemění.
- `/api/animal` = požadavek zpracuje `animal-service` (gateway, tedy vstupní brána, ho tam přepošle).
- `{inquiryId}` = ID poptávky (24 hexadecimálních znaků, formát MongoDB ObjectId).

Úspěšná odpověď (200) vypadá takto:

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

Zadání psalo pole ve tvaru `submitted_at` (snake_case). Celé API projektu ale používá camelCase
(`submittedAt`), proto jsme názvy přizpůsobili konvenci a obsah zachovali. Kraj je `regionId`,
protože projekt ukládá ID z číselníku krajů, ne text.

---

## 4. Pořadí kontrol – a proč právě takové

Server prochází kontroly v pevném pořadí a u první, která selže, skončí:

| #   | Kontrola                                              | Odpověď                                       |
| --- | ----------------------------------------------------- | --------------------------------------------- |
| 1   | Je uživatel přihlášený?                               | **401**                                       |
| 2   | Má ověřený (schválený) účet chovatele?                | **403** `ACCOUNT_NOT_VERIFIED`                |
| 3   | Má ID poptávky správný formát?                        | **400** `INVALID_INQUIRY_ID`                  |
| 4   | Existuje poptávka **a** je uživatel jejím účastníkem? | **404** `INQUIRY_NOT_FOUND`                   |
| 5   | Je poptávka schválená?                                | **409** `INQUIRY_NOT_APPROVED` + jen `status` |
| 6   | Vše v pořádku                                         | **200** + kontakt                             |

### Proč 404 i pro „poptávka existuje, ale není tvoje“?

Kdyby cizí uživatel dostal „403 – nemáš právo“ a u neexistujícího ID „404 – neexistuje“, mohl by
zkoušet různá ID a podle rozdílné odpovědi poznat, **která poptávka existuje**. Tomu se říká
_únik informace přes rozdílné odpovědi_ (enumeration). Proto obě situace vrací **úplně stejnou** odpověď,
bajt po bajtu. Test to přímo kontroluje, porovnává tělo i délku odpovědi.

### Proč 409 vrací jen stav?

Účastník neschválené poptávky už o poptávce ví, takže mu můžeme říct proč (`PENDING`, `REJECTED`,
`EXPIRED`). Nic dalšího (zprávu, jména, ID) ale odpověď nenese. Kontakt se v tu chvíli vůbec nenačítá.

### Proč 403 dřív než 400?

Zadání to tak určilo: neověřený účet nemá k funkci přístup vůbec, takže ho nezajímá, jestli poslal
dobré ID. V kódu to řešíme tak, že ID se **čte až uvnitř use case**, po kontrole ověření (viz kapitola 6).

---

## 5. Bezpečnostní pravidla a jak je plníme

| Pravidlo                                              | Jak je splněné                                                                                                                                                                   |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kontakt vždy aktuální, nic nekopírovat ani necachovat | `animal-service` se při **každém** požadavku zeptá `breeder-service` a ta při **každém** dotazu čte databázi. Kontakt se nikam neukládá.                                         |
| Nikdy neposílat celou entitu                          | Odpověď skládá funkce `toContactDto` pole po poli (**whitelist**). Navíc ji před odesláním zkontroluje přísné schéma `InquiryContactSchema` (`strictObject` = žádná pole navíc). |
| Nevracet číslo stanice, telefon, adresu, interní ID   | Nejsou ve whitelistu. Už `breeder-service` posílá jen 4 pole (`BreederContactSchema`).                                                                                           |
| Stav nabídky nefiltrovat                              | Repozitář hledá poptávku jen podle ID. Neřeší, jestli je nabídka stažená nebo zvíře archivované.                                                                                 |
| Jen čtení                                             | Use case nevolá žádnou zapisovací metodu. Test kontroluje, že se dokument v DB nezměnil.                                                                                         |
| `Cache-Control: no-store`                             | Nastavuje se v `app.ts` **před** kontrolou přihlášení, takže platí i pro 401.                                                                                                    |
| Nelogovat jména a e-maily                             | Čtení se neloguje vůbec. Automatický log požadavku obsahuje jen cestu s ID. Test to ověřuje.                                                                                     |
| Autorizace na jednom místě                            | Jen use case `getInquiryContact` + doménová funkce `inquiryCounterparty`. Controller (router) nic nerozhoduje.                                                                   |

**Co je `Cache-Control: no-store`?** Hlavička HTTP odpovědi, která prohlížeči i všem mezilehlým
serverům (proxy, CDN) říká: „tuto odpověď nikam neukládej“. Bez ní by e-mail mohl zůstat v cache
sdíleného počítače.

---

## 6. Architektura kódu: vrstvy (hexagonální architektura)

Každý modul v projektu má čtyři vrstvy. Pravidlo zní: **vnitřní vrstvy neznají vnější**.
Doména neví nic o Expressu (HTTP), Mongoose (databáze) ani NATS (zprávy).

```mermaid
flowchart LR
  http["http/ – Express router, DTO"] --> app["application/ – use case"]
  app --> domain["domain/ – pravidla a porty"]
  infra["infrastructure/ – MongoDB, NATS"] --> domain
```

- **Port** = rozhraní (TypeScript `interface`), které doména potřebuje, např. „umím najít poptávku“
  (`OfferRepository.findInquiry`) nebo „umím zjistit kontakt“ (`BreederContacts.find`).
- **Adaptér** = konkrétní implementace portu (Mongo dotaz, NATS dotaz).
- Díky tomu jde use case otestovat s falešnými (in-memory) adaptéry, bez databáze a bez sítě.

### Soubory v `animal-service` (`src/modules/offers/`)

| Soubor                                         | Vrstva         | Co dělá                                                                            |
| ---------------------------------------------- | -------------- | ---------------------------------------------------------------------------------- |
| `domain/offer.ts`                              | doména         | `inquiryCounterparty()` rozhodne, kdo je protistrana, nebo `null` = nejsi účastník |
| `domain/errors.ts`                             | doména         | chyby s kódy `INQUIRY_NOT_FOUND`, `INQUIRY_NOT_APPROVED`…                          |
| `domain/ports.ts`                              | doména         | porty `findInquiry` a `BreederContacts`                                            |
| `application/get-inquiry-contact.ts`           | aplikace       | **celá autorizace** v pořadí z kapitoly 4                                          |
| `infrastructure/mongoose-offers-repository.ts` | infrastruktura | `findInquiry`: jeden dotaz do MongoDB přes existující index                        |
| `infrastructure/nats-breeder-contacts.ts`      | infrastruktura | zeptá se `breeder-service` přes NATS                                               |
| `http/offers-router.ts`                        | HTTP           | routa, `toContactDto` (whitelist), validace ID                                     |
| `src/app.ts`                                   | HTTP           | `no-store` pro cestu kontaktu ještě před přihlášením                               |

Zjednodušené jádro use case:

```ts
if (!actor) throw 401; // 1. přihlášení
if (!(await isVerified(actor))) throw 403; // 2. ověřený účet
const source = await repository.findInquiry(readInquiryId()); // 3. ID (400) + načtení
const counterparty = source && inquiryCounterparty(source, actor.userId);
if (!source || !counterparty) throw 404; // 4. stejná chyba pro obě situace
if (status !== 'APPROVED') throw 409; // 5. jen stav
const contact = await contacts.find(counterparty.userId); // 6. až teď kontakt
```

`readInquiryId` je funkce, kterou use case dostane od routeru. Zavolá ji až po kontrole ověření,
a proto má 403 přednost před 400. Stejný vzor („přečti vstup až po autorizaci“) projekt používá
i jinde, např. u odeslání poptávky.

---

## 7. Jak se animal-service ptá breeder-service: NATS request-reply

### Co je NATS

**NATS** je _message broker_, tedy „pošta“ mezi službami. Služby si neposílají HTTP požadavky napřímo,
ale zprávy na **subjekty** (adresy jako `anico.dev.breeder.contact.get.v1`). Projekt NATS už používal:
když admin schválí chovatele, `breeder-service` pošle událost a `animal-service` si ji uloží.

Pro kontakt používáme vzor **request-reply** (dotaz–odpověď):

```mermaid
sequenceDiagram
  participant FE as Prohlížeč
  participant A as animal-service
  participant N as NATS
  participant B as breeder-service
  participant DB as DB chovatelů
  FE->>A: GET /inquiries/{id}/contact
  A->>A: přihlášení, ověření, účast, stav APPROVED
  A->>N: dotaz { breederId }
  N->>B: doručí jedné instanci (fronta)
  B->>DB: načti aktuální profil
  B-->>N: { found: true, contact: 4 pole }
  N-->>A: odpověď do inboxu animal-service
  A-->>FE: 200 + Cache-Control: no-store
```

### Proč ne jinak

| Varianta                                         | Proč ne                                                                                                                    |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Zkopírovat e-mail do `animal-service` (projekce) | Byla by to kopie. Zadání kopírování zakazuje a změna e-mailu by se neprojevila.                                            |
| Nový interní HTTP endpoint v `breeder-service`   | Nový mechanismus a nové tajemství. Navíc hrozí, že ho gateway omylem zpřístupní z internetu (`/api/breeder/*` je veřejná). |
| Endpoint v `breeder-service`                     | Ta nezná poptávky, takže by se musela ptát opačně. Problém by se jen přesunul.                                             |
| **NATS request-reply** ✔                         | Existující privátní broker, existující účty a hesla, žádné HTTP, takže to nejde zavolat zvenku.                            |

### Oprávnění na brokeru (princip nejmenších práv)

Každá služba má na NATS vlastní účet a smí jen to, co nutně potřebuje (`infrastructure/src/dev-events.ts`):

- `animal-consumer` (animal-service) smí navíc **jen publikovat** dotaz na kontakt. Odpověď čte ve svém
  soukromém „inboxu“.
- `breeder-publisher` (breeder-service) smí navíc **jen odebírat** tento dotaz a poslat **jednu odpověď**
  (`allow_responses: { max: 1, expires: '5s' }`).
- Ostatní účty (např. `auth-publisher`) se zeptat nemohou a dotazy ani nemohou odposlouchávat.
  Ověřuje to test se skutečným NATS serverem.

### Co když breeder-service neběží?

NATS hned odpoví „nikdo neposlouchá“ (no responders). Pokud odpověď nepřijde do 2 sekund, `animal-service`
vrátí **503 `CONTACT_UNAVAILABLE`**. Starý kontakt z cache neexistuje, protože žádná cache není.
To je záměr: raději nic, než neaktuální údaj.

---

## 8. Změna datového modelu

Poptávka dosud znala jen stavy `PENDING` (čeká) a `EXPIRED` (vypršela). Schválení vůbec neexistovalo.
Se souhlasem vlastníka produktu jsme přidali:

- stavy `APPROVED` a `REJECTED` do sdíleného schématu `InquiryStatusSchema` (balíček `@anico/shared-schemas`),
- pole `decidedAt` (kdy bylo o poptávce rozhodnuto) do uložené poptávky.

**Migrace není potřeba.** Na tato pole neexistuje index ani databázový validátor. Starší poptávky pole
`decidedAt` nemají a kód je čte jako `null`.

**Důležitý důsledek:** samotné schvalování poptávek (US-08) zatím neexistuje. Ve skutečném provozu proto
dnes žádná poptávka `APPROVED` nebude a endpoint vrátí 409 nebo 404. Testy si schválenou poptávku vloží
přímo do databáze. Až vznikne US-08, endpoint začne vracet kontakty bez další změny.

Frontend dostal jen popisky nových stavů („Schválena“, „Zamítnuta“), jinak by neprošla typová kontrola
(TypeScript vyžaduje popisek pro každý stav).

---

## 9. Testy: co a proč

| Úroveň                  | Soubor                                                    | Co ověřuje                                                                                                                |
| ----------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| unit (bez DB)           | `apps/animal-service/tests/unit/inquiry-contact.test.ts`  | určení protistrany, pořadí kontrol, shodná 404, 409 se stavy, kontakt se nečte před autorizací, žádné zápisy, žádná cache |
| unit                    | `apps/breeder-service/tests/unit/breeder-contact.test.ts` | kontakt jen ověřeného chovatele, jen 4 pole                                                                               |
| HTTP + skutečná MongoDB | `apps/animal-service/tests/http/inquiry-contact.test.ts`  | všech 13 scénářů ze zadání + 503, archivované zvíře a logy bez osobních údajů                                             |
| kontrakt mezi službami  | `contracts/tests/breeder-contact-request.test.ts`         | skutečný NATS server s produkčními oprávněními, změna e-mailu v DB, zákaz pro cizí účty, rychlé selhání                   |
| infrastruktura          | `infrastructure/tests/dev-events.test.ts`                 | přesná oprávnění účtů na brokeru                                                                                          |

Proč tolik úrovní? **Unit testy** jsou rychlé a přesně ukážou, které pravidlo selhalo. **HTTP testy**
ověří, že vše funguje i se skutečným Expressem a MongoDB (indexy, dotazy). **Kontraktový test** ověří
spolupráci dvou služeb přes skutečný broker. Chyba v oprávněních by se jinak projevila až na serveru.

### Jak testy spustit (z kořene repozitáře)

```bash
npm run build -w @anico/shared-schemas            # sdílená schémata se změnila
npm run typecheck
npm run test -w @anico/animal-service -- tests/unit/inquiry-contact.test.ts tests/http/inquiry-contact.test.ts
npm run test -w @anico/breeder-service -- tests/unit/breeder-contact.test.ts
npm run test:contract -w @anico/contract-tests -- tests/breeder-contact-request.test.ts
npm run test -w @anico/animal-service              # celá služba
```

---

## 10. Co dalšího se změnilo

- **Dokumentace API:** `apps/animal-service/src/openapi/document.ts` a vygenerovaný `openapi.json`
  (Swagger UI mimo produkci).
- **Rozhodnutí:** [ADR-0010](../adr/0010-kontakt-protistrany-pres-nats-request-reply.md). ADR
  (Architecture Decision Record) je krátký záznam „co jsme rozhodli, proč a co jsme zamítli“.
- **Návrh:** [UC-10](../design/uc-10-kontakt-po-schvaleni.md).
- **Nasazení:** před nasazením aplikací je nutné nasadit nová oprávnění brokeru
  (`npm run deploy:dev-events -w @anico/infrastructure`). Změna oprávnění jen přidává, starší verze
  aplikací s ní fungují.
- **Changeset** `.changeset/uc10-inquiry-contact.md`: záznam pro changelog a verze balíčků.

## 11. Shrnutí jednou větou

Server nejdřív ověří, kdo se ptá a jestli na kontakt má právo. Pak se teprve přes privátní brokera
zeptá druhé služby na **aktuální** kontakt a vrátí z něj jen čtyři povolená pole, s hlavičkou, která
zakazuje odpověď kamkoli uložit.
