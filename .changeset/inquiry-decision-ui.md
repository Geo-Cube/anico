---
'@anico/frontend': minor
---

Detail přijaté poptávky (US-09) umožní vlastníkovi aktivní nabídky čekající
poptávku schválit s povinným souhlasem se zpřístupněním kontaktu nebo zamítnout.
Obě akce volají `PATCH /offers/:offerId/inquiries/:inquiryId/decision` a odpověď
ověřují sdíleným `DecideInquiryResponseSchema`. Konflikt 409 i ukončená nabídka
(410) detail znovu načtou, takže neplatné akce zmizí. Odkaz na kontakt protistrany
zůstává skrytý, dokud nebude frontend UC-10.
