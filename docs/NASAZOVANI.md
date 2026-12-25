# Kde aplikace běží a jak se tam dostane

| Prostředí      | Adresa                                 | Přístup                                         | Stav                      |
| -------------- | -------------------------------------- | ----------------------------------------------- | ------------------------- |
| Lokální vývoj  | `127.0.0.1:5173`; backend podle služby | Tvůj počítač                                    | Tři vývojové režimy       |
| Týmový dev     | `https://dev.anico.online`             | GitHub Access; aplikační login Google/Microsoft | Frontend + čtyři backendy |
| Správa Coolify | `https://admin.anico.online`           | Schválený GitHub účet a Coolify role            | Běží                      |
| Produkce       | `https://anico.online`                 | Má být veřejná                                  | Připravená, nenasazená    |

**Workflow automatického dev nasazení je součástí CI.** Spouští se po pushi do
`dev`, jen pokud projdou povinné kontroly a publikování images. Produkce se
nasazuje jen ručně workflow **Deploy production** z `main` a po schválení. Součástí publikování je
sken images; opravitelná zranitelnost HIGH/CRITICAL release zastaví. Červené CI
ponechá předchozí release; samotné publikování image do GHCR není nasazení.

## Vývojář

PR do `dev` → CI a code owner review → merge → build/publish images → dev deployment.
V Coolify nemusíš zakládat projekt, nastavovat domény ani ručně měnit proměnné.
Týmový dev používá společnou DB. Lokální `dev:frontend` volá jeho API;
`dev:backend -- --service animal` používá osobní DB. `dev:fullstack -- --service animal`
přepne jen animal API na lokální službu s osobní DB, ostatní API zůstanou na devu.
Jméno služby a její lokální port určuje workspace; `--service` je povinný.
[Lokální přihlášení](LOKALNI-PRIHLASENI.md), odpovídající auth-service i gateway jsou nasazené a ověřené. Při obnově musí zůstat kompatibilní verze klienta, serveru a gateway.
GitHub Access řeší týmový vstup, nikoli oprávnění uživatele k chráněnému API.

## Co spravujeme

| Nástroj              | Co dělá                                             |
| -------------------- | --------------------------------------------------- |
| GitHub Actions       | Kontroly, build, publish a automatické dev nasazení |
| GHCR                 | Uchovává frontend/backend images pro amd64 a arm64  |
| Coolify              | Spouští ověřené images jako dev službu              |
| Cloudflare + Traefik | HTTPS, GitHub Access a směrování `/` / `/api`       |
| Pulumi + Ansible     | Obnovitelný předpis cloudu a serveru                |

Images jsou veřejné `ghcr.io/geo-cube/anico-frontend`,
`ghcr.io/geo-cube/anico-auth-service`, `ghcr.io/geo-cube/anico-animal-service` a
`ghcr.io/geo-cube/anico-breeder-service`. Nasazujeme digesty z CI artifactů
`image-reference-SLUZBA-COMMIT`, všechny ze stejného commitu. Secrets se do images nedávají.
Nasazená sestava obsahuje frontend a backendy auth, animal (`/api/animal`) a breeder
(`/api/breeder`). Google i Microsoft login/logout
jsou ověřené. Volitelné propojení účtů je nasazené; vlastník své účty ponechává oddělené.
Postupy jsou v [auth návodu](AUTENTIZACE.md), přehled v [aktuálním stavu](STAV-PROJEKTU.md). Novou
mikroservisu generátor automaticky nepřidá do publish ani nasazení; správce musí
doplnit image, runtime proměnné, DB účet a API routu. Prefix `/api/NAZEV_SLUZBY`
potřebuje odpovídající cloudové routování; neznámé `/api/...` vrací 404.

**Pouze správce:** [nastavení devu a rollback](DEV-NASAZENI.md),
[obnova infrastruktury](../infrastructure/RECOVERY.md).
[Zavedení a provoz produkce](PRODUKCE.md); monitoring a zálohy: [zbývající práce](../infrastructure/NEXT-STEPS.md).
