import { randomUUID } from 'node:crypto';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { startTestMongo } from '../../../../scripts/start-test-mongo.mjs';
import mongoose, { type Connection } from 'mongoose';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { BreederVerifiedEventV2Schema } from '@anico/shared-schemas';
import { loadMigrations } from '../../src/database/registry.js';

const MIGRATION_ID = '20261201120000-breeder-verified-event-v2';
const reviewedAt = new Date('2026-11-10T08:00:00.000Z');

let mongo: MongoMemoryServer;
let connection: Connection;
beforeAll(async () => {
  mongo = await startTestMongo(new MongoMemoryServer());
  connection = await mongoose.createConnection(mongo.getUri()).asPromise();
});
afterAll(async () => {
  await connection?.close();
  await mongo?.stop();
});

/** Chovatel ve tvaru uloženém breeder-service; `event` je obsah outboxu. */
function breeder(
  breederId: string,
  status: 'APPROVED' | 'PENDING' | 'REJECTED',
  options: {
    event?: { schemaVersion: 1 | 2; status: string };
    fixture?: boolean;
    firstName?: string | null;
  } = {},
) {
  const eventId = randomUUID();
  return {
    breederId,
    firstName: options.firstName === undefined ? 'Jana' : options.firstName,
    lastName: 'Nováková',
    isVerified: status === 'APPROVED',
    ...(options.fixture ? { fixture: true } : {}),
    verificationRequest: {
      status,
      reviewedAt: status === 'PENDING' ? null : reviewedAt,
    },
    ...(options.event
      ? {
          verificationEvent: {
            id: eventId,
            status: options.event.status,
            createdAt: reviewedAt,
            delivery: { attempts: 1, publishedAt: reviewedAt },
            event: {
              eventId,
              type: 'breeder.verified',
              schemaVersion: options.event.schemaVersion,
              producer: 'breeder-service',
              occurredAt: reviewedAt.toISOString(),
              data: {
                breederId,
                verifiedAt: reviewedAt.toISOString(),
                ...(options.event.schemaVersion === 2
                  ? { firstName: 'Jana', lastName: 'Nováková' }
                  : {}),
              },
            },
          },
        }
      : {}),
  };
}

it('requeues one new v2 event per approved breeder and is idempotent', async () => {
  const collection = connection.db!.collection('breeders');
  const ids = {
    published: randomUUID(),
    pending: randomUUID(),
    quarantined: randomUUID(),
    missing: randomUUID(),
    current: randomUUID(),
    fixture: randomUUID(),
    nameless: randomUUID(),
    waiting: randomUUID(),
    rejected: randomUUID(),
  };
  await collection.insertMany([
    breeder(ids.published, 'APPROVED', {
      event: { schemaVersion: 1, status: 'published' },
    }),
    breeder(ids.pending, 'APPROVED', {
      event: { schemaVersion: 1, status: 'pending' },
    }),
    breeder(ids.quarantined, 'APPROVED', {
      event: { schemaVersion: 1, status: 'failed' },
    }),
    breeder(ids.missing, 'APPROVED'),
    breeder(ids.current, 'APPROVED', {
      event: { schemaVersion: 2, status: 'published' },
    }),
    breeder(ids.fixture, 'APPROVED', {
      fixture: true,
      event: { schemaVersion: 1, status: 'published' },
    }),
    breeder(ids.nameless, 'APPROVED', {
      firstName: null,
      event: { schemaVersion: 1, status: 'published' },
    }),
    breeder(ids.waiting, 'PENDING'),
    breeder(ids.rejected, 'REJECTED'),
  ]);
  const before = new Map(
    (await collection.find().toArray()).map((doc) => [doc.breederId, doc]),
  );
  const migration = (await loadMigrations()).find(
    (item) => item.id === MIGRATION_ID,
  )!;

  await migration.up(connection);

  const after = new Map(
    (await collection.find().toArray()).map((doc) => [doc.breederId, doc]),
  );
  for (const breederId of [
    ids.published,
    ids.pending,
    ids.quarantined,
    ids.missing,
  ]) {
    const outbox = after.get(breederId)!.verificationEvent;
    const event = BreederVerifiedEventV2Schema.parse(outbox.event);
    // nové eventId, jinak by JetStream zprávu v okně deduplikace zahodil
    expect(event.eventId).not.toBe(
      before.get(breederId)!.verificationEvent?.id,
    );
    expect(outbox).toEqual({
      id: event.eventId,
      status: 'pending',
      createdAt: reviewedAt,
      delivery: { attempts: 0 },
      event: {
        eventId: event.eventId,
        type: 'breeder.verified',
        schemaVersion: 2,
        producer: 'breeder-service',
        occurredAt: reviewedAt.toISOString(),
        data: {
          breederId,
          verifiedAt: reviewedAt.toISOString(),
          firstName: 'Jana',
          lastName: 'Nováková',
        },
      },
    });
  }
  for (const breederId of [
    ids.current,
    ids.fixture,
    ids.nameless,
    ids.waiting,
    ids.rejected,
  ])
    expect(after.get(breederId)).toEqual(before.get(breederId));

  await migration.up(connection);

  expect(
    new Map(
      (await collection.find().toArray()).map((doc) => [doc.breederId, doc]),
    ),
  ).toEqual(after);
});
