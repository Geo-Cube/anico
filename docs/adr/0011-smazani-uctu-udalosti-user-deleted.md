# ADR-0011: Smazání účtu událostí `user.deleted`

- Stav: přijato; lhůtu 30 dní určil vlastník projektu, právní potvrzení zajišťuje on
- Datum: 2026-12-25
- Souvisí: [ADR-0007](0007-projekce-overenych-chovatelu-pres-nats.md), [ADR-0008](0008-nabidky-vnorene-ve-zvireti.md),
  [osobní údaje](../OSOBNI-UDAJE.md)

## Kontext

Údaje se drží po dobu existence účtu. Po žádosti o smazání musí být do 30 dnů prokazatelně pryč ze tří
databází, GridFS a brokeru. Služby nemají společnou databázi ani vícedokumentové transakce (jedna
MongoDB bez replica setu) a mezi sebou komunikují přes NATS. Doručení se může opakovat, opozdit
a předběhnout jinou událost.

## Rozhodnutí

1. **Žádost a lhůta (auth-service):** `POST /account/deletion` uloží do účtu `deletionRequest`
   s termínem za 7 dní; `DELETE /account/deletion` ji zruší. Obojí jen z browser relace s CSRF, žádost
   navíc do 5 minut od přihlášení. Opakovaná žádost termín neposouvá. Zrušit jde, dokud účet není
   uzavřený. Vlastník (`owner`) dostane 409 a účet s podanou žádostí nejde vlastníkem jmenovat.
2. **Uzavření jedním zápisem:** úloha každou minutu nahradí **celý dokument** účtu po termínu záznamem
   `{ userId, status: 'deleted', roles: [], deletion }`. Osobní údaje, propojené identity i registrační
   událost tím zmizí a ve stejném zápisu vznikne outbox událost `user.deleted`. Náhrada celého dokumentu
   nezapomene pole přidané později. Zrušení a uzavření se vylučují filtrem téhož dokumentu.
   Relace se mažou hned potom; po pádu mezi zápisy jsou nepoužitelné (účet není `active`) a do 24 hodin
   je odstraní TTL index.
3. **Událost bez osobních údajů:** stream `ANICO_USER_DELETIONS`, subject `anico.dev.auth.user.deleted.v1`,
   obsah jen `eventId`, čas a `userId` (`packages/shared-schemas/src/user-deletion.ts`). Publikuje ji stejný
   outbox dispatcher jako registrace. V `APP_ENV=prod` je publisher povinný.
4. **breeder-service:** dokument chovatele se jedním zápisem změní na náhrobek
   `{ breederId, deletedAt, pendingFiles }`. Potom se smažou soubory a seznam se odebere; teprve pak se zpráva
   potvrdí. Náhrobek leží v téže kolekci s unikátním `breederId`, takže opožděný požadavek (JWT platí
   nejvýš 30 s) profil nezaloží a dostane 404.
5. **animal-service:** náhrobky jsou v samostatné kolekci `deletedUsers`, protože vyhledávání nabídek bere
   každý záznam `verifiedBreeders` jako ověřeného chovatele. Projekce `breeder.verified` kontroluje náhrobek
   před zápisem i po něm. U každého zvířete se nejdřív smažou soubory a potom dokument, podmíněně podle
   revizí profilu a dokladů. Pád nebo souběžná změna proto jen zopakuje zpracování.
6. **Závěrečný průchod:** ověření chovatele předchází nahrávání souborů, takže rozpracovaný požadavek může
   zapsat zvíře nebo poptávku i po smazání. animal-service proto zprávu poprvé odloží o 10 minut
   (déle než limit příjmu požadavku v Node) a potvrdí ji až po druhém průchodu. Čas dokončení uloží
   do náhrobku.
7. **Osiřelé soubory:** soubor bez reference (pád mezi uložením souboru a zápisem) událost najít nemůže.
   Vypíše ho čtecí inventura a smaže samostatný příkaz, jen starší 7 dnů a po novém ověření reference.

## Zamítnuté varianty

- **Synchronní volání služeb z auth-service:** výpadek jedné služby by blokoval uzavření nebo vyžadoval
  vlastní opakování, které outbox už má.
- **Okamžité smazání bez lhůty:** nevratný krok po jednom kliknutí nebo po zneužití otevřené relace.
- **Smazání dokumentu chovatele bez náhrobku:** `GET /breeders/me` profil zakládá, opožděný požadavek
  by ho vytvořil znovu.
- **Mazání osiřelých souborů automatickou úlohou:** chyba v seznamu referencí by bez dohledu mazala platné
  doklady.

## Důsledky

- Po uzavření účtu nejde nic obnovit. Nové přihlášení stejnou identitou založí nový účet s novým `userId`.
- Poptávky smazaného uživatele zmizí i příjemcům a jeho nabídky odesílatelům.
- `userId` zůstává v náhrobcích, `reviewedBy` a v auditu rolí jako pseudonymní ID bez vazby na osobu.
- Zpráva animal-service je během odkladu nepotvrzená; krátkodobé `num_ack_pending` není chyba. Zaseknuté
  mazání hlásí služby do logu po 30 minutách bez posunu a auth-service neodeslané po hodině; watchdog z toho
  udělá upozornění. Bez běžícího odběru nejsou breeder-service ani animal-service připravené.
- Nejdřív se nasazuje konfigurace brokeru (stream, consumery, oprávnění), potom služby. Bez streamu
  události čekají v outboxu a consumery se připojují opakovaně.
