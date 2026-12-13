---
'@anico/animal-service': minor
'@anico/shared-schemas': minor
---

US-08 přidává chráněné seznamy a detail přijatých i odeslaných poptávek.
API odvozuje vypršení z nabídky, vrací aktuální údaje zvířete a nabídky
a při čtení nezpřístupňuje kontakty ani identitu protistrany. Seznamy jsou
stránkované kurzorem; `pendingCount` přijatých poptávek zahrnuje celý seznam.
