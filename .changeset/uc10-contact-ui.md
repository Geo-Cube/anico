---
'@anico/frontend': minor
---

Kontakt protistrany schválené poptávky (UC-10): stránka
`/moje-poptavky/:inquiryId/kontakt` načte `GET /inquiries/:inquiryId/contact`
a ukáže jméno, e-mail a stanici protistrany s kopírováním e-mailu a odkazem
`mailto:`. Detail schválené přijaté i odeslané poptávky na ni odkazuje tlačítkem
„Zobrazit kontakt“. Odpověď 409 zobrazí jen aktuální stav poptávky
(`InquiryRecordStatusSchema`), 400 a 404 nedostupnou poptávku. Kontakt a akce
se při každém otevření ukážou až po načtení aktuálních údajů, nikdy z cache.
