/**
 * auth-service → dev sběrnice → breeder-service a animal-service: smazání účtu požádané přes
 * gateway se po ochranné lhůtě propíše do obou služeb. Broker běží s konfigurací a oprávněními
 * z `infrastructure/src/dev-events.ts`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import {
  AccountDeletionSchema,
  ANIMAL_USER_DELETIONS_CONSUMER,
  BREEDER_USER_DELETIONS_CONSUMER,
  SessionSchema,
  USER_DELETIONS_STREAM,
} from '@anico/shared-schemas';
import { accountClosingJob } from '../../apps/auth-service/src/modules/auth/application/account-deletion.js';
import { deletionDispatcher } from '../../apps/auth-service/src/modules/auth/application/event-dispatcher.js';
import { mongoAccountDeletionRepository } from '../../apps/auth-service/src/modules/auth/infrastructure/account-deletion-repository.js';
import { mongoDeletionOutbox } from '../../apps/auth-service/src/modules/auth/infrastructure/event-outbox.js';
import { natsDeletionPublisher } from '../../apps/auth-service/src/modules/auth/infrastructure/nats-registration-publisher.js';
import { deleteBreederData } from '../../apps/breeder-service/src/modules/breeders/application/delete-breeder-data.js';
import { mongoBreederDataEraser } from '../../apps/breeder-service/src/modules/breeders/infrastructure/breeder-data-eraser.js';
import { gridFsFileStorage as breederFiles } from '../../apps/breeder-service/src/modules/breeders/infrastructure/gridfs-file-storage.js';
import { configuredUserDeletionConsumer as breederConsumer } from '../../apps/breeder-service/src/modules/breeders/infrastructure/nats-user-deletion-consumer.js';
import { gridFsFileStorage as animalFiles } from '../../apps/animal-service/src/files/gridfs-file-storage.js';
import {
  deleteUserData,
  SETTLE_MS,
} from '../../apps/animal-service/src/modules/account-deletion/application/delete-user-data.js';
import { mongoUserAnimalData } from '../../apps/animal-service/src/modules/account-deletion/infrastructure/mongo-user-animal-data.js';
import { configuredUserDeletionConsumer as animalConsumer } from '../../apps/animal-service/src/modules/account-deletion/infrastructure/nats-user-deletion-consumer.js';
import { mongoVerifiedBreeders } from '../../apps/animal-service/src/modules/animal/infrastructure/verified-breeders.js';
import {
  startDevEventsBroker,
  type DevEventsBroker,
} from '../support/broker.js';
import { startStack, type Stack } from '../support/stack.js';
import { eventStreams } from '../../infrastructure/src/dev-events.js';

const logger = pino({ level: 'silent' });
let stack: Stack;
let broker: DevEventsBroker;
const closing: (() => Promise<void>)[] = [];

beforeAll(async () => {
  [stack, broker] = await Promise.all([startStack(), startDevEventsBroker()]);
});
afterAll(async () => {
  for (const close of closing) await close();
  await broker?.close();
  await stack?.close();
});

const wait = { timeout: 15_000, interval: 100 };
const session = async () =>
  SessionSchema.parse(await (await stack.fetch('/api/auth/session')).json());
const settled = async (durable: string) => {
  const info = await broker.manager.consumers.info(
    USER_DELETIONS_STREAM,
    durable,
  );
  expect(info.delivered.stream_seq).toBe(1);
  expect(info.num_pending + info.num_ack_pending).toBe(0);
};

describe('user.deleted mezi auth-service, breeder-service a animal-service', () => {
  it('služba není připravená, dokud neběží její odběr mazání', async () => {
    const { consumers } = eventStreams.find(
      ({ stream }) => stream.name === USER_DELETIONS_STREAM,
    )!;
    for (const { durable_name } of consumers)
      await broker.manager.consumers.delete(
        USER_DELETIONS_STREAM,
        durable_name,
      );
    const unavailable = pino({ level: 'silent' });
    const warn = vi.spyOn(unavailable, 'warn');
    const unused = async () => {
      throw new Error('no event may be delivered');
    };
    const breeder = breederConsumer(
      { BREEDER_VERIFICATION_BROKER_FILE: broker.files.breederPublisher },
      { deleteUserData: unused, logger: unavailable },
    )!;
    const animal = await animalConsumer({
      file: broker.files.animalConsumer,
      deleteUserData: unused,
      logger: unavailable,
    });
    try {
      await vi.waitFor(
        () => expect(warn.mock.calls.length).toBeGreaterThanOrEqual(2),
        wait,
      );
      expect([breeder.isReady(), animal.isReady()]).toEqual([false, false]);
      for (const consumer of consumers)
        await broker.manager.consumers.add(USER_DELETIONS_STREAM, consumer);
      await vi.waitFor(
        () =>
          expect([breeder.isReady(), animal.isReady()]).toEqual([true, true]),
        wait,
      );
    } finally {
      await breeder.close();
      await animal.close();
    }
    expect([breeder.isReady(), animal.isReady()]).toEqual([false, false]);
  });

  it('smaže údaje v obou službách a potvrdí událost až po dokončení', async () => {
    const browser = await stack.login('odchozi-uzivatelka');
    const { userId } = browser;
    expect((await stack.fetch('/api/breeder/breeders/me')).status).toBe(200);
    const animals = stack.connections.animal.db!.collection('animals');
    await animals.insertOne({ ownerUserId: userId, name: 'Argo' });
    const { csrfToken } = await session();
    const requested = await stack.fetch('/api/auth/account/deletion', {
      method: 'POST',
      headers: { 'x-csrf-token': csrfToken },
    });
    const deletion = AccountDeletionSchema.parse(await requested.json());
    expect((await session()).accountDeletion).toEqual(deletion);

    const due = new Date(deletion.scheduledFor);
    const job = accountClosingJob({
      repository: mongoAccountDeletionRepository(stack.connections.auth),
      logger,
      now: () => due,
    });
    expect(await job.once()).toBe(true);
    expect((await stack.fetch('/api/auth/session')).status).toBe(401);
    const publisher = natsDeletionPublisher({
      server: broker.server,
      user: 'auth-publisher',
      password: broker.passwords.authPublisher,
    });
    const dispatcher = deletionDispatcher({
      outbox: mongoDeletionOutbox(stack.connections.auth),
      publisher,
      logger,
    });
    closing.push(() => dispatcher.stop());
    expect(await dispatcher.once()).toBe(true);

    const breeder = breederConsumer(
      { BREEDER_VERIFICATION_BROKER_FILE: broker.files.breederPublisher },
      {
        deleteUserData: deleteBreederData({
          eraser: mongoBreederDataEraser(stack.connections.breeder),
          files: breederFiles(stack.connections.breeder),
        }),
        logger,
      },
    )!;
    closing.push(() => breeder.close());
    // první průchod se odloží; druhý (tady krátce poté) je závěrečný
    const passes: boolean[] = [];
    let elapsed = 0;
    const { animal } = stack.connections;
    const remove = deleteUserData({
      registry: mongoVerifiedBreeders(animal),
      data: mongoUserAnimalData(animal),
      documentFiles: animalFiles(animal, 'animalDocuments'),
      photos: animalFiles(animal, 'animalPhotos'),
      photoVariants: animalFiles(animal, 'animalPhotoVariants'),
      now: () => new Date(due.getTime() + elapsed),
    });
    const consumer = await animalConsumer({
      file: broker.files.animalConsumer,
      async deleteUserData(id) {
        const result = await remove(id);
        passes.push(result.done);
        elapsed = SETTLE_MS;
        return result.done ? result : { done: false, retryInMs: 200 };
      },
      logger,
    });
    closing.push(() => consumer.close());

    await vi.waitFor(() => settled(BREEDER_USER_DELETIONS_CONSUMER), wait);
    await vi.waitFor(() => settled(ANIMAL_USER_DELETIONS_CONSUMER), wait);
    expect(passes).toEqual([false, true]);
    expect(await animals.countDocuments({ ownerUserId: userId })).toBe(0);
    const tombstone = await stack.connections.breeder
      .db!.collection('breeders')
      .findOne({ breederId: userId });
    expect(Object.keys(tombstone!).sort()).toEqual([
      '_id',
      'breederId',
      'deletedAt',
    ]);
    // stejná externí identita založí nový účet s prázdným profilem
    const again = await stack.login('odchozi-uzivatelka');
    expect(again.userId).not.toBe(userId);
    expect((await stack.fetch('/api/breeder/breeders/me')).status).toBe(200);
  });
});
