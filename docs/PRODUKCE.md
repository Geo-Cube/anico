# Správce: zavedení produkce

Produkce `anico.online` běží na stejném VPS jako dev, ale odděleně. **Kroky 1 až 7 jsou od 26. 12. 2026
hotové.** Veřejnou adresu zapíná krok 10. Provoz je dočasný do 9. 1. 2027 a bez záloh; pak se produkce
i s daty smaže. Všechny kroky níže mění živý provoz; dělá je jen správce z kořene
repozitáře a každý až po úspěchu předchozího.

## Co je oddělené a co společné

| Část         | Produkce                                                                                            |
| ------------ | --------------------------------------------------------------------------------------------------- |
| Databáze     | Vlastní kontejner a volume `anico-prod-mongodb`, vlastní účty auth/breeder/animal, žádný tunel ven  |
| Zprávy       | Vlastní NATS `anico-prod-events`, vlastní volume a hesla                                            |
| Sítě         | `anico-prod-app`, `anico-prod-data`, `anico-prod-events`, `anico-prod-gateway` (jen Traefik a auth) |
| Secrets      | `/srv/anico/prod/…`; vlastní podpisový klíč, gateway klíč a OIDC credentials                        |
| Identita     | Issuer `https://anico.online/api/auth`, audience `anico-api-prod`                                   |
| Nasazování   | Vlastní Coolify služba `anico-prod-applications`, vlastní token a adresa `deploy-prod.anico.online` |
| **Společné** | VPS, Docker, Traefik, Cloudflare Tunnel, Coolify, monitoring                                        |

Vývojové přihlášení, testovací účty, dokumentace API ani veřejná JWKS routa v produkci nejsou.
Názvy subjectů v NATS (`anico.dev.…`) jsou stejné záměrně: jsou součástí kontraktu zpráv, brokery jsou oddělené.

Příkazy mají stejný tvar jako na devu. Produkci určuje vždy výslovný přepínač:
skripty `--environment prod`, Ansible `--extra-vars anico_target=prod`. Bez něj se mění dev.

## Než začneš

- [ ] Rozhodnutí o zálohách. **Produkce zatím žádné nemá** a tento postup je nezavádí.
- [ ] Zelené CI. Sken images v `publish-images.yml` zastaví release s opravitelnou zranitelností HIGH/CRITICAL.
- [ ] VPN pro SSH, Pulumi state a passphrase ([předpoklady](../infrastructure/README.md#než-použiješ-iac)).
- [ ] Změřený VPS (`ssh anico-server python3 - < infrastructure/scripts/measure-resources.py`).
      Limity v `infrastructure/resource-limits.json` vycházejí z měření devu 25. 12. 2026, viz [kapacita](#kapacita).

## 1. Dev na nové verzi gateway

Release po této změně vyžaduje gateway verze 5. Dokud ji správce nenainstaluje, automatický dev deploy
skončí chybou `Auth gateway runtime is not ready` a dosavadní verze běží dál.

```bash
(cd infrastructure/ansible && ansible-playbook environments.yml)   # síť anico-prod-gateway
npm run deploy:coolify -w @anico/infrastructure                    # Traefik v produkčních sítích
npm run deploy:dev-database -w @anico/infrastructure               # limity paměti a CPU
npm run deploy:dev-events -w @anico/infrastructure                 # stream mazání účtů, expirace
npm run deploy:dev-auth -w @anico/infrastructure                   # gateway 5, adresy proxy
```

Potom v GitHubu znovu spusť neúspěšný job `deploy-dev`. Dopady:

- Databáze, broker i Traefik se restartují; dev i administrace mají krátký výpadek.
- `deploy:coolify` může Traefiku změnit adresy. Proto po něm vždy spusť `deploy:dev-auth`
  (a po zavedení produkce i jeho `prod` variantu) a restartuj auth-service, jinak nebude proxy důvěřovat.
- Stávající streamy dostanou expiraci. **Zprávy starší než 21 dní se z dev brokeru smažou.**

## 2. OIDC registrace

Vytvoř **nové** klienty; dev klienty skript odmítne.

| Poskytovatel    | Nastavení                                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Google Cloud    | OAuth client typu Web application, redirect URI `https://anico.online/api/auth/login/google/callback`; consent screen přepni z Testing na In production            |
| Microsoft Entra | App registration pro školní/pracovní i osobní účty, platforma **Web**, redirect URI `https://anico.online/api/auth/login/microsoft/callback`; vytvoř client secret |

Zapiš si konec platnosti Microsoft client secretu; po něm přihlášení přestane fungovat.

## 3. Šifrované secrets

OIDC údaje zkopíruj do schránky jako čtyři řádky `GOOGLE_CLIENT_ID=…`, `GOOGLE_CLIENT_SECRET=…`,
`MICROSOFT_CLIENT_ID=…`, `MICROSOFT_CLIENT_SECRET=…`. Skript je čte jen ze stdin.

```bash
pbpaste | npm run init:dev-auth -w @anico/infrastructure -- --environment prod --providers-stdin
npm run init:dev-database -w @anico/infrastructure -- --environment prod
npm run init:dev-events -w @anico/infrastructure -- --environment prod
npm run pulumi -w @anico/infrastructure -- config set prodDeploymentApiEnabled true --stack shared
npm run pulumi -w @anico/infrastructure -- config set prodDeploymentEnabled true --stack shared
```

Opakované spuštění hesla i klíče zachová. Potom schránku vymaž.

## 4. Cloudflare: strojový vstup pro nasazení

Proveď [build → plán → apply](../infrastructure/README.md#změna-cloudu-vždy-build--plán--apply).
Plán smí přidat jen `anico-prod-deploy-token`, `anico-prod-deploy-access`, `anico-dns-prod-deploy`
a upravit `anico-tunnel-routing`. **Nesmí obsahovat `anico-dns-production`.**

## 5. Databáze a broker

```bash
npm run deploy:dev-database -w @anico/infrastructure -- --extra-vars anico_target=prod
npm run deploy:dev-events -w @anico/infrastructure -- --extra-vars anico_target=prod
```

## 6. První release

Po PR `dev` → `main` a zeleném CI na `main` stáhni artefakty té revize a zaregistruj je:

```bash
sha=$(git ls-remote origin refs/heads/main | cut -f1)
run=$(gh run list --workflow ci.yml --branch main --event push --commit "$sha" --status success --json databaseId --jq '.[0].databaseId')
dir=$(mktemp -d)
for s in frontend auth-service animal-service breeder-service; do
  gh run download "$run" --name "image-reference-$s-$sha" --dir "$dir/$s"
done
npm run init:dev-auth -w @anico/infrastructure -- --environment prod --release-directory "$dir" --revision "$sha"
```

Tím se obrazy jen zaregistrují, nic se nespustí.

## 7. Klíče, gateway a start

```bash
npm run deploy:dev-auth -w @anico/infrastructure -- --extra-vars anico_target=prod
npm run configure:dev-deployment -w @anico/infrastructure -- --extra-vars '{"anico_target":"prod","anico_deploy_start":true}'
```

Pořadí dodrž: bez souboru `trusted-proxy-cidrs` z prvního příkazu založení služby v Coolify skončí chybou.
Druhý příkaz založí službu v Coolify, spustí aplikace a ověří je přímo na VPS přes Traefik: shodnou revizi, zdraví, sítě, limity,
nepřítomnost vývojových funkcí a odmítnutí API bez přihlášení. Po úspěchu zapíše seznam povinných
kontejnerů pro watchdog. Zvenku je `https://anico.online` pořád nedostupné.

## 8. GitHub environment `prod`

V GitHubu Settings → Environments založ `prod` **ručně**:

1. Required reviewers: alespoň jeden správce; zapni Prevent self-review, pokud je vás víc.
2. Deployment branches: Selected branches and tags, pouze `main`.
3. Allow administrators to bypass vypni.

Potom doplň secrets a identitu služby. Skript ochranu jen kontroluje, nikdy ji nemění:

```bash
npm run configure:dev-ci -w @anico/infrastructure -- --environment prod
```

Další verze se nasazují jen workflow **Deploy production** (Actions → Run workflow, větev `main`) a schválením.
Nasadí čtyři images jedné revize z úspěšného CI na `main` a čeká na jejich zdraví. Skončí chybou, když se
`main` během čekání na schválení posune nebo artefakty chybějí (platí 30 dní). Vyzkoušej ho před otevřením.

## 9. Monitoring a kapacita

```bash
npm run deploy:monitoring -w @anico/infrastructure
ssh anico-server python3 - < infrastructure/scripts/measure-resources.py
```

První příkaz nainstaluje novou verzi watchdogu; od té chvíle hlásí každý zastavený, nezdravý nebo chybějící produkční kontejner. Během nasazení
nové verze může přijít krátké falešné upozornění.

## 10. Veřejné otevření

Samostatné rozhodnutí a samostatný PR: v `infrastructure/access.json` změň `publish.production` na `true`.
Těsně před apply smaž v Cloudflare DNS starý ručně založený záznam **A** pro `anico.online` (míří přímo na VPS,
Pulumi ho nespravuje); vedle něj Cloudflare nový CNAME odmítne. Ostatní záznamy nech.
Po merge proveď build → plán → apply. Plán smí přidat `anico-dns-production` a upravit
`anico-tunnel-routing`; nad `anico.online` nesmí vzniknout Access aplikace.

Zpětné vypnutí je stejná změna opačně. DNS záznam je v Pulumi chráněný, takže plán jeho smazání odmítne:
nejdřív ho po kontrole uvolni přes `npm run pulumi -w @anico/infrastructure -- state unprotect URN --stack shared`
(URN ukáže plán) a plán vytvoř znovu.

## 11. Po otevření

1. Ověř přihlášení a odhlášení přes Google i Microsoft. Dřív to nejde, poskytovatel se vrací na veřejnou adresu.
2. Jmenuj prvního vlastníka. UUID najde přihlášený uživatel v odpovědi `/api/auth/session`,
   název kontejneru je v `/srv/anico/prod/applications/required-containers`:

   ```bash
   docker exec auth-UUID_SLUZBY node apps/auth-service/dist/owner.js --user UUID --confirm UUID
   ```

3. Zapni kontrolu zvenku: Settings → Variables → Actions, repo proměnná `PROD_HEALTH_ORIGIN` =
   `https://anico.online`. Workflow **External health** pak každých 15 minut ověří web a API. GitHub plán není
   přesný a u veřejného repozitáře ho po 60 dnech bez aktivity vypne; rychlejší hlídání dělá watchdog.

## Provozní pravidla

### Osiřelé soubory uklízej každý týden

Lhůta 30 dní pro smazání účtu platí, jen když správce v obou službách aspoň jednou týdně spustí inventuru a úklid
([příkazy](OSOBNI-UDAJE.md)). Automaticky se nespouští.

### animal-service nesmí stát déle než 21 dní

Zprávy s osobními údaji (registrace, ověření chovatele) broker po **21 dnech** maže. Po žádosti o smazání účtu
běží 7 dní ochranná lhůta, ve které ještě mohou vzniknout; dohromady 28 dní se vejde do slíbených 30.
Důsledek: když animal-service nebo její odběr stojí déle než 21 dní, nepromítnuté ověření se z brokeru
**ztratí** a schválený chovatel nebude moci zakládat zvířata. Události o smazání účtu (`ANICO_USER_DELETIONS`,
jen `userId`) platí 30 dní; po delším výpadku breeder-service nebo animal-service je nutné smazání dohledat ručně.

### Rotace podpisového klíče

Backendy čtou veřejné klíče ze souboru jen při startu. Nový klíč proto musí znát dřív, než jím auth-service
začne podepisovat, a starý ještě chvíli potom. `deploy` níže znamená
`npm run deploy:dev-auth -w @anico/infrastructure -- --extra-vars anico_target=prod`, `init` znamená
`npm run init:dev-auth -w @anico/infrastructure -- --environment prod --rotate-signing-key`.

| Krok | Příkazy                       | Restartuj v Coolify | Veřejná sada po kroku |
| ---- | ----------------------------- | ------------------- | --------------------- |
| 1    | `init prepare`, pak `deploy`  | animal, breeder     | starý + nový          |
| 2    | `init activate`, pak `deploy` | auth                | nový + starý          |
| 3    | `init finish`, pak `deploy`   | animal, breeder     | nový                  |

Mezi kroky 2 a 3 stačí minuta, tokeny platí 30 sekund. Uživatelé zůstanou přihlášení. Při úniku klíče proveď
všechny tři kroky hned po sobě.

### Limity vstupu

Traefik počítá požadavky podle `Cf-Connecting-Ip`, kterou Cloudflare vždy přepíše; přímý přístup na Traefik
z internetu neexistuje. API má 30 požadavků/s (nárazově 100) a 40 souběžných, přihlášení 5/s (nárazově 20)
a 10 souběžných, vždy na klienta. Nad limit vrací 429. Lidé za společnou adresou (škola) sdílejí jeden limit;
klient s IPv6 může adresy střídat, proti cílenému útoku proto doplň rate limiting v Cloudflare.
Hodnoty jsou v `infrastructure/src/gateway.ts`, změna vyžaduje `deploy:dev-auth` daného prostředí.

### Kapacita

VPS má 3796 MiB použitelné RAM a nemá swap. Měření 25. 12. 2026 (běžel jen dev, 55 dní od restartu): dostupných
1426 MiB, dev zabírá asi 810 MiB, žádný kontejner jádro neukončilo. Stropy (MiB):

| Skupina                 | Strop | Poznámka                                   |
| ----------------------- | ----- | ------------------------------------------ |
| Produkce                | 1296  | `resource-limits.json`                     |
| Monitoring              | 832   | Naměřeno 325                               |
| Coolify, Traefik, tunel | 700   | Naměřeno asi 580, bez vynuceného limitu    |
| Systém a Docker         | 500   | Odvozeno z měření                          |
| **Celkem bez devu**     | 3328  | Vejde se, i když všichni dosáhnou stropu   |
| Dev                     | 1264  | S ním 4592: na stropy se společně nevejdou |

Při běžné spotřebě se dev i produkce vejdou společně s rezervou kolem 600 MiB (odhad: produkce jako dev). Po spuštění
produkce znovu změř. Když bude dostupné paměti pod 400 MiB nebo přibude `oomKills`, zastav v Coolify službu
`anico-dev-applications`; uvolní asi 440 MiB. Zastavení i dev databáze uvolní dalších asi 350 MiB.

### Chyby aplikací

Produkce zatím do GlitchTipu nic neposílá (soubor `sentry-dsn` je prázdný), logy jsou v Coolify.
Napojení vyžaduje [rozhodnutí o síti a přístupu k datům](../infrastructure/MONITORING.md#produkce).
