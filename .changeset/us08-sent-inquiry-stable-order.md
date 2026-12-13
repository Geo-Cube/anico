---
'@anico/animal-service': patch
'@anico/shared-schemas': patch
---

Stránkování odeslaných poptávek (`GET /inquiries/sent`) drží rozdělení na čekající
a ostatní k okamžiku první stránky. Poptávka, jejíž nabídka během procházení vyprší
nebo je stažena, nebo která je mezitím rozhodnuta, se už neobjeví na dvou stránkách.
Kurzor seznamů poptávek má nový formát; dřívější kurzory vrací `400`.
