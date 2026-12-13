---
'@anico/frontend': minor
---

US-04: zveřejnění nabídky krytí z detailu zvířete (`/zvirata/:animalId/nabidka`, `POST /api/animal/offers`) s krajem,
nepovinným začátkem a koncem platnosti a zprávou; stránka `/moje-nabidky` (`GET /offers/mine`) se stavem nabídek a
stažením po potvrzení (`POST /offers/:offerId/withdraw`). Detail zvířete s naplánovanou či aktivní nabídkou odkáže na
ni místo nové; odkaz „Moje nabídky“ v navigaci a na přehledu.
