# UC-07 – Odeslat poptávku

Navazuje na [detail nabídky](uc-06-detail-nabidky.md) a [ADR-0008](../adr/0008-nabidky-vnorene-ve-zvireti.md). Kontrakt formuláře a odpovědí je v [příručce pro frontend](../../apps/animal-service/docs/UC-07-FRONTEND.md).

## Přístup a kontrakt

`POST /api/animal/offers/:offerId/inquiries` přijímá jen `message` (po ořezu 1–1000 znaků). Identita odesílatele pochází z ověřené relace; identifikátor prochází kontrolou 24 hex znaků. Před čtením těla se ověřuje odesílatel. Vlastní nebo neexistující nabídka vrací stejnou 404. Neaktivní nabídka vrací 409 s `current: { id, status }`. U aktivní nabídky musí být ověřený i vlastník; nedostupná projekce není neověřený účet (503 místo 403).

Úspěch vrací 201 se stavem `PENDING`, ID nabídky a poptávky, časem, zprávou a minimem údajů pro potvrzení (jméno zvířete a kraj). Identita a kontakty se nevrací. Potvrzení ve frontendu je v cache svázané s účtem; historie nese jen ID poptávky. Návrat do vyhledávání zachová filtry.

## Zápis a souběh

Poptávka se přidává do `animals.offers[].inquiries[]` jedním podmíněným zápisem. Filtr znovu ověří stejného vlastníka, aktivitu cílové nabídky k okamžiku operace a absenci `PENDING` od téhož odesílatele. Jiný odesílatel stejnou nabídku poptat smí. Po neúspěšném podmíněném zápisu se nabídka znovu přečte a rozliší se zánik nebo změna vlastníka (404), neaktivita (409 s `current`) a duplicita (409).

Stažení ani vypršení nemění uloženou poptávku; odvozený stav čekající poptávky je `EXPIRED`. Vyřízení, důvod vypršení ve čtecím API a zpřístupnění kontaktů nejsou v UC-07.

[Automatické a ruční ověření](../qa/uc-07-test-plan.md).
