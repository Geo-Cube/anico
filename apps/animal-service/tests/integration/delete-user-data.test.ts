import { randomUUID } from 'node:crypto';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Types, type Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestMongo } from '../../../../scripts/start-test-mongo.mjs';
import { migrateDatabase } from '../../src/database/engine.js';
import { REFERENCED_BUCKETS } from '../../src/database/file-references.js';
import { largestAnimals } from '../../src/database/largest-animals.js';
import {
  cleanOrphanFiles,
  inventoryBucket,
  ORPHAN_MIN_AGE_MS,
} from '../../src/database/orphan-files.js';
import { loadMigrations } from '../../src/database/registry.js';
import type { FileStorage } from '../../src/files/file-storage.js';
import { gridFsFileStorage } from '../../src/files/gridfs-file-storage.js';
import {
  deleteUserData,
  SETTLE_MS,
} from '../../src/modules/account-deletion/application/delete-user-data.js';
import { mongoUserAnimalData } from '../../src/modules/account-deletion/infrastructure/mongo-user-animal-data.js';
import { mongoVerifiedBreeders } from '../../src/modules/animal/infrastructure/verified-breeders.js';

const leaving = randomUUID();
const staying = randomUUID();
const admin = randomUUID();

describe('smazání údajů zaniklého účtu', () => {
  let mongo: MongoMemoryServer, connection: Connection;
  let documentFiles: FileStorage,
    photos: FileStorage,
    photoVariants: FileStorage;
  let registry: ReturnType<typeof mongoVerifiedBreeders>;
  let now: Date;

  beforeAll(async () => {
    mongo = await startTestMongo(new MongoMemoryServer());
    connection = await mongoose
      .createConnection(mongo.getUri('animal_deletion'))
      .asPromise();
    documentFiles = gridFsFileStorage(connection, 'animalDocuments');
    photos = gridFsFileStorage(connection, 'animalPhotos');
    photoVariants = gridFsFileStorage(connection, 'animalPhotoVariants');
    registry = mongoVerifiedBreeders(connection);
  });
  beforeEach(async () => {
    await connection.dropDatabase();
    await migrateDatabase(connection, await loadMigrations());
    now = new Date();
  });
  afterAll(async () => {
    await connection?.close();
    await mongo?.stop();
  });

  const collection = (name: string) => connection.db!.collection(name);
  const animals = () => collection('animals');
  const verified = (breederId: string) => ({
    eventId: randomUUID(),
    type: 'breeder.verified' as const,
    schemaVersion: 2 as const,
    producer: 'breeder-service' as const,
    occurredAt: now.toISOString(),
    data: {
      breederId,
      verifiedAt: now.toISOString(),
      firstName: 'Jana',
      lastName: 'Tajná',
    },
  });
  const file = {
    content: Buffer.from('obsah'),
    fileName: 'soubor',
    contentType: 'image/jpeg' as const,
  };
  const inquiry = (senderBreederId: string) => ({
    _id: new Types.ObjectId(),
    senderBreederId,
    message: `Zpráva od ${senderBreederId}`,
    status: 'PENDING',
    submittedAt: now,
    decidedAt: null,
  });
  async function createAnimal(
    ownerUserId: string,
    senders: string[] = [],
    extra: object = {},
  ) {
    const version = async (isCurrent: boolean) => ({
      _id: new Types.ObjectId(),
      isCurrent,
      reviewedBy: admin,
      file: { fileReference: await documentFiles.save(file) },
    });
    const { insertedId } = await animals().insertOne({
      ownerUserId,
      name: 'Argo',
      profileRevision: 0,
      documentsRevision: 2,
      // historická i aktuální verze dokladu
      documents: [await version(false), await version(true)],
      photos: [
        {
          _id: new Types.ObjectId(),
          file: { fileReference: await photos.save(file) },
          variants: {
            thumbnail: { fileReference: await photoVariants.save(file) },
            preview: { fileReference: await photoVariants.save(file) },
          },
        },
      ],
      // nabídka bez poptávek je starší záznam bez pole `inquiries`
      offers: [
        { _id: new Types.ObjectId(), inquiries: senders.map(inquiry) },
        { _id: new Types.ObjectId() },
      ],
      ...extra,
    });
    return insertedId;
  }
  const remove = (
    overrides: Partial<Parameters<typeof deleteUserData>[0]> = {},
  ) =>
    deleteUserData({
      registry,
      data: mongoUserAnimalData(connection),
      documentFiles,
      photos,
      photoVariants,
      now: () => now,
      ...overrides,
    })(leaving);
  const fileCounts = () =>
    Promise.all(
      ['animalDocuments', 'animalPhotos', 'animalPhotoVariants'].map((bucket) =>
        collection(`${bucket}.files`).countDocuments(),
      ),
    );

  it('smaže zvířata se soubory, odeslané poptávky, pořadí i projekci a cizí data ponechá', async () => {
    await registry.project(verified(leaving));
    await registry.project(verified(staying));
    await createAnimal(leaving, [staying]);
    // záznam z doby před revizemi
    await createAnimal(leaving, [], {
      profileRevision: null,
      documentsRevision: null,
    });
    await animals().updateMany(
      { documentsRevision: null },
      { $unset: { documentsRevision: '', profileRevision: '' } },
    );
    const kept = await createAnimal(staying, [leaving, admin, leaving]);
    await collection('sentInquiryOrders').insertMany([
      { senderBreederId: leaving },
      { senderBreederId: staying },
    ]);
    const before = (await animals().findOne({ _id: kept }))!;

    expect(await remove()).toEqual({ done: false, retryInMs: SETTLE_MS });

    before.offers[0].inquiries = [before.offers[0].inquiries[1]];
    expect(await animals().find().toArray()).toEqual([before]);
    expect(await fileCounts()).toEqual([2, 1, 2]);
    expect(await registry.isVerified(leaving)).toBe(false);
    expect(await registry.isVerified(staying)).toBe(true);
    expect(
      await collection('sentInquiryOrders').distinct('senderBreederId'),
    ).toEqual([staying]);
  });

  it('závěrečný průchod odstraní i zápis požadavku ověřeného před smazáním; další doručení nic nemění', async () => {
    const started = now;
    await remove();
    // nahrávání začalo před smazáním a zvíře se uložilo až po něm
    await createAnimal(leaving);
    const foreign = await createAnimal(staying, [leaving]);
    now = new Date(started.getTime() + SETTLE_MS);

    expect(await remove()).toEqual({ done: true });

    expect(await animals().distinct('ownerUserId')).toEqual([staying]);
    expect(
      (await animals().findOne({ _id: foreign }))!.offers[0].inquiries,
    ).toEqual([]);
    const tombstone = { _id: leaving, deletedAt: started, completedAt: now };
    expect(await collection('deletedUsers').find().toArray()).toEqual([
      tombstone,
    ]);
    now = new Date(now.getTime() + 60_000);
    expect(await remove()).toEqual({ done: true });
    expect(await collection('deletedUsers').find().toArray()).toEqual([
      tombstone,
    ]);
  });

  it('po pádu mezi smazáním souborů a zvířete opakované doručení smazání dokončí', async () => {
    await createAnimal(leaving);
    const data = mongoUserAnimalData(connection);
    await expect(
      remove({
        data: {
          ...data,
          removeAnimal: () => Promise.reject(new Error('process killed')),
        },
      }),
    ).rejects.toThrow('process killed');
    expect(await animals().countDocuments()).toBe(1);

    await remove();

    expect(await animals().countDocuments()).toBe(0);
    expect(await fileCounts()).toEqual([0, 0, 0]);
  });

  it('nesmaže zvíře, kterému mezitím přibyl soubor, dokud ho také neodstraní', async () => {
    const id = await createAnimal(leaving);
    const data = mongoUserAnimalData(connection);
    let raced = false;
    await remove({
      data: {
        ...data,
        async removeAnimal(animal) {
          if (!raced) {
            raced = true;
            await animals().updateOne(
              { _id: id },
              {
                $set: { profileRevision: 1 },
                $push: {
                  photos: { file: { fileReference: await photos.save(file) } },
                } as never,
              },
            );
          }
          await data.removeAnimal(animal);
        },
      },
    });
    expect(await animals().countDocuments()).toBe(0);
    expect(await fileCounts()).toEqual([0, 0, 0]);
  });

  it('opožděné ani souběžné breeder.verified projekci smazaného účtu neobnoví', async () => {
    await registry.forget(leaving, now);
    await registry.project(verified(leaving));
    expect(await collection('verifiedBreeders').countDocuments()).toBe(0);

    for (let round = 0; round < 15; round++) {
      const breederId = randomUUID();
      await Promise.all([
        registry.project(verified(breederId)),
        registry.forget(breederId, now),
      ]);
      expect(await registry.isVerified(breederId)).toBe(false);
    }
  });

  it('úklid osiřelých souborů je bez apply jen výpis a referenci ověří těsně před smazáním', async () => {
    const [documents] = REFERENCED_BUCKETS;
    await createAnimal(staying);
    const orphan = await documentFiles.save(file);
    const adopted = await documentFiles.save(file);
    // přerušené nahrání: obsah bez záznamu souboru
    const interrupted = await documentFiles.save(file);
    await collection('animalDocuments.files').deleteOne({
      _id: new Types.ObjectId(interrupted),
    });
    const later = new Date(Date.now() + ORPHAN_MIN_AGE_MS + 1000);
    const ids = (files: { id: string }[]) => files.map(({ id }) => id).sort();
    const orphans = [orphan, adopted, interrupted].sort();

    const inventory = await inventoryBucket(connection, documents!, later);
    expect(inventory).toMatchObject({ files: 4, missing: [] });
    expect(ids(inventory.orphans)).toEqual(orphans);

    // mladší než sedm dní se nemaže ani s apply
    expect(
      await cleanOrphanFiles(connection, documents!, { apply: true }),
    ).toMatchObject({ candidates: [], deleted: 0 });
    const dryRun = await cleanOrphanFiles(connection, documents!, {
      apply: false,
      now: later,
    });
    expect(ids(dryRun.candidates)).toEqual(orphans);
    expect(dryRun.deleted).toBe(0);
    expect(await documentFiles.open(orphan)).not.toBeNull();

    // reference vznikne až po sestavení seznamu: zapíše ji první kontrola referencí
    const db = connection.db!;
    const original = db.collection.bind(db);
    let adoptedReference = false;
    db.collection = ((name: string) => {
      const target = original(name);
      if (name !== 'animals') return target;
      const findOne = target.findOne.bind(target);
      target.findOne = (async (...args: Parameters<typeof findOne>) => {
        if (!adoptedReference) {
          adoptedReference = true;
          await target.insertOne({
            ownerUserId: staying,
            documents: [{ file: { fileReference: adopted } }],
          });
        }
        return findOne(...args);
      }) as never;
      return target;
    }) as never;
    try {
      expect(
        await cleanOrphanFiles(connection, documents!, {
          apply: true,
          now: later,
        }),
      ).toMatchObject({ deleted: 2, keptReferenced: 1 });
    } finally {
      db.collection = original as never;
    }
    expect(await documentFiles.open(orphan)).toBeNull();
    expect(await documentFiles.open(adopted)).not.toBeNull();
    expect(
      (await collection('animalDocuments.chunks').distinct('files_id')).length,
    ).toBe(3);
  });

  it('seřadí zvířata podle velikosti dokumentu', async () => {
    const small = await createAnimal(staying);
    const large = await createAnimal(staying, [leaving, admin], {
      description: 'x'.repeat(2000),
    });
    const [first, second] = await largestAnimals(connection);
    expect(first).toMatchObject({
      animalId: large.toString(),
      photos: 1,
      documentVersions: 2,
      offers: 2,
      inquiries: 2,
    });
    expect(second?.animalId).toBe(small.toString());
    expect(first!.bytes - second!.bytes).toBeGreaterThan(2000);
    expect(await largestAnimals(connection, 1)).toHaveLength(1);
  });
});
