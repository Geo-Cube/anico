# US-08 – čtení poptávek (backend)

Všechny endpointy vyžadují přihlášeného ověřeného chovatele. Identita a vlastnictví se
odvozují ze serverové identity a nabídky; klient nedodává `senderBreederId` ani vlastníka.
Čtení stav poptávky ani nabídky nemění. Jediný zápis je dočasné pořadí seznamu odeslaných
poptávek, které první stránka uloží, má-li seznam další stránku (viz Stránkování seznamů).

## Endpointy

| Metoda a cesta                       | Přístup          | Odpověď                                                                                                                             |
| ------------------------------------ | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `GET /inquiries/received`            | Vlastník nabídky | Stránka `ReceivedInquiryList`, nejnovější první; `pendingCount` zahrnuje celý seznam. Odesílatel je označen pouze `senderVerified`. |
| `GET /inquiries/received/:inquiryId` | Vlastník nabídky | `ReceivedInquiryDetail`: zpráva, aktuální nabídka a zvíře, stav a boolean ověření odesílatele.                                      |
| `GET /inquiries/sent`                | Odesílatel       | Stránka `SentInquiryList`: čekající první, ostatní od nejnovějších; obsahuje aktuální údaje zvířete a kraje nabídky.                |
| `GET /inquiries/sent/:inquiryId`     | Odesílatel       | `SentInquiryDetail`: zpráva, aktuální nabídka a zvíře, stav.                                                                        |

## Stránkování seznamů

Oba seznamy přijímají `limit` (1–100, výchozí 20) a volitelný `before` kurzor
vrácený jako `nextCursor` z předchozí stránky. Odpověď obsahuje `nextCursor: null`,
když další stránka není. Kurzor je neprůhledný řetězec. Přijaté se řadí podle času
odeslání a ID.

Odeslané rozdělí na čekající a ostatní první stránka. Má-li seznam další stránku, uloží
množinu ID čekajících poptávek do kolekce `sentInquiryOrders` (TTL 1 hodina) a kurzor
na ni odkazuje. Další stránky řadí podle uložené množiny, ne podle času ani aktuálního
stavu: poptávka, jejíž nabídka během procházení vyprší nebo je stažena, nebo která je
mezitím rozhodnuta, zůstane ve skupině z první stránky, a neobjeví se tak na dvou
stránkách ani nevypadne – i když se změna zapíše se stejným časem jako první stránka.
Zobrazený stav odpovídá času požadavku, takže i v horní skupině může být `EXPIRED` nebo
rozhodnutá. Poptávky odeslané během procházení se řadí mezi ostatní. Vypršený nebo cizí
kurzor vrací `409 { "error": "Inquiry list cursor expired; reload the first page" }`;
klient načte seznam znovu bez `before`.

Řazení, filtr kurzoru a limit probíhají v MongoDB; seznamová
projekce nečte text zprávy. U přijatých poptávek se ověření odesílatele načítá pouze
pro položky aktuální stránky. `pendingCount` se počítá nad všemi přijatými poptávkami,
nezávisle na stránce, a zahrnuje pouze poptávky, jejichž aktuální odvozený stav je
`PENDING`.

Seznamy bez výsledků vrací prázdné `items`; seznam přijatých navíc vrací
`pendingCount: 0` a oba vrací `nextCursor: null`. Neexistující ani cizí detail vrací shodně
`404 { "error": "Inquiry not found" }`. Neplatné ID nebo parametry stránkování vrací
`400`.

## Stav a ochrana údajů

Stav `PENDING` se při čtení odvodí jako `EXPIRED`, pokud nabídka již skončila. Důvod
je `OFFER_WITHDRAWN` pro staženou nabídku nebo `OFFER_EXPIRED` po konci její platnosti;
žádný z těchto údajů se do poptávky nezapisuje. Ostatní stavy (`APPROVED`,
`REJECTED`) zůstávají beze změny; detail může obsahovat `decidedAt`.

Přijatý seznam a detail nikdy nevracejí jméno, e-mail, stanici ani ID odesílatele.
Odeslaný detail nevrací údaje ani kontakty vlastníka nabídky. Kontakty a rozhodovací
akce zůstávají mimo US-08 (UC-09/UC-10).

Kontrakty `ReceivedInquiryListSchema`, `ReceivedInquiryDetailSchema`,
`SentInquiryListSchema` a `SentInquiryDetailSchema` jsou v `@anico/shared-schemas`;
OpenAPI specifikace se generuje příkazem `npm run openapi -w @anico/animal-service`.
