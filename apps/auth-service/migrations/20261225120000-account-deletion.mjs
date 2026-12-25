/**
 * Smazání účtu: index pro periodické uzavírání účtů po ochranné lhůtě a pro frontu
 * událostí `user.deleted`. Oba jsou partial, protože pole má jen zlomek účtů.
 * @param {import('mongoose').Connection} connection
 */
export async function up(connection) {
  const users = connection.db.collection('users');
  await users.createIndex(
    { 'deletionRequest.scheduledFor': 1 },
    {
      name: 'account_deletion_due',
      partialFilterExpression: {
        'deletionRequest.scheduledFor': { $exists: true },
      },
    },
  );
  await users.createIndex(
    { 'deletion.status': 1, 'deletion.createdAt': 1 },
    {
      name: 'account_deletion_outbox_pending',
      partialFilterExpression: { 'deletion.status': { $exists: true } },
    },
  );
}
