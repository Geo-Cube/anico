---
'@anico/shared-schemas': minor
'@anico/frontend': patch
---

Odstraňuje kontrakty ukázkové breeding-service (`CreateBreedingPlanSchema`, `BreedingPlanSchema`, `HealthResponseSchema` a jejich typy), protože služba byla odstraněna. Health odpovědi backendů dál popisuje `ServiceHealthResponseSchema`.

Vývojové proxy frontendu už nesměrují `/api` bez názvu služby na vybraný backend a nepovažují `/api/health` ani `/api/ready` za veřejné cesty sdíleného dev API.
