---
'@anico/shared-schemas': minor
'@anico/auth-service': minor
'@anico/breeder-service': minor
'@anico/animal-service': minor
'@anico/frontend': minor
---

Uživatel může v Můj účet požádat o smazání účtu a sedm dní žádost zrušit. Po lhůtě se účet
nevratně uzavře a breeder-service i animal-service smažou jeho profil, žádost, zvířata, soubory,
nabídky a poptávky. Provoz má inventuru a úklid osiřelých souborů a přehled největších dokumentů
zvířat. V produkci je publisher událostí auth-service povinný.
