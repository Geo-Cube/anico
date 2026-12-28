---
'@anico/auth-service': patch
---

Po přihlášení přes Microsoft se místo e-mailu zobrazí jméno. Když token neobsahuje `given_name` ani
`family_name`, použije se celé jméno z `name`. Účtu uloženému bez jména se jméno doplní při dalším
přihlášení; už uložené jméno se nepřepisuje.
