# @anico/auth-service

## 0.2.0

### Minor Changes

- e108238: Uživatel může v Můj účet požádat o smazání účtu a sedm dní žádost zrušit. Po lhůtě se účet
  nevratně uzavře a breeder-service i animal-service smažou jeho profil, žádost, zvířata, soubory,
  nabídky a poptávky. Provoz má inventuru a úklid osiřelých souborů a přehled největších dokumentů
  zvířat. V produkci je publisher událostí auth-service povinný.
- 6e9fac4: Přidává Swagger UI na `/docs` a OpenAPI JSON na `/openapi.json` mimo produkci pro auth-service a animal-service. Auth-service získává verzionovaný OpenAPI 3.1 kontrakt přihlášení, relací, správy účtů, lokálního vývoje a privátního ověřování gateway. Animal-service zpřístupňuje existující kontrakt zvířat, fotografií a dokladů. UI používá lokální assets a relativní adresy pro gateway prefixy; produkční konfigurace dokumentaci vypíná a ochrana obchodních endpointů se nemění.
- 5f77ec8: Add AniCo identity contracts, JWT verification middleware and an auth service with
  OIDC provider adapters, server-side sessions, role management and repeatable personal DB fixtures.

  Prepare isolated dev auth runtime secrets, three-image deployment, protected API gateway and Google sign-in UI.

- fe8e151: Backends report unexpected errors (5xx) and info+ Pino logs to GlitchTip when
  `SENTRY_DSN` is set; without it the Sentry SDK is not initialized. Events and
  forwarded logs carry no cookies, headers, request bodies, query strings, users or
  IP addresses; auth-service and animal-service send only the error type instead of
  the message. Pino redaction stays effective, and `/health` and `/ready` requests
  are no longer access-logged.
- 6b32a60: Testovací účty na devu: admin nebo owner založí účet bez Google/Microsoft identity
  (roli admin jen owner) a přepne do něj prohlížeč; vlastní relace zůstává a návrat ji
  obnoví. Zapíná `AUTH_TEST_ACCOUNTS_ENABLED=true`; služba s ním nenastartuje mimo
  `APP_ENV=dev` a origin `dev.anico.online`/lokální a IaC ho pro produkci odmítne. Po vypnutí
  testovací relace přestanou platit. Frontend má stránku `/testovaci-ucty` a lištu
  testovacího účtu s návratem. Session nese volitelné `canUseTestAccounts` a `testAccountActor`.
- 993bf4c: Share session, provider, connection, safe return path and login error contracts.
  Auth-service returns to a safe in-app `returnTo` after login and redirects failed
  callbacks to `/prihlaseni` or `/ucet` with a fixed error code; the local
  development bridge preserves both.

  Rebuild the frontend on Tailwind CSS, React Router and TanStack Query: dedicated
  login page, protected routes distinguishing 401/403/outage, account page,
  cache cleared on logout and the simulated breeder administration on its own URLs.

- e108238: Příprava na produkci. Backendy přecházejí na Mongoose 9 a sharp 0.35 s opravami bezpečnostních chyb.
  V `APP_ENV=prod` je povinný soubor s připnutými veřejnými klíči (`AUTH_JWKS_FILE`) a přihlášení k brokeru;
  služba bez nich nenastartuje. Opožděná oprava žádosti chovatele už nepřepíše novější kolo. Zaseknutá projekce
  ověření se hlásí jako chyba v logu. Zvíře s historií nabídek nad 12 MiB nepřijme další nabídku ani poptávku
  (507 `Animal offer history is full`), ostatní úpravy fungují dál. Odhlášení v prohlížeči ukončí i vývojovou
  relaci, kterou povolilo, a přihlášení přes Apple zneplatní předchozí relaci.

  Frontend po nasazení nové verze nabídne na chybové stránce opětovné načtení, výběr plemene na telefonu se otevře
  šipkou z klávesnice a náhledy zvířat ve výběru nabídky se načítají postupně.

### Patch Changes

- 6201819: Opravuje sdílený auth IP bucket za Traefikem explicitním allowlistem konkrétních proxy a tunnel adres. Nedůvěryhodné sockety ignorují forwarded hlavičky; limit 120/min, standardní IPv6 /56 a dosavadní výjimky zůstávají zachované. Dev předpis načítá allowlist vytvořený Ansible ze souboru při startu; změna vyžaduje schválený rollout, sama nic nenasazuje.
- 659b847: Po přihlášení přes Microsoft se místo e-mailu zobrazí jméno. Když token neobsahuje `given_name` ani
  `family_name`, zobrazí se celé jméno z `name` (`displayName` v `/session?include=displayName`; bez parametru se odpověď nemění); nedělí se
  a do žádosti o ověření se nepředvyplňuje. Účtu bez jména a příjmení se oba údaje doplní při dalším
  přihlášení, jakmile je poskytovatel pošle; už uložené se nepřepisují.
- 4c8cba0: Doplňuje testy nabídek a poptávek a odděluje jejich aplikační operace. Opakování po chybě stránkování znovu načte chybnou stránku. Stažení poškozeného souboru se přeruší, souběžné doplnění dokladu zůstane viditelné a e-mail z OIDC nad 254 znaků se k novému účtu neuloží; čtecí schémata identity a `user.registered` délku dál neomezují.

  auth-service: limit požadavků lze nastavit přes `AUTH_RATE_LIMIT_PER_MINUTE` (výchozí 120, v produkci jen snížit).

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
- Updated dependencies [1929080]
- Updated dependencies [48bf564]
- Updated dependencies [659b847]
- Updated dependencies [14ad327]
- Updated dependencies [4c8cba0]
- Updated dependencies [e108238]
- Updated dependencies [b44e89a]
- Updated dependencies [cd4847c]
- Updated dependencies [f6907bb]
- Updated dependencies [c69f880]
- Updated dependencies [5966be0]
- Updated dependencies [281d750]
- Updated dependencies [026f8d9]
- Updated dependencies [feb638d]
  - @anico/shared-schemas@0.2.0
  - @anico/auth@0.2.0
