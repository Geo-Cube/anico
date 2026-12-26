---
'@anico/auth': minor
'@anico/auth-service': minor
'@anico/breeder-service': minor
'@anico/animal-service': minor
'@anico/frontend': patch
---

Příprava na produkci. Backendy přecházejí na Mongoose 9 a sharp 0.35 s opravami bezpečnostních chyb.
V `APP_ENV=prod` je povinný soubor s připnutými veřejnými klíči (`AUTH_JWKS_FILE`) a přihlášení k brokeru;
služba bez nich nenastartuje. Opožděná oprava žádosti chovatele už nepřepíše novější kolo. Zaseknutá projekce
ověření se hlásí jako chyba v logu. Zvíře s historií nabídek nad 12 MiB nepřijme další nabídku ani poptávku
(507 `Animal offer history is full`), ostatní úpravy fungují dál. Odhlášení v prohlížeči ukončí i vývojovou
relaci, kterou povolilo, a přihlášení přes Apple zneplatní předchozí relaci.

Frontend po nasazení nové verze nabídne na chybové stránce opětovné načtení, výběr plemene na telefonu se otevře
šipkou z klávesnice a náhledy zvířat ve výběru nabídky se načítají postupně.
