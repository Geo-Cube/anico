/**
 * Pořadí seznamu odeslaných poptávek (US-08) uložené první stránkou: množina ID čekajících
 * poptávek, podle které se řadí další stránky. Záznam platí omezenou dobu; TTL index ho
 * po `expiresAt` odstraní (čtení navíc kontroluje `expiresAt` samo).
 * @param {import('mongoose').Connection} connection
 */
export async function up(connection) {
  const db = connection.db;
  if (
    !(await db.listCollections({ name: 'sentInquiryOrders' }).toArray()).length
  )
    await db.createCollection('sentInquiryOrders');
  await db
    .collection('sentInquiryOrders')
    .createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0, name: 'sent_inquiry_orders_ttl' },
    );
}
