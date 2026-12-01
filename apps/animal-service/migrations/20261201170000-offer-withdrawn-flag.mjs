/**
 * Přesný čas ručního stažení nabídky se neeviduje (analýza UC-04): `animals.offers[]`
 * nese jen příznak `withdrawn`. Stažené nabídky (`withdrawnAt` ≠ null) dostanou
 * `withdrawn: true`, ostatní `withdrawn: false`; potom se `withdrawnAt` i `withdrawnBy`
 * odstraní. Kroky jdou v tomto pořadí a každý mění jen dosud nepřevedené nabídky, takže
 * opakované i přerušené spuštění je bezpečné (idempotentní).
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
  await animals.updateMany(
    {
      $or: [
        { 'offers.withdrawnAt': { $exists: true } },
        { 'offers.withdrawnBy': { $exists: true } },
      ],
    },
    { $unset: { 'offers.$[].withdrawnAt': '', 'offers.$[].withdrawnBy': '' } },
  );
}
