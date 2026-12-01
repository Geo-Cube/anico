/**
 * Doplní `withdrawn` z dosavadního stavu. Stará pole ponechá kvůli rollbacku;
 * odstraní je až další release, ve kterém už návrat na předchozí formát nebude potřeba.
 * @param {import('mongoose').Connection} connection
 */
export async function up(connection) {
  const animals = connection.db.collection('animals');
  await animals.updateMany(
    {
      offers: {
        $elemMatch: { withdrawnAt: { $ne: null }, withdrawn: { $ne: true } },
      },
    },
    { $set: { 'offers.$[stazena].withdrawn': true } },
    {
      arrayFilters: [
        {
          'stazena.withdrawnAt': { $ne: null },
          'stazena.withdrawn': { $ne: true },
        },
      ],
    },
  );
  await animals.updateMany(
    { offers: { $elemMatch: { withdrawn: { $exists: false } } } },
    { $set: { 'offers.$[bezPriznaku].withdrawn': false } },
    { arrayFilters: [{ 'bezPriznaku.withdrawn': { $exists: false } }] },
  );
}
