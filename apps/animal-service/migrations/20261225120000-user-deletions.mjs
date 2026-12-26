/**
 * Smazání údajů zaniklých účtů (`user.deleted`): kolekce náhrobků `deletedUsers` (klíčem je
 * `_id` = `userId`) a index pro smazání uložených pořadí odeslaných poptávek podle odesílatele.
 * Zvířata vlastníka a poptávky odesílatele dohledají už existující indexy.
 * @param {import('mongoose').Connection} connection
 */
export async function up(connection) {
  const db = connection.db;
  if (!(await db.listCollections({ name: 'deletedUsers' }).toArray()).length)
    await db.createCollection('deletedUsers');
  await db
    .collection('sentInquiryOrders')
    .createIndex(
      { senderBreederId: 1 },
      { name: 'sent_inquiry_orders_sender' },
    );
}
