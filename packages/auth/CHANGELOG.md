# @anico/auth

## 0.2.0

### Minor Changes

- 5f77ec8: Add AniCo identity contracts, JWT verification middleware and an auth service with
  OIDC provider adapters, server-side sessions, role management and repeatable personal DB fixtures.

  Prepare isolated dev auth runtime secrets, three-image deployment, protected API gateway and Google sign-in UI.

- e108238: Příprava na produkci. Backendy přecházejí na Mongoose 9 a sharp 0.35 s opravami bezpečnostních chyb.
  V `APP_ENV=prod` je povinný soubor s připnutými veřejnými klíči (`AUTH_JWKS_FILE`) a přihlášení k brokeru;
  služba bez nich nenastartuje. Opožděná oprava žádosti chovatele už nepřepíše novější kolo. Zaseknutá projekce
  ověření se hlásí jako chyba v logu. Zvíře s historií nabídek nad 12 MiB nepřijme další nabídku ani poptávku
  (507 `Animal offer history is full`), ostatní úpravy fungují dál. Odhlášení v prohlížeči ukončí i vývojovou
  relaci, kterou povolilo, a přihlášení přes Apple zneplatní předchozí relaci.

  Frontend po nasazení nové verze nabídne na chybové stránce opětovné načtení, výběr plemene na telefonu se otevře
  šipkou z klávesnice a náhledy zvířat ve výběru nabídky se načítají postupně.

### Patch Changes

- 1929080: Identity JWT verification limits token age to 30 s, matching the 30 s expiry issued by auth-service.
  The dev gateway no longer forwards the session cookie to business backends.
- Updated dependencies [e108238]
- Updated dependencies [b41f69d]
- Updated dependencies [1ecf567]
- Updated dependencies [42e2950]
- Updated dependencies [c680638]
- Updated dependencies [cd4847c]
- Updated dependencies [b466a50]
- Updated dependencies [4a7aa62]
- Updated dependencies [db44299]
- Updated dependencies [4a7aa62]
- Updated dependencies [5f77ec8]
- Updated dependencies [cd4847c]
- Updated dependencies [e4f4cd0]
- Updated dependencies [d8a5e8e]
- Updated dependencies [5306ca8]
- Updated dependencies [641f4d1]
- Updated dependencies [6b32a60]
- Updated dependencies [47b4a6d]
- Updated dependencies [993bf4c]
- Updated dependencies [48bf564]
- Updated dependencies [659b847]
- Updated dependencies [14ad327]
- Updated dependencies [4c8cba0]
- Updated dependencies [b44e89a]
- Updated dependencies [cd4847c]
- Updated dependencies [f6907bb]
- Updated dependencies [c69f880]
- Updated dependencies [5966be0]
- Updated dependencies [281d750]
- Updated dependencies [026f8d9]
- Updated dependencies [feb638d]
  - @anico/shared-schemas@0.2.0
