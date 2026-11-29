---
'@anico/animal-service': patch
'@anico/auth-service': patch
'@anico/breeder-service': patch
'@anico/frontend': patch
'@anico/shared-schemas': patch
---

Doplňuje testy nabídek a poptávek a odděluje jejich aplikační operace. Opakování po chybě stránkování znovu načte chybnou stránku. Stažení poškozeného souboru se přeruší, souběžné doplnění dokladu zůstane viditelné a e-mail z OIDC nad 254 znaků se k novému účtu neuloží; čtecí schémata identity a `user.registered` délku dál neomezují.

auth-service: limit požadavků lze nastavit přes `AUTH_RATE_LIMIT_PER_MINUTE` (výchozí 120, v produkci jen snížit).
