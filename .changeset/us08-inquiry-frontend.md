---
'@anico/frontend': minor
---

Moje poptávky (US-08) ve frontendu: `/moje-poptavky` se záložkami Přijaté a Odeslané
čte `GET /inquiries/received|sent` s kurzorovým stránkováním (**Načíst další**); počet
čekajících přijatých bere z `pendingCount`, důvod vypršení z `expiredReason`. Vypršelé
uložené pořadí odeslaných (409) načte seznam znovu od první stránky. Detail
`/moje-poptavky/prijate|odeslane/:inquiryId` čte příslušný endpoint; cizí či neexistující
poptávka je „není dostupná“. Potvrzení UC-07 rozhodnuté poptávky (409) přesměruje na
detail odeslané poptávky.
