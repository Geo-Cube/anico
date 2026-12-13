---
'@anico/breeder-service': patch
---

Reuse each developer account across isolated personal service databases. Add workspace remote commands and validate the existing authentication database separately from the selected service database.

Give breeder-service a distinct local port and an authenticated container build.
Accept personal breeder databases using their existing scoped personal login
database, and remove orphan GridFS chunks
when a certificate upload fails before its metadata can be stored.
