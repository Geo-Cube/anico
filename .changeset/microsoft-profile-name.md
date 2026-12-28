---
'@anico/auth-service': patch
'@anico/shared-schemas': patch
'@anico/frontend': patch
---

Po přihlášení přes Microsoft se místo e-mailu zobrazí jméno. Když token neobsahuje `given_name` ani
`family_name`, zobrazí se celé jméno z `name` (`displayName` v `/session?include=displayName`; bez parametru se odpověď nemění); nedělí se
a do žádosti o ověření se nepředvyplňuje. Účtu bez jména a příjmení se oba údaje doplní při dalším
přihlášení, jakmile je poskytovatel pošle; už uložené se nepřepisují.
