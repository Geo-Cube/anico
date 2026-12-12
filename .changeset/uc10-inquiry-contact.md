---
'@anico/shared-schemas': minor
'@anico/animal-service': minor
'@anico/breeder-service': minor
'@anico/frontend': patch
---

UC-10: účastník schválené poptávky si přečte kontakt protistrany přes
`GET /inquiries/:inquiryId/contact` (animal-service). Odesílatel dostane kontakt vlastníka
nabídky (`OFFER_OWNER`), vlastník kontakt odesílatele (`REQUESTER`). Odpověď obsahuje jen
jméno, příjmení, e-mail a název stanice a vždy `Cache-Control: no-store`. Neexistující i cizí
poptávka vrací stejnou 404, neschválená poptávka 409 jen se stavem. Kontakt se čte z aktuálního
profilu v breeder-service dotazem přes NATS (`anico.dev.breeder.contact.get.v1`, ADR-0010),
nic se nekopíruje ani necachuje. Stav poptávky nově zahrnuje `APPROVED` a `REJECTED`
(zapisuje je až US-08) a poptávka nese `decidedAt`. Frontend má pro nové stavy jen popisky.
