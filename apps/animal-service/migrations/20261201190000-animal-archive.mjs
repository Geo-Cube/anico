/**
 * Archivace zvířete: každé zvíře nese `active` (výchozí `true`, archivované `false`).
 * Existujícím zvířatům bez pole se doplní `true`; už nastavená hodnota se nemění, takže
 * opakované i přerušené spuštění je bezpečné. Index slouží seznamu „Moje zvířata“
 * s přepínačem Aktivní/Archivovaná a stránkováním podle `_id`.
 * @param {import('mongoose').Connection} connection
 */
export async function up(connection) {
  const animals = connection.db.collection('animals');
  await animals.updateMany(
    { active: { $exists: false } },
    { $set: { active: true } },
  );
  // Archivace používá arrayFilters; starší záznamy bez `offers` vyžadují prázdné pole.
  await animals.updateMany(
    { offers: { $exists: false } },
    { $set: { offers: [] } },
  );
  await animals.createIndex(
    { ownerUserId: 1, active: 1, _id: -1 },
    { name: 'animals_owner_active_cursor' },
  );
}
