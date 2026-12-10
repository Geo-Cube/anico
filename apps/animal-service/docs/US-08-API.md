# US-08 – čtení poptávek (backend)

Všechny endpointy vyžadují přihlášeného ověřeného chovatele. Identita a vlastnictví se
odvozují ze serverové identity a nabídky; klient nedodává `senderBreederId` ani vlastníka.
Čtení je bez zápisu a stav poptávky nemění.

## Endpointy

| Metoda a cesta                       | Přístup          | Odpověď                                                                                                                                     |
| ------------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /inquiries/received`            | Vlastník nabídky | `ReceivedInquiryList`: poptávky u vlastních nabídek, nejnovější první, včetně `pendingCount`. Odesílatel je označen pouze `senderVerified`. |
| `GET /inquiries/received/:inquiryId` | Vlastník nabídky | `ReceivedInquiryDetail`: zpráva, aktuální nabídka a zvíře, stav a boolean ověření odesílatele.                                              |
| `GET /inquiries/sent`                | Odesílatel       | `SentInquiryList`: čekající první, ostatní od nejnovějších; obsahuje aktuální údaje zvířete a kraje nabídky.                                |
| `GET /inquiries/sent/:inquiryId`     | Odesílatel       | `SentInquiryDetail`: zpráva, aktuální nabídka a zvíře, stav.                                                                                |

Seznamy bez výsledků vrací prázdné `items`; seznam přijatých navíc vrací
`pendingCount: 0`. Neexistující ani cizí detail vrací shodně
`404 { "error": "Inquiry not found" }`. Neplatné ID vrací `400`.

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
