---
'@anico/frontend': minor
---

Vyhledávání nabídek (UC-05) čte `GET /api/animal/offers` (`OfferListSchema`) místo ukázkových dat: filtry
Druh, Plemeno, Kraj a Pohlaví ze sdílených katalogů platí po „Vyhledat“ a drží se v URL, další stránka přes
`nextCursor`, prázdný výsledek a chyba s opakováním. Karta otevře detail nabídky (US-06) se stejnými filtry
a „Zpět na nabídky“ v detailu, formuláři i potvrzení poptávky vrátí výsledky se zachovanými filtry.
