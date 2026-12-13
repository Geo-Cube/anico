# Kde má být nový kód

| Složka                    | Odpovědnost                                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `apps/frontend`           | React UI, TypeScript, Vite                                                                                                  |
| `apps/auth-service`       | OIDC přihlášení, účty, relace a role                                                                                        |
| `apps/animal-service`     | Zvířata a fotografie UC-02, doklady UC-03, nabídky US-04–US-06, poptávky UC-07 a kontakt UC-10                              |
| `apps/breeder-service`    | Backend UC-01: profil a ověření chovatele; nasazený na devu, napojená UI administrace; odpovídá na dotaz na kontakt (UC-10) |
| `packages/auth`           | Ověření aplikační identity v backendových službách                                                                          |
| `apps/tvoje-service`      | Tvoje samostatná Express mikroservisa, Mongoose, Pino                                                                       |
| `packages/shared-schemas` | Zod schémata a odvozené typy pro API                                                                                        |
| `infrastructure`          | Cloud, server a nasazování; není aplikační doména                                                                           |

`tvoje-service` je zástupný název vlastní služby; nové mikroservisy vytvářej
samostatně v `apps/` generátorem. `breeder-service` je samostatná doménová služba.
Přihlášení dál zajišťuje sdílená `auth-service`; backend UC-01 ověřuje JWT přes
`@anico/auth` a používá ověřené `req.auth.userId`. Dokončení onboardingového profilu
zatím nemá vlastní endpoint. Notifikátor rozhodnutí je pouze vývojový log, e-maily nedoručuje.

Ověření chovatele pro UC-02/UC-03 se neověřuje synchronním HTTP voláním mezi službami.
Breeder ukládá schválení a outbox událost `breeder.verified` atomicky do dokumentu chovatele;
publisher ji doručuje do NATS JetStream. Animal durable pull consumer plní vlastní kolekci
`verifiedBreeders`, kterou API čte podle `req.auth.userId`. Bez identity vrací 401, bez projekce
403 (i během několikasekundového zpoždění po schválení), při chybě čtení DB 503.
Výpadek brokeru nepřeruší používání uložené projekce. Kontrakt události je v
`packages/shared-schemas/src/breeder-verification.ts`; doručování, backfill a provoz popisuje
[ADR-0007](adr/0007-projekce-overenych-chovatelu-pres-nats.md).

Jedinou synchronní výjimkou je kontakt protistrany schválené poptávky (UC-10). animal-service rozhodne
o oprávnění a pak se přes NATS request-reply (`anico.dev.breeder.contact.get.v1`) zeptá breeder-service
na aktuální jméno, e-mail a název stanice. Nic se neukládá ani necachuje, nový HTTP endpoint mezi
službami nevzniká a při výpadku breeder-service vrací kontakt 503
([ADR-0010](adr/0010-kontakt-protistrany-pres-nats-request-reply.md)).

Npm workspaces propojí balíčky, Turborepo řídí pořadí buildů.
Všichni používáme jeden kořenový `package-lock.json`.

Novou mikroservisu s vlastním doménovým modulem založí `npm run service:new -- --args animal`.
Postup a hranice automatizace: [vytvoření služby](NOVA-SLUZBA.md).

## Backend: jedna funkce, jeden doménový modul

Nová šablona má následující rozdělení; `DOMENA` se odvodí z názvu služby:

```text
src/
  health/                   # technické health/readiness endpointy nové šablony
  server.ts                 # spojí DB, logger a adaptéry; spustí HTTP server
  app.ts                    # vytvoří Express aplikaci bez listen
  modules/DOMENA/
    domain/                 # doménové typy a repository port
    application/            # use cases a pravidla
    infrastructure/         # Mongoose implementace přístupu k datům
    http/                   # routy, Zod validace a HTTP odpovědi
tests/unit/
tests/integration/
```

Šablona pro nové služby odděluje technické health routy do `health/`. Propojení generovaných
doménových modulů je v `src/modules/index.ts`.

Doména a use cases nezávisí na Expressu, MongoDB ani Zodu. `server.ts`
vloží konkrétní implementaci repository. HTTP adaptér validuje vstup a volá use case;
DB adaptér řeší persistenci. Návrh přejmenování na `abl`/`dao` zatím není schválený.

V `animal-service` sdílí moduly zvířat, dokladů a nabídek kolekci přes `src/database/animal-model.ts`
(ADR-0005, ADR-0008), nikoli přes import cizího repozitáře. Testy nabídek mají samostatné
`tests/unit/` (doména a aplikační operace), `tests/http/` (skutečné HTTP a MongoDB),
`tests/integration/` (úložiště a migrace) a `tests/support/` (sdílené přípravky).

Novou doménovou funkci přidej do odpovídajícího modulu, nikoli do globálního
adresáře všech controllerů. Další modul vytvoří `npm run module:new -- --args animal feeding`.
Frontendové funkce patří do `apps/frontend/src/features/`; kostru připraví
`npm run feature:new -- --args animal-list`.
Nová mikroservisa v `apps/` potřebuje také vlastní
image, nasazení, API routu, vlastní databázi a omezený účet; samotná složka nestačí.

## Frontend: struktura

```text
apps/frontend/src/
  main.tsx            # QueryClient + router
  styles.css          # vstup Tailwindu, barevné tokeny a globální styly
  app/                # routes.tsx, AppLayout (hlavička), query-client.ts
  features/
    auth/             # přihlašovací stránka, relace, guardy, účet, UserMenu
    profile/          # ProfileGate – místo pro kontrolu dokončení profilu
    dashboard/        # úvodní přehled
    breeders/         # UC-01: administrace ověření chovatelů; skutečné breeder API
    animals/          # UC-02: seznam, profil, fotografie; skutečné animal API
  shared/
    lib/http.ts       # apiRequest/apiBlob: same-origin, CSRF, Zod, rozlišení 401/403/výpadku
    ui/               # Button, Card, Alert, StatePanel, Logo
```

Stack: React Router (routy a URL), TanStack Query (serverová data a relace),
Tailwind CSS v4 se sémantickými tokeny (`bg-primary`, `text-muted-foreground`, …)
podle minimalistického návrhu z v0. Alias `@/` ukazuje do `src/`.

- Jen 401 vede na `/prihlaseni` s bezpečným `returnTo`. 403 se zobrazí na místě jako
  nedostatečné oprávnění, výpadek sítě nebo 5xx nabídne opakování bez přesměrování.
- 401 z libovolného API, odhlášení i změna účtu smažou z cache data předchozího
  uživatele. Časovač v prohlížeči jen ověří relaci znovu u serveru; vypršení vynucuje server.
- Kontrola role je pouze na routách `/administrace/*` a slouží UX; backend ji ověřuje vždy.
  Úvodní stránku role neurčují.

## Sdílené kontrakty

Zod schémata upravuj v `@anico/shared-schemas`, typy odvozuj přes `z.infer`.
Nekopíruj stejné schéma do UI i backendu. Balíček exportuje sestavené `dist`;
`dev:frontend` používá společné dev API. `dev:backend -- --service animal`
spustí vlastní backend s osobní DB; `dev:fullstack -- --service animal` k němu
připojí UI a ostatní API ponechá na společném devu. Příkazy sestaví sdílené
závislosti a sledují jejich změny.
Číselníky plemen: [použití a stabilní ID](../packages/shared-schemas/catalogs/README.md).

Frontend má nasazené přihlášení Google/Microsoft a práci s relací. Správa zvířat UC-02
na `/zvirata`, `/zvirata/nove`, `/zvirata/:animalId` a `/zvirata/:animalId/upravit`
volá skutečné `/api/animal` (Zod odpovědi, kurzorové stránkování, JSON/multipart
profilu a fotografií jedním zápisem, CSRF, ověření chovatele a nevratné smazání).
Administrace chovatelů na `/administrace/chovatele` volá breeder API (`/api/breeder/verification-requests`).
Auth backend, kontrakt identity a gateway jsou nasazené na devu;
Google i Microsoft login/logout jsou uživatelsky ověřené. Volitelné propojení účtů je nasazené,
vlastník ponechává své účty oddělené. [Lokální přihlášení](LOKALNI-PRIHLASENI.md) je také
nasazené a ověřené pro Google/Microsoft, lokální i sdílené API a logout. Apple a produkce jsou odložené. [Postup a aktuální stav](AUTENTIZACE.md).
Cloudflare GitHub přístup chrání týmové prostředí; nenahrazuje budoucí login uživatelů AniCo.

## Co testovat

- Unit: use case s náhradním repository, bez databáze.
- Integrace: Supertest + skutečná dočasná MongoDB přes `mongodb-memory-server`;
  spouštěj ji `startTestMongo(new MongoMemoryServer())` ze `scripts/start-test-mongo.mjs`
  (opakuje start, když souběžný proces obsadí zvolený port).
- Frontend: Vitest + Testing Library + MSW v `apps/frontend/tests/` pro chování
  uživatele (přihlášení, relace, role, odhlášení, seznam a CRUD zvířat včetně fotografií); typecheck, build a kontrola v prohlížeči.

Vitest používá V8 coverage s limity 80/80/80/75 v `apps/*/vitest.config.ts` (backendy
i React aplikace). Vstupní body spouštěné jen jako proces (`server.ts`, `database/cli.ts`,
`owner.ts`) se neměří. Příkazy: [tahák](PRIKAZY.md).
