---
'@anico/frontend': minor
'@anico/animal-service': patch
---

Odeslání poptávky (UC-07) ve frontendu: detail nabídky nabízí „Odeslat poptávku“ podle
`canSendInquiry`, formulář `/nabidky/:offerId/poptavka` bere údaje z detailu nabídky a místo
formuláře ukáže vlastní, neaktivní nebo už poptanou nabídku; potvrzení `…/odeslano` vychází
z odpovědi serveru. Animal-service u neaktivní nabídky vrací 409 dřív, než ověřuje vlastníka,
a nevyřízenou poptávku stažené nebo vypršelé nabídky čte jako „Vypršela“ (`EXPIRED`, bez zápisu).
