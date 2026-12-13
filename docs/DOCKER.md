# Lokální Docker: volitelná alternativa

**`tvoje-service` je zástupný název: všude ho nahraď svou existující službou**
(například `animal-service`, workspace `@anico/animal-service`). Název DB a API prefix
také přizpůsob své službě; `tvoje-service` používá v příkladech `anico_tvoje_*` a `/api/tvoje`.

Pro běžný vývoj používej [tři vývojové režimy](MANUAL-PRO-VYVOJARE.md).
Docker používej, pokud chceš vlastní místní MongoDB nebo ověřit celé images.
Všechny příkazy níže jsou z kořene repozitáře a vyžadují spuštěný Docker s Compose.

## A. Hot reload + místní MongoDB

Připrav projekt a spusť místní DB i vlastní backend:

```bash
npm run setup
docker compose -f infrastructure/compose.yaml up -d
npm run dev -w @anico/tvoje-service
```

`setup` vytvoří jen chybějící `.env` z veřejných příkladů. Existující
`apps/tvoje-service/.env` musí obsahovat URI místní DB
`mongodb://127.0.0.1:27017/anico_tvoje_local`; `setup` jej nepřepisuje.
Port backendu vezmi z `apps/tvoje-service/.env.example`; MongoDB je pouze lokálně na 27017.

Chceš proti tomuto backendu testovat i UI? V druhém terminálu nastav lokální
výjimku pro API své služby. macOS/zsh nebo Linux:

```bash
ANICO_API_MODE=hybrid ANICO_DEV_SERVICE=tvoje-service npm run dev:frontend
```

Windows PowerShell:

```powershell
$env:ANICO_API_MODE = 'hybrid'
$env:ANICO_DEV_SERVICE = 'tvoje-service'
npm run dev:frontend
```

UI bude na portu 5173; `/api/tvoje/*` míří na místní backend a ostatní
`/api/*` na týmový dev přes Cloudflare přihlášení. Samotný `dev:frontend` bez
této výjimky používá společné dev API. `dev:backend` a `dev:fullstack` otevírají
vzdálenou osobní DB, proto je v tomto postupu nepoužívej.
Po ukončení tohoto běhu v PowerShellu odstraň výjimku:

```powershell
Remove-Item Env:ANICO_API_MODE, Env:ANICO_DEV_SERVICE
```

Aplikace ukonči Ctrl+C, databázi se zachováním dat zastav:

```bash
docker compose -f infrastructure/compose.yaml stop
```

## B. Frontend v produkčním kontejneru

Tento Compose soubor spouští MongoDB a frontend (Nginx se statickým buildem); backend neobsahuje.
Svou službu do této sestavy přidáš úpravou Compose; samotné vygenerování služby ji nepřidá.

```bash
docker compose -p anico-local -f infrastructure/compose.app.yaml up --build -d --wait
curl http://127.0.0.1:8080/health
```

Frontend: http://127.0.0.1:8080. MongoDB v této sestavě nemá veřejný port.
Sestava nemá API reverse proxy. Pro společné testování UI a lokálního backendu
použij variantu A. Cloudové `/api` routování zajišťuje Traefik zvlášť.

```bash
docker compose -p anico-local -f infrastructure/compose.app.yaml logs -f
docker compose -p anico-local -f infrastructure/compose.app.yaml down
```

`down` zachová data. **Nepřidávej `-v` / `--volumes`, pokud je chceš zachovat.**
Oba lokální Compose soubory používají vývojovou DB bez autentizace; na VPS je nenasazuj.
Alternativní port na macOS/Linuxu: prefix `ANICO_FRONTEND_PORT=8081` před Compose příkazem.
V PowerShellu nastav odpovídající `$env:ANICO_FRONTEND_PORT`.

## Kontroly a build jedné služby

```bash
npm run containers:check
docker build -f apps/tvoje-service/Dockerfile -t anico/tvoje-service:local .
docker build -f apps/frontend/Dockerfile -t anico/frontend:local .
```

Build context je vždy kořen monorepa. `containers:check` vytváří a uklidí vlastní testovací
projekt a volume (běžná data nepoužívá) a ke sestavě B přidá auth-service a Traefik ForwardAuth
(`compose.auth-smoke.yaml`). U auth ověří non-root/read-only běh, image bez zdrojů, dev nástrojů
a `.env`, aplikované migrace, odmítnutí `db:reset` mimo osobní DB, čisté ukončení po SIGTERM,
`/ready` 503 po zastavení MongoDB a návrat na 200 a ForwardAuth; u frontendu build context,
SPA fallback, cache hlavičky a `nosniff`. Stejné kontroly běží v CI na amd64 i arm64.

Runtime `breeder-service` ověřuje samostatně `bash scripts/check-breeder-container.sh` (CI job `containers`):
image bez zdrojů a dev nástrojů, non-root a read-only, dočasná MongoDB na interní síti bez publikovaných portů,
migrace při startu, `/ready` 200, 401 bez identity, `/docs` a `/openapi.json` mimo produkci, odmítnutí `db:reset`
mimo osobní databázi a čisté ukončení po SIGTERM.

Runtime `animal-service` obdobně ověřuje `bash scripts/check-animal-container.sh`: image bez zdrojů
a cizích služeb, přibalené číselníky plemen, non-root a read-only, migrace při startu, `/ready` 200,
401 bez identity, odmítnutí `db:reset` mimo osobní databázi a čisté ukončení po SIGTERM.

Backend běží jako non-root Node s produkčními závislostmi, frontend jako Nginx
s Vite bundlem. Produkční instalace backendu vidí jen manifesty vlastní služby,
`shared-schemas` a `auth`; manifesty frontendu a infrastruktury by jinak mohly do image
propašovat sdílené vývojové balíčky (např. TypeScript). Kontrolní skripty to u
každé backendové image ověřují. Dockerfiles používají připnuté base images; `.env` a IaC state
do build contextu nepatří. Backend `/health` ověřuje HTTP, `/ready` také spojení k DB.
Healthcheck sám nezdravý kontejner nerestartuje; restart policy řeší ukončený proces.

Lokální/testovací MongoDB používá explicitní per-thread allocator kvůli kompatibilitě
s kernelem. Není to doporučení pro produkční ladění. [Serverová DB](../infrastructure/DEV-DATABASE.md).
Cloudové nasazení a `/api` routování: [nasazování](NASAZOVANI.md).
