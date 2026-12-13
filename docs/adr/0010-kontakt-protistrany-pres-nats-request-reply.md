# ADR-0010: Kontakt protistrany schválené poptávky (UC-10) přes NATS request-reply

- Stav: přijato; umístění a kanál schválil uživatel 11. 12. 2026
- Datum: 2026-12-11
- Souvisí: [návrh UC-10](../design/uc-10-kontakt-po-schvaleni.md), [ADR-0007](0007-projekce-overenych-chovatelu-pres-nats.md),
  [ADR-0008](0008-nabidky-vnorene-ve-zvireti.md), [`anico-domain.md`](../anico-domain.md) §5

## Kontext

Účastník schválené poptávky má dostat kontakt protistrany: jméno, příjmení, e-mail a název stanice.
Je to jediné místo, kde systém zpřístupňuje osobní údaje jiného uživatele. Poptávky, nabídky a vlastnictví
zvířat jsou v `animal-service` (`animals.offers[].inquiries[]`, ADR-0008). Kontaktní údaje má jen
`breeder-service` (`breeders`). Projekce `verifiedBreeders` v `animal-service` nese jen jméno ze schválení,
bez e-mailu a stanice.

Požadavky: kontakt vždy z **aktuálního** profilu, nic nekopírovat do poptávky ani necachovat, autorizace
na jednom místě v backendu, použít existující komunikaci mezi službami a žádný nový veřejně dostupný
interní endpoint. Synchronní HTTP mezi službami projekt vědomě nemá (ADR-0007).

## Rozhodnutí

1. **Endpoint v animal-service:** `GET /inquiries/:inquiryId/contact` (veřejně `/api/animal/inquiries/{id}/contact`).
   Tady jsou všechna data pro autorizaci (odesílatel, vlastník zvířete, stav poptávky). Poptávku najde
   index `animals_offer_inquiry_id` bez ID nabídky. Autorizaci rozhoduje jen use case
   `getInquiryContact` s doménovou politikou `inquiryCounterparty`.
2. **Kontakt přes NATS request-reply:** animal-service pošle na `anico.dev.breeder.contact.get.v1`
   `{ schemaVersion: 1, breederId }` a čeká nejvýš 2 s. breeder-service odpovídá ve frontě
   `breeder-contacts` tak, že při každém dotazu načte dokument chovatele a vrátí
   `{ found: true, contact }` jen pro ověřeného chovatele, jinak `{ found: false }`. Core NATS (ne JetStream)
   dotaz ani odpověď neukládá. Odpověď jde jen do inboxu tazatele. Kontrakt je
   `packages/shared-schemas/src/breeder-contact.ts` a obě strany ho validují (strict).
3. **Stávající scoped účty:** nevznikají noví uživatelé ani secrets.
   - `animal-consumer` smí navíc publikovat jen `anico.dev.breeder.contact.get.v1`; odpovědi čte ve
     `_INBOX.animal-consumer.>`.
   - `breeder-publisher` smí navíc odebírat jen tento subject a díky `allow_responses: { max: 1, expires: 5s }`
     poslat jednu odpověď na inbox tazatele.
   - Ostatní účty se na kontakt zeptat nemohou a dotazy neodposlechnou. Ověřuje to
     `contracts/tests/breeder-contact-request.test.ts` se skutečným `nats-server`.
4. **Model poptávky:** UC-10 využívá model z US-08: uložený stav `InquiryRecordStatus` =
   `PENDING | APPROVED | REJECTED | EXPIRED` a `decidedAt` (nové poptávky `null`, starší pole nemají
   a čtou se jako `null`). Migrace není potřeba: chybí index i DB validátor. `APPROVED`/`REJECTED`
   zapíše až vyřízení poptávky (UC-09). Do té doby
   endpoint v provozu vrací 409 nebo 404.
5. **Selhání:** nedostupný broker, chybějící odpovídající instance nebo timeout → 503 `CONTACT_UNAVAILABLE`.
   Kontakt není cachovaný, proto při výpadku breeder-service není ani kopie. Ostatní API obou služeb
   na brokeru nezávisí. Bez credentials souboru je kontakt vždy 503 (lokální vývoj bez brokeru).

## Zamítnuté varianty

- **Rozšířit projekci `breeder.verified` o e-mail a stanici:** jde o kopii dat, což je proti požadavku.
  Změna profilu by se neprojevila bez nové události.
- **Interní HTTP endpoint v breeder-service:** nový mechanismus mezi službami, nový secret, síťové
  pravidlo a hlídání, aby ho gateway nesměrovala ven (`/api/breeder/*` je veřejná).
- **Endpoint v breeder-service:** autorizace by potřebovala poptávky z animal-service; problém by se jen
  obrátil.

## Důsledky

- Synchronní závislost animal → breeder platí jen pro tento endpoint. Výpadek znamená 503, ne starý kontakt.
- Oprávnění brokeru se mění v `infrastructure/src/dev-events.ts`. Před nasazením aplikací je nutné
  nasadit konfiguraci brokeru (`npm run deploy:dev-events -w @anico/infrastructure`). Změna jen přidává
  oprávnění, starší image s ní fungují.
- Osobní údaje procházejí privátní sítí brokeru. Do logů jdou jen texty a ID, nikdy jména ani e-maily.
- Odpovídání v breeder-service neovlivňuje její readiness. Odpojení řeší reconnect, nedostupný broker při
  startu i odmítnutý odběr (broker ještě bez nových oprávnění) opakovaný pokus s backoffem až 30 s, takže
  pozdější nasazení oprávnění nevyžaduje restart služby. Při ukončení instance responder nejdřív odhlásí odběr a odpoví na
  už přijaté dotazy, teprve pak zavře spojení. Když klient v animal-service reconnect definitivně vzdá
  (např. broker odmítne přihlášení), další dotaz otevře nové spojení.
