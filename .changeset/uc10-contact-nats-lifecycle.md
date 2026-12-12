---
'@anico/animal-service': patch
'@anico/breeder-service': patch
---

UC-10: kontakt protistrany po definitivním zavření NATS spojení (např. broker odmítne přihlášení)
při dalším dotazu otevře nové spojení místo trvalé 503 až do restartu animal-service. Ukončení
breeder-service nejdřív odhlásí odběr dotazů na kontakt, dokončí už přijaté dotazy a teprve
potom zavře spojení, takže se při nasazení neztratí rozpracovaná odpověď.
