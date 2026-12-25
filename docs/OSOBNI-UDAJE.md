# Osobní údaje: kde jsou, jak dlouho a jak se mažou

Údaje se drží po dobu existence účtu. Po žádosti o smazání účtu jsou nejpozději do **30 dnů** pryč.
Lhůtu určil vlastník projektu a zajišťuje její právní potvrzení. Technický návrh je v
[ADR-0011](adr/0011-smazani-uctu-udalosti-user-deleted.md).

## Co kde ukládáme

| Místo                                  | Údaje                                                                                      | Kdy zmizí                                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| auth `users`                           | jméno, e-mail, identita u Google/Microsoft/Apple, role, registrační událost                | uzavřením účtu (7 dní po žádosti)                         |
| auth `sessions`, `development_*`       | otisk tokenu, `userId`                                                                     | uzavřením účtu, jinak vypršením (nejvýš 24 hodin)         |
| auth `login_attempts`                  | technické údaje přihlášení, u propojení `userId`                                           | do 10 minut                                               |
| breeder `breeders`                     | jméno, e-mail, stanice, žádost, rozhodnutí a jejich důvody, událost ověření                | po přijetí `user.deleted`, běžně do minuty                |
| breeder GridFS `breederCertificates`   | doklad o chovatelské stanici                                                               | totéž                                                     |
| animal `animals`                       | zvířata, město, čísla čipu a rodokmenu, doklady, nabídky, poptávky a jejich zprávy         | po přijetí `user.deleted`; závěrečná kontrola za 10 minut |
| animal GridFS                          | `animalDocuments` (všechny verze), `animalPhotos` (mohou nést EXIF), `animalPhotoVariants` | totéž                                                     |
| animal `verifiedBreeders`              | jméno ověřeného chovatele                                                                  | totéž                                                     |
| animal `sentInquiryOrders`             | `userId` a ID poptávek                                                                     | totéž, jinak do hodiny                                    |
| broker, registrace a ověření chovatele | jméno, u registrace i e-mail                                                               | nejvýš 21 dní od vzniku zprávy                            |
| broker `ANICO_USER_DELETIONS`          | jen `userId`                                                                               | nejvýš 30 dní                                             |

Broker drží události **nejvýš 30 dní**. Streamy se jménem nebo e-mailem mají 21 dní, protože ověření může
vzniknout ještě v sedmidenní lhůtě: 7 + 21 = 28 dní od žádosti.

### Co po smazání zůstává

Pseudonymní `userId` bez vazby na osobu: záznam o uzavření účtu v auth, náhrobek v `breeders`
a `deletedUsers`, `reviewedBy` u rozhodnutí administrátora a audit rolí. Náhrobky dokládají provedení
a brání opožděným požadavkům údaje znovu vytvořit.

## Průběh smazání

1. Uživatel v **Můj účet → Smazat účet** potvrdí důsledky. Musí být přihlášený nejvýš pět minut.
2. Sedm dní může AniCo dál používat a žádost zrušit tlačítkem **Ponechat účet**.
3. Po termínu úloha v auth-service účet uzavře a uloží událost `user.deleted`.
4. breeder-service a animal-service smažou svá data a soubory a teprve potom událost potvrdí.

Účet vlastníka (`owner`) takto smazat nejde. Testovací účty na devu žádost podat nemohou.

## Ověření pro konkrétní účet

Potřebuješ `userId` (uživatel ho před smazáním vidí v odpovědi `/api/auth/session`). Smazání je hotové, když:

- auth `users`: `status: 'deleted'` a `deletion.status: 'published'`;
- breeder `breeders`: záznam má `deletedAt` a nemá `pendingFiles`;
- animal `deletedUsers`: záznam má `completedAt`.

`deletion.status: 'failed'` nebo hlášení `User deletion stalled` v logu znamená, že smazání čeká na zásah.
Obě consumer služby musí být v provozu dřív, než událost po 30 dnech z brokeru vyprší.

## Osiřelé soubory

Pád mezi uložením souboru a zápisem do databáze nechá soubor, na který nic neodkazuje. Smazání účtu ho
nenajde. **Aby platila lhůta 30 dní, spouštěj inventuru a úklid v obou službách aspoň jednou týdně.**

```bash
# jen čte: osiřelé soubory a jejich stáří; u animal-service i největší dokumenty zvířat
npm run files:inventory -w @anico/breeder-service
npm run files:inventory -w @anico/animal-service

# dry-run: vypíše, co by smazal
npm run files:clean -w @anico/animal-service

# smaže osiřelé soubory starší 7 dnů; před každým znovu ověří, že na něj nic neodkazuje
npm run files:clean -w @anico/animal-service -- --apply --confirm NAZEV_DATABASE
```

V nasazeném kontejneru je to `node apps/animal-service/dist/database/files-cli.js inventory` (obdobně
`breeder-service`) se stejnou databázovou konfigurací jako služba. Výpis neobsahuje názvy souborů, protože
mohou být osobním údajem. `missing` jsou reference, ke kterým soubor chybí; ty prověř ručně.
Dokument zvířete nesmí přesáhnout 16 MiB, proto sleduj `largestAnimals`.

## Mimo rozsah: zálohy a rollback

Tato změna zálohy databází, volume brokeru ani body obnovy releasů nemaže. Jejich životnost musí lhůtu
respektovat: kopie pořízená těsně před uzavřením účtu smí existovat nejvýš do 30. dne od žádosti, tedy
**nejvýš 23 dní**. Po obnově ze zálohy se mohou smazané účty vrátit. Před zpřístupněním provozu proto
znovu zařaď `user.deleted` pro účty uzavřené po pořízení zálohy; jejich seznam (`userId`) si ulož mimo
obnovovanou databázi. Návrat na image starší než ADR-0011 náhrobky nezná a mazání nezpracovává.

Provozní logy a hlášení chyb obsahují nejvýš ID, ne jména ani e-maily. Jejich rotaci určuje konfigurace
nasazení.
