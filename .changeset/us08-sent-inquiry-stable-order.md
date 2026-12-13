---
'@anico/animal-service': patch
'@anico/shared-schemas': patch
---

Stránkování odeslaných poptávek (`GET /inquiries/sent`) drží rozdělení na čekající
a ostatní z první stránky: uloží se na 1 hodinu (kolekce `sentInquiryOrders`, nová
migrace s TTL indexem) a další stránky řadí podle něj. Poptávka, jejíž nabídka během
procházení vyprší nebo je stažena, nebo která je mezitím rozhodnuta, se už neobjeví
na dvou stránkách. Vypršený kurzor vrací `409`. `InquiryListQuerySchema` je nahrazené
schématy `ReceivedInquiryListQuerySchema` a `SentInquiryListQuerySchema` s vlastními
formáty kurzoru; dřívější kurzory vrací `400`.
