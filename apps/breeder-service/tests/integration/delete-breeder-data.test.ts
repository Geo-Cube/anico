import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { type Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestMongo } from '../../../../scripts/start-test-mongo.mjs';
import { migrateDatabase } from '../../src/database/engine.js';
import { REFERENCED_BUCKETS } from '../../src/database/file-references.js';
import {
  cleanOrphanFiles,
  inventoryBucket,
  ORPHAN_MIN_AGE_MS,
} from '../../src/database/orphan-files.js';
import { loadMigrations } from '../../src/database/registry.js';
import { deleteBreederData } from '../../src/modules/breeders/application/delete-breeder-data.js';
import { getMyAccount } from '../../src/modules/breeders/application/get-my-account.js';
import { submitVerificationRequest } from '../../src/modules/breeders/application/submit-verification-request.js';
import { updateMyProfile } from '../../src/modules/breeders/application/update-my-profile.js';
import { BreederNotFoundError } from '../../src/modules/breeders/domain/errors.js';
import { mongoBreederDataEraser } from '../../src/modules/breeders/infrastructure/breeder-data-eraser.js';
import { gridFsFileStorage } from '../../src/modules/breeders/infrastructure/gridfs-file-storage.js';
import { mongooseBreederRepository } from '../../src/modules/breeders/infrastructure/mongoose-breeder-repository.js';

const account = (breederId: string) => ({
  breederId,
  firstName: 'Jana',
  lastName: 'Tajná',
  emailAddress: 'jana@example.test',
});
const [certificates] = REFERENCED_BUCKETS;

describe('smazání údajů zaniklého účtu', () => {
  let mongo: MongoMemoryServer, connection: Connection;
  let repository: ReturnType<typeof mongooseBreederRepository>;
  let files: ReturnType<typeof gridFsFileStorage>;
  let eraser: ReturnType<typeof mongoBreederDataEraser>;

  beforeAll(async () => {
    mongo = await startTestMongo(new MongoMemoryServer());
    connection = await mongoose
      .createConnection(mongo.getUri('breeder_deletion'))
      .asPromise();
    repository = mongooseBreederRepository(connection);
    files = gridFsFileStorage(connection);
    eraser = mongoBreederDataEraser(connection);
  });
  beforeEach(async () => {
    await connection.dropDatabase();
    await migrateDatabase(connection, await loadMigrations());
    await Promise.all(
      Object.values(connection.models).map((model) => model.syncIndexes()),
    );
  });
  afterAll(async () => {
    await connection?.close();
    await mongo?.stop();
  });

  const breeders = () => connection.db!.collection('breeders');
  const certificateFiles = () =>
    connection.db!.collection('breederCertificates.files');
  const submit = (breederId: string) =>
    submitVerificationRequest({ breeders: repository, files })({
      account: account(breederId),
      firstName: 'Jana',
      lastName: 'Tajná',
      emailAddress: 'jana@example.test',
      breedingStationName: 'Tajná stanice',
      breedingStationNumber: '42',
      file: { content: Buffer.from('%PDF-1.4 obsah'), fileName: 'jana.pdf' },
    });
  const remove = deleteBreederDataWith();
  function deleteBreederDataWith(
    overrides: Partial<Parameters<typeof deleteBreederData>[0]> = {},
  ) {
    return (breederId: string) =>
      deleteBreederData({ eraser, files, ...overrides })(breederId);
  }

  it('odstraní profil, žádost s historií, událost i certifikát; cizí data zůstanou a opakování nic nemění', async () => {
    const submitted = await submit('odchozi');
    await repository.decideVerification(
      submitted.verificationRequest!.requestId,
      {
        decision: 'APPROVED',
        revision: 1,
        reviewedBy: 'admin',
        reviewedAt: new Date(),
      },
    );
    await submit('zustava');

    await remove('odchozi');
    const tombstone = await breeders().findOne({ breederId: 'odchozi' });
    await remove('odchozi');

    expect(Object.keys(tombstone!).sort()).toEqual([
      '_id',
      'breederId',
      'deletedAt',
    ]);
    expect(await breeders().findOne({ breederId: 'odchozi' })).toEqual(
      tombstone,
    );
    expect(await certificateFiles().countDocuments()).toBe(1);
    const kept = await repository.findByBreederId('zustava');
    expect(kept).toMatchObject({ firstName: 'Jana' });
    expect(
      await files.open(
        kept!.verificationRequest!.breedingStationCertificate.fileReference,
      ),
    ).not.toBeNull();
  });

  it.each(['smazáním souboru', 'potvrzením v databázi'])(
    'po pádu před %s opakované doručení smazání dokončí',
    async (step) => {
      await submit('odchozi');
      const crash = () => Promise.reject(new Error('process killed'));
      await expect(
        deleteBreederDataWith(
          step === 'smazáním souboru'
            ? { files: { delete: crash } }
            : { eraser: { ...eraser, filesErased: crash } },
        )('odchozi'),
      ).rejects.toThrow('process killed');
      const interrupted = await breeders().findOne({ breederId: 'odchozi' });
      expect(interrupted).toMatchObject({ pendingFiles: [expect.any(String)] });
      expect(JSON.stringify(interrupted)).not.toMatch(/Jana|Tajná|example/);

      await remove('odchozi');

      expect(await certificateFiles().countDocuments()).toBe(0);
      expect(
        await breeders().findOne({ breederId: 'odchozi' }),
      ).not.toHaveProperty('pendingFiles');
    },
  );

  it('dočistí obsah souboru, jehož mazání skončilo po odstranění záznamu', async () => {
    const submitted = await submit('odchozi');
    await certificateFiles().deleteMany({});
    const chunks = connection.db!.collection('breederCertificates.chunks');
    expect(await chunks.countDocuments()).toBe(1);
    expect(submitted.verificationRequest).not.toBeNull();

    await remove('odchozi');

    expect(await chunks.countDocuments()).toBe(0);
  });

  it('opožděný požadavek profil znovu nezaloží, ani když smazání přišlo dřív než první návštěva', async () => {
    await submit('odchozi');
    await remove('odchozi');
    await remove('nikdy-neprisel');

    for (const breederId of ['odchozi', 'nikdy-neprisel']) {
      await expect(
        getMyAccount(repository)(account(breederId)),
      ).rejects.toThrow(BreederNotFoundError);
      await expect(
        updateMyProfile(repository)(account(breederId), { firstName: 'Zpět' }),
      ).rejects.toThrow(BreederNotFoundError);
      await expect(submit(breederId)).rejects.toThrow(BreederNotFoundError);
      expect(
        await repository.updateProfile(breederId, { firstName: 'Zpět' }),
      ).toBeNull();
      expect(await repository.findByBreederId(breederId)).toBeNull();
    }
    expect(await certificateFiles().countDocuments()).toBe(0);
    expect(await breeders().distinct('firstName')).toEqual([]);
  });

  it('souběh podání a smazání nenechá údaje ani soubor', async () => {
    for (let round = 0; round < 10; round++) {
      const breederId = `soubeh-${round}`;
      await repository.provision(account(breederId));
      await Promise.allSettled([submit(breederId), remove(breederId)]);
      expect(
        Object.keys((await breeders().findOne({ breederId }))!).sort(),
      ).toEqual(['_id', 'breederId', 'deletedAt']);
    }
    expect(await certificateFiles().countDocuments()).toBe(0);
  });

  it('inventura nepovažuje za osiřelý použitý certifikát ani soubor rozpracovaného smazání', async () => {
    await submit('zustava');
    await submit('odchozi');
    await eraser.erase('odchozi', new Date());
    const orphan = await files.save({
      content: Buffer.from('%PDF-1.4 zbytek'),
      fileName: 'tajny-nazev.pdf',
      contentType: 'application/pdf',
    });
    const later = new Date(Date.now() + ORPHAN_MIN_AGE_MS + 1000);

    const inventory = await inventoryBucket(connection, certificates!, later);
    expect(inventory).toMatchObject({
      files: 3,
      missing: [],
      orphans: [{ id: orphan, ageDays: 7, kind: 'file' }],
    });
    expect(JSON.stringify(inventory)).not.toContain('tajny-nazev');

    expect(
      await cleanOrphanFiles(connection, certificates!, {
        apply: true,
        now: later,
      }),
    ).toMatchObject({ deleted: 1, keptReferenced: 0 });
    expect(await certificateFiles().countDocuments()).toBe(2);
  });
});
