# Správce: dev nasazení a rollback

**Vývojáři nemusí spouštět nic v tomto návodu.** Jejich postup je
[PR do dev](GIT-WORKFLOW.md) a kontrola `https://dev.anico.online`.
Workflow už obsahuje automatický deploy po úspěšných kontrolách a publikování
images z větve `dev`. Když některý předchozí krok selže, nová verze se nenasadí.

## Jak nasazení funguje

Zelené CI → čtyři GHCR artifacts ze stejného commitu → ověření repository/revize/digestu
→ Coolify API → zdravý auth, animal, breeder a frontend s odpovídajícím release manifestem.
Release vyžaduje gateway runtime 5; přechod ze starší verze popisuje [krok 1 zavedení produkce](PRODUKCE.md#1-dev-na-nové-verzi-gateway).
Nasazení jsou postupná; čekající starší commit se přeskočí, pokud není hlavou `dev`.
Aktuálně workflow publikuje a nasazuje frontend, auth-service, animal-service a
breeder-service; všechny čtyři images jsou v releasu povinné. Další workspace je potřeba
do publish/deploy konfigurace a API routování doplnit výslovně.
VPS stahuje hotové images. PR ani `main` dev nenasazují.
Při výměně může nastat krátký výpadek; automatický rollback dat/migrací není zavedený.

V rámci releasu Compose nejdřív připraví `animal-service`. Jeho `/ready` vedle databáze ověřuje i spuštěný
JetStream consumer, je-li nakonfigurovaný. `breeder-service` má na této kontrole závislost `service_healthy`,
takže jeho start včetně migrace outboxu a publikace `breeder.verified` v2 čeká na nový odběr.

Dev konfigurace používá `MIGRATE_ON_START=true`: image provede
své migrace před spuštěním HTTP. Neúspěch zabrání startu nové verze; seed ani
reset se při deploymentu neprovádějí. Migrační krok není transakční.
Podrobnosti: [migrace a DB příkazy](DATABAZE.md).

## Nastavení nebo obnova

Použij původní state, passphrase, tokeny a inventář. Z kořene:

```bash
npm run configure:applications -w @anico/infrastructure
npm run configure:dev-deployment -w @anico/infrastructure
```

Pro cloudové prostředky proveď [build, uložený plán a apply](../infrastructure/README.md).
Potom:

```bash
npm run deploy:coolify -w @anico/infrastructure
npm run configure:dev-ci -w @anico/infrastructure
```

První explicitní spuštění počátečního release:

```bash
npm run configure:dev-deployment -w @anico/infrastructure -- --extra-vars anico_deploy_start=true
```

Běžná konfigurace zachová aktuálně nasazené digesty/revizi; sama aplikace nerestartuje.
Po obnově nastav požadovaný release příkazem níže. Celý bootstrap není import databázových záloh.
`bootstrapRelease` musí obsahovat přesně čtyři images (frontend, auth-service, animal-service,
breeder-service): `npm run init:dev-auth -w @anico/infrastructure -- --release-directory DIR --revision COMMIT_SHA`
(složka se čtyřmi artifacts). Jiný bootstrap příprava dev deploymentu odmítne.

### Správce: přechod na release bez ukázkové breeding-service

Jednorázově po merge změny, která odebrala `breeding-service`:

1. Zaregistruj čtyřsložkový `bootstrapRelease` příkazem výše (artifacts prvního zeleného CI bez
   `breeding-service`). Do té doby `prepare-dev-deployment` (součást `configure:dev-deployment`) selže.
2. Běžně spusť `npm run init:dev-database -w @anico/infrastructure` (odstraní vyřazený klíč účtu
   `anico_dev_app`), `deploy:dev-database`, `configure:applications` (odebere z Coolify `MONGODB_URI`)
   a `configure:dev-deployment` (smaže z Coolify už zastavený záznam služby `backend`).
3. Soubor `/srv/anico/dev/applications/secrets/mongodb-uri`, uživatel `anico_dev_app` a DB `anico_breeding`
   zůstávají; potřebuje je [návrat na pětisložkový release](#návrat-na-pětisložkový-release-před-odebráním-breeding-service).
   Po `init:dev-database` je soubor na VPS jedinou kopií hesla účtu. Až návrat nebude potřeba, odstraň je ručně:
   `rm /srv/anico/dev/applications/secrets/mongodb-uri`, v `anico_breeding` `db.dropUser('anico_dev_app')`
   a `db.dropDatabase()`. Osobní DB `anico_breeding_LOGIN` ponech, slouží k přihlášení vývojářských účtů.

## Kde měnit proměnné a credentials

| Nastavení                               | Předpis                                                                     |
| --------------------------------------- | --------------------------------------------------------------------------- |
| Založení dev služby / strojového Access | `devDeploymentEnabled` / `devDeploymentApiEnabled` v Pulumi                 |
| Publikování dev webu                    | `infrastructure/access.json`                                                |
| Povolení lidé                           | Šifrovaný `accessMembers.developerEmails`                                   |
| Aplikační proměnné dev/prod             | Šifrovaný `applicationVariables`                                            |
| Monitoring (GlitchTip DSN, watchdog)    | Šifrovaný `monitoringCredentials`, [návod](../infrastructure/MONITORING.md) |
| Coolify CI token                        | Šifrovaný `devDeploymentCredentials`                                        |
| Cloudflare CI klient                    | Šifrované outputs Pulumi state                                              |

`applicationVariables` měň interaktivně; příkaz nahrazuje celý JSON, zachovej dev i prod:

```bash
npm run pulumi -w @anico/infrastructure -- config set applicationVariables --secret --stack shared
npm run configure:applications -w @anico/infrastructure
npm run configure:dev-deployment -w @anico/infrastructure
```

Runtime změna vyžaduje další deployment. Sdílená proměnná `MONGODB_URI` už neexistuje.
animal-service a breeder-service mají vlastní DB (`anico_animal`, `anico_breeder`), účty
(`anico_animal_dev_app`, `anico_breeder_dev_app` v šifrovaném `devDatabaseCredentials.services`)
a soubory `animal-mongodb-uri` / `breeder-mongodb-uri` ve stejném adresáři. Vytvoří je
`init:dev-database` (zachová ostatní hesla), `deploy:dev-database` a `configure:dev-deployment`.
Frontend je nemá; do společného service `.env` ani do image URI nevkládej.
Coolify totiž společný `.env` přidává všem komponentám. Ze stejného důvodu dostávají GlitchTip DSN
jen tři backendy (`auth`, `animal`, `breeder`) jako soubor `sentry-dsn` ve stejném
adresáři; zapisuje ho `configure:dev-deployment` z `monitoringCredentials.backendDsn` (bez registrace
prázdný = monitoring vypnutý). `SENTRY_DSN` v `applicationVariables` je odmítnut a `configure:applications`
dřívější sdílenou proměnnou `SENTRY_DSN` smaže.

Gateway: `/api/animal/*` a `/api/breeder/*` vedou přes ověření relace (`anico-session`)
na příslušnou službu, veřejné jsou jen jejich `/health` a `/ready`. Stav ověření chovatele
předává breeder-service do animal-service událostí přes interní NATS
([ADR-0007](adr/0007-projekce-overenych-chovatelu-pres-nats.md)); přímé volání mezi nimi není.

Auth dokumentace je na `/api/auth/docs` a `/api/auth/openapi.json`. Router v
`scripts/dev-deployment.mjs` výslovně propouští také `/api/auth/docs/` a lokální
Swagger assets (initializer, CSS, bundle a obě favicon); obecný prefix `/api/auth/`
nezpřístupňuje, takže privátní auth endpointy zůstávají interní.
Změna tohoto pravidla se projeví až po novém deploymentu aplikací.

CI vstup `deploy-dev.anico.online` přijme jen Service Auth a GET/PATCH určené služby
plus kontrolu manifestu. Lidský dev a admin vyžadují jiné Access audience.
Coolify token má týmové `read`, `write`, `deploy`, bez `root` a `read:sensitive`;
omezení na službu zajišťuje proxy, nikoli nativní resource scope tokenu.

GitHub environment `dev` povoluje jen větev `dev`. Má tři secrets
`COOLIFY_DEV_TOKEN`, `CF_DEV_DEPLOY_CLIENT_ID`, `CF_DEV_DEPLOY_CLIENT_SECRET`
a proměnnou `COOLIFY_DEV_SERVICE_UUID`; obnoví je `configure:dev-ci`.
CI nepotřebuje SSH klíč, cloudové správní tokeny, Pulumi state ani DB heslo.

## Rollback aplikací

Stáhni artifacts ze známého zeleného CI do společné složky:
`frontend/`, `auth-service/`, `animal-service/` a `breeder-service/` (každý s
`image-reference.json`; všechny čtyři jsou povinné). Složku s jinou komponentou (např. `breeding-service`)
aktuální checkout odmítne; takový release nasaď postupem níže.
Nahraď `COMMIT_SHA` a cestu skutečnými hodnotami:

```bash
npm run deploy:dev-release -w @anico/infrastructure -- COMMIT_SHA /ABSOLUTNI/CESTA/K/ARTIFAKTUM
```

Data se nevracejí. Artifacts mají retenci 30 dní; dlouhodobě potřebné reference
uchovej samostatně. Další CI deployment opět nasadí hlavu `dev`.

Migrační runner odmítne historii, kterou daný checkout nezná. Před návratem
na starší image ověř kompatibilitu jeho migrací a dat; nepřepisuj ani nemaž
evidenci společné DB. Často je bezpečnější oprava dopředu než návrat kódu.

### Návrat na pětisložkový release (před odebráním breeding-service)

Release s `breeding-service` nasadí jen kód z doby před PR #69. Použij jeho základ `2c39607` v dočasném
worktree, který sdílí soukromou konfiguraci hlavního checkoutu (žádné `npm ci` není potřeba):

```bash
set -euo pipefail
repo=/ABSOLUTNI/CESTA/K/anico
wt=$(mktemp -d /tmp/anico-pred-69.XXXXXX) && rmdir "$wt"
git -C "$repo" worktree add --detach "$wt" 2c39607
ln -s "$repo/.pulumi" "$wt/.pulumi"
ln -s "$repo/infrastructure/Pulumi.shared.yaml" "$wt/infrastructure/Pulumi.shared.yaml"
ln -s "$repo/infrastructure/.env.local" "$wt/infrastructure/.env.local"
(cd "$wt" && npm run deploy:dev-release -w @anico/infrastructure -- COMMIT_SHA /ABSOLUTNI/CESTA/K/ARTIFAKTUM)
git -C "$repo" worktree remove --force "$wt"
```

Složka artifacts obsahuje všech pět komponent včetně `breeding-service/`. Předpoklady: na VPS existuje
`/srv/anico/dev/applications/secrets/mongodb-uri` a uživatel `anico_dev_app` (bod 3 výše ještě neproběhl).
Dokud vrácený release běží, pozastav deploye z `dev` a nespouštěj `configure:dev-deployment` z aktuálního
checkoutu: službu `backend` by znovu odebral.

### Obnova předchozího celého releasu po migracích PR #68

Po první aplikaci migrací z PR #68 **nepouštěj předchozí image nad aktuální DB**: selžou
na `UNKNOWN_MIGRATION`. Nemíchej image různých commitů a nevypínej kontrolu migrací.
Předchozí frontend navíc neodpovídá novému kontraktu API a starý consumer neumí události `breeder.verified` v2.
Obnova proto vrací **celý předchozí release, čtyři aplikační DB včetně GridFS a migrační historie a úložiště JetStreamu**.
Osobní DB vývojářů ani MongoDB účty se neobnovují. Změny po bodu obnovy v obnoveném releasu neuvidíš.
Pokud už po releasu vznikla data, která je nutné zachovat v provozu, zvol opravu dopředu, ne tento návrat.

**Před mergem:** Správce uloží všech pět digest referencí posledního skutečně zdravého releasu (`/health`/`/ready`
a release manifest), pozastaví souběžné nasazování do `dev` a zastaví aplikační stack v Coolify. Staré workery
musí doběhnout; žádná jiná relace nesmí zapisovat do níže uvedených sdílených DB. MongoDB zůstane spuštěná.
Zastav `anico-dev-events` (`docker stop -t 60 anico-dev-events`) a ověř, že skončil bez vynuceného ukončení.
Poslední úspěšný `deploy-dev` před PR #68 je [run 46287335994](https://github.com/Geo-Cube/anico/actions/runs/46287335994)
(`6a319d1`); nepoužij jej automaticky, pokud živý release mezitím převzal jiný commit.
Potom na VPS pod správcem ulož bod obnovy do nového chráněného adresáře na odděleném zabezpečeném úložišti:

```bash
set -euo pipefail
umask 077
point=/ABSOLUTNI/CESTA/K/BODU-OBNOVY
mkdir -m 700 "$point" # překlep ani existující adresář nesmí přepsat starou zálohu
dbs=(anico_auth anico_breeder anico_animal anico_breeding)
require_quiescent() {
  local apps broker
  apps=$(docker ps -q --filter label=com.anico.environment=dev --filter label=com.anico.managed-by=coolify)
  broker=$(docker inspect --format '{{.State.Status}}:{{.State.ExitCode}}' anico-dev-events)
  if [[ -n "$apps" || "$broker" != exited:0 ]]; then
    printf '%s\n' 'Aplikační stack i JetStream musí být zastavené; broker musí skončit bez chyby.' >&2
    return 1
  fi
}
require_quiescent
docker exec anico-dev-mongodb sh -eu -c 'command -v mongodump; command -v mongorestore; command -v mongosh'
mongo_tool() {
  docker exec -i anico-dev-mongodb sh -eu -c '
    tool=$1; shift
    case "$tool" in mongodump|mongorestore) ;; *) exit 2 ;; esac
    umask 077
    config=$(mktemp /tmp/anico-rollback-mongo.XXXXXX)
    trap "exit 1" HUP INT TERM
    trap '\''rm -f -- "$config"'\'' EXIT
    ANICO_MONGO_TOOL_CONFIG="$config" mongosh --nodb --quiet --norc --eval '\''
      const fs = require("node:fs");
      const user = fs.readFileSync("/run/secrets/root-username", "utf8").trim();
      const password = fs.readFileSync("/run/secrets/root-password", "utf8").trim();
      if (!user || !password) quit(1);
      fs.writeFileSync(process.env.ANICO_MONGO_TOOL_CONFIG, JSON.stringify({
        uri: `mongodb://${encodeURIComponent(user)}@127.0.0.1/?authSource=admin`,
        password,
      }));
    '\'' </dev/null >/dev/null
    "$tool" --config "$config" "$@"
  ' sh "$@"
}
mongo_admin() {
  docker exec anico-dev-mongodb mongosh --host 127.0.0.1 --quiet --norc --eval '
    const fs = require("node:fs");
    db.getSiblingDB("admin").auth({
      user: fs.readFileSync("/run/secrets/root-username", "utf8").trim(),
      pwd: fs.readFileSync("/run/secrets/root-password", "utf8").trim(),
    });
  '"$1"
}
events_data=$(docker volume inspect --format '{{.Mountpoint}}' anico-dev-events-data)
test -d "$events_data/jetstream"
for db in "${dbs[@]}"; do
  mongo_tool mongodump --db "$db" --archive --gzip > "$point/$db.archive.gz"
  test -s "$point/$db.archive.gz"
done
tar --numeric-owner -cpf "$point/jetstream.tar" -C "$events_data" jetstream
(cd "$point" && sha256sum -- *.archive.gz jetstream.tar > SHA256SUMS && sha256sum -c SHA256SUMS)
for db in "${dbs[@]}"; do
  mongo_tool mongorestore --dryRun --archive --gzip --nsInclude "$db.*" \
    < "$point/$db.archive.gz"
done
tar -tf "$point/jetstream.tar" > /dev/null
```

Ulož zaznamenanou revizi a digest reference spolu s bodem obnovy, šifrovaně mimo VPS.
Heslo není v argumentech ani proměnných prostředí. Nástroje pro dump a restore čtou chráněný konfigurační soubor
v kontejnerovém `/tmp`; wrapper ho po každém použití odstraní. `mongosh` se autentizuje přímo ze secret mountů.
Teprve potom spusť broker a uvolni nasazení PR #68. Pokud bod nevznikl, starý release po migracích
bezpečně nenasazuj; použij opravu dopředu.

**Při obnově:** Pozastav další deploye, opět zastav všechny aplikace a broker a ověř jejich ukončení.
Než začneš obnovovat, stejným postupem ulož i stav **po** releasu do jiného adresáře pro případ pozdějšího návratu
k aktuálním datům. Ověř správný bod, revizi, digest reference, checksumy a dostupný prostor. V následující smyčce
se smažou pouze jmenované sdílené DB; spusť ji až po výslovném souhlasu s návratem dat a v shellu s funkcemi
`require_quiescent`, `mongo_tool`, `mongo_admin` a proměnnými `dbs` a `events_data` z předchozího bloku.
`point` musí ukazovat na bod **před** releasem. Po obnově auth dat se odstraní všechny vrácené relace a rozpracovaná
přihlášení (i místní vývojová). Uživatelé se znovu přihlásí. Samotné odhlášení ale neodebere vrácenou roli.
Proto ještě **před prvním smazáním DB** ulož seznam účtů, jejich rolí a stavu z odstaveného systému.
`before_restore` nastav na chráněný adresář právě ověřené zálohy **po** releasu. Při opakování obnovy
použij původní kontrolní soubor; nikdy ho nevytvářej z už obnovené DB.

```bash
set -euo pipefail
umask 077
require_quiescent
(cd "$point" && sha256sum -c SHA256SUMS)
: "${before_restore:?Nastav adresář zálohy těsně před obnovou}"
test -d "$before_restore" && test ! "$point" -ef "$before_restore" || exit 1
account_access() {
  case "$1" in anico_auth|anico_rollback_probe) ;; *) return 2 ;; esac
  mongo_admin "const auth = db.getSiblingDB('$1');"'
    if (!auth.getCollectionNames().includes("users")) quit(1);
    const fields = { _id: 0, userId: 1, roles: 1, status: 1 };
    for (const u of auth.users.find({}, fields).sort({ userId: 1 })) {
      if (typeof u.userId !== "string" || !Array.isArray(u.roles) ||
          !u.roles.every(r => typeof r === "string") || !["active", "disabled"].includes(u.status)) quit(1);
      print(JSON.stringify([u.userId, u.roles.sort(), u.status]));
    }
    print("END");
  '
}
# Pouze při prvním průchodu, dokud jsou v DB aktuální data. Existující soubor nepřepisuj.
(set -C; account_access anico_auth > "$before_restore/account-access.jsonl")
test "$(tail -n 1 "$before_restore/account-access.jsonl")" = END
for db in "${dbs[@]}"; do
  mongo_tool mongorestore --dryRun --archive --gzip --nsInclude "$db.*" \
    < "$point/$db.archive.gz"
done
# Z archivu obnov pouze users do vyhrazené dočasné DB. Existující DB tohoto jména se nesmí použít.
(
  mongo_admin '
    const r = db.adminCommand({listDatabases: 1, nameOnly: true});
    if (!r.ok || r.databases.some(d => d.name === "anico_rollback_probe")) quit(1);
  '
  cleanup_probe() {
    mongo_admin 'if (!db.getSiblingDB("anico_rollback_probe").dropDatabase().ok) quit(1)'
  }
  trap 'cleanup_probe || exit 1' EXIT
  mongo_tool mongorestore --stopOnError --archive --gzip --nsInclude 'anico_auth.users' \
    --nsFrom 'anico_auth.users' --nsTo 'anico_rollback_probe.users' < "$point/anico_auth.archive.gz"
  account_access anico_rollback_probe > "$before_restore/account-access.candidate"
  if ! cmp -s "$before_restore/account-access.jsonl" "$before_restore/account-access.candidate"; then
    echo 'Záloha neodpovídá aktuálním účtům. Žádná sdílená DB se nepřepsala.' >&2
    exit 1
  fi
)
for db in "${dbs[@]}"; do
  mongo_admin "if (!db.getSiblingDB('$db').dropDatabase().ok) quit(1)"
  mongo_tool mongorestore --stopOnError --archive --gzip --nsInclude "$db.*" \
    < "$point/$db.archive.gz"
done
mongo_admin '
  const authDb = db.getSiblingDB("anico_auth");
  const transient = [
    "sessions", "login_attempts", "development_sessions", "development_requests", "development_codes",
  ];
  for (const name of transient) {
    const collection = authDb.getCollection(name);
    if (!collection.deleteMany({}).acknowledged || collection.findOne({}) !== null) quit(1);
  }
'
account_access anico_auth > "$before_restore/account-access.restored"
if ! cmp -s "$before_restore/account-access.jsonl" "$before_restore/account-access.restored"; then
  echo 'Účty, role nebo stav nesouhlasí. Broker ani aplikace nespouštěj.' >&2
  exit 1
fi
# Stávající JetStream zachovej vedle něj, nikdy neslučuj dva stavy do jednoho.
rescue=$(mktemp -d "$events_data/.before-restore.XXXXXX")
mv -- "$events_data/jetstream" "$rescue/"
tar --numeric-owner -xpf "$point/jetstream.tar" -C "$events_data"
```

Pokud neprojde **předběžná kontrola**, čtyři sdílené DB i data JetStreamu jsou stále ve stavu před pokusem
o obnovu. Nepokračuj ručně destruktivní smyčkou. Lze znovu spustit broker a dosud nasazený release nad
nezměněnými daty a zvolit opravu dopředu. Druhé porovnání po přepsání DB je nezávislá pojistka před startem.

Účty smazané po bodu obnovy znovu zavři podle [postupu po obnově](OSOBNI-UDAJE.md#po-obnově-ze-zálohy).
Při neshodě porovnej oba soubory pouze na chráněném úložišti. Odebranou roli (`admin` i `owner`) nevracej
a deaktivovaný účet neaktivuj. Po schválené opravě zopakuj export obnoveného stavu a `cmp` proti původnímu
souboru. Kontrola zachytí i přidaný či chybějící účet. Pokud rozdíl nelze bezpečně vyřešit, návrat přeruš
a zvol opravu dopředu; nepovoluj provoz nad staršími oprávněními.

Při chybě aplikace nespouštěj. Po úspěchu spusť broker (`docker start anico-dev-events`), ověř dostupnost obou
streamů a durable consumeru a nasaď všech pět uložených digestů jediného předchozího commitu postupem
[návratu na pětisložkový release](#návrat-na-pětisložkový-release-před-odebráním-breeding-service). Migrace ponech
zapnuté. Ověř zdraví služeb a release manifest. Relace z doby před
obnovou se už nesmí přijmout (běžná ani vývojová). Po novém přihlášení ověř čtení zvířat, že stažená nabídka
není ve vyhledávání, a nové schválení až do projekce animal-service.
Automatické nasazení z `dev` povol až po rozhodnutí, zda znovu nasadit nový release.

Sdílený seed své služby spusť výslovně v jejím backendovém kontejneru v Coolify,
z jeho výchozího pracovního adresáře `/app`:

```bash
node apps/tvoje-service/dist/database/cli.js seed --shared
```

`tvoje-service` nahraď skutečným názvem nasazené služby.
Příkaz načte `MONGODB_URI_FILE` ze secret mountu, URI nevypisuje. Reset
společné dev nebo produkční DB zůstává zakázaný i s potvrzením názvu.

## Rotace a zálohy

Tokeny mají roční platnost, apply ji automaticky neprodlužuje.
Při CF rotaci zvyš `devDeployTokenVersion` a nastav `devDeployPreviousSecretExpiresAt`
na konkrétní RFC 3339 konec přechodného období. Coolify token rotuj změnou tajné
hodnoty v `devDeploymentCredentials`. Potom cloudový plán/apply, konfigurace
služby a `configure:dev-ci`. [Cloudflare oprávnění](../infrastructure/CLOUDFLARE.md).

**Před skutečnými produkčními daty dokončit [zálohy a obnovu](../infrastructure/RECOVERY.md).**

První aktivace Google, příprava secret mountů a recovery release:
[auth rollout](AUTENTIZACE.md#správce-první-google-rollout).
