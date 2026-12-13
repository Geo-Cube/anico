/**
 * animal-service → breeder-service přes NATS request-reply (UC-10, ADR-0010): skutečný
 * nats-server s uživateli a oprávněními z `infrastructure/src/dev-events.ts`, odpovídání
 * breeder-service nad jeho MongoDB a dotaz animal-service se stejnými credentials soubory
 * jako na devu. Autorizaci účastníka poptávky testuje animal-service (`inquiry-contact`).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import mongoose, { type Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { pino } from 'pino';
import { connect } from '@nats-io/transport-node';
import { BREEDER_CONTACT_SUBJECT } from '@anico/shared-schemas';
import { startTestMongo } from '../../scripts/start-test-mongo.mjs';
import { mongooseBreederRepository } from '../../apps/breeder-service/src/modules/breeders/infrastructure/mongoose-breeder-repository.js';
import { getBreederContact } from '../../apps/breeder-service/src/modules/breeders/application/get-breeder-contact.js';
import {
  configuredContactResponder,
  type ContactResponder,
} from '../../apps/breeder-service/src/modules/breeders/infrastructure/nats-contact-responder.js';
import {
  configuredBreederContacts,
  type ClosableBreederContacts,
} from '../../apps/animal-service/src/modules/offers/infrastructure/nats-breeder-contacts.js';
import {
  startDevEventsBroker,
  type DevEventsBroker,
} from '../support/broker.js';

const logger = pino({ level: 'silent' });
const CONTACT = {
  firstName: 'Olga',
  lastName: 'Vlastníková',
  emailAddress: 'olga@example.test',
  breedingStationName: 'Od Olgy',
};

let broker: DevEventsBroker;
let mongo: MongoMemoryServer;
let connection: Connection;
let responder: ContactResponder | undefined;
let contacts: ClosableBreederContacts;

/** Dokument chovatele, jak ho ukládá breeder-service; číslo stanice se nesmí předat. */
async function storeBreeder(overrides: Record<string, unknown> = {}) {
  const breederId = randomUUID();
  await connection.db!.collection('breeders').insertOne({
    breederId,
    ...CONTACT,
    breedingStationNumber: 'SENTINEL-CISLO-STANICE',
    isVerified: true,
    verificationRequest: null,
    ...overrides,
  });
  return breederId;
}

beforeAll(async () => {
  [broker, mongo] = await Promise.all([
    startDevEventsBroker(),
    startTestMongo(new MongoMemoryServer()),
  ]);
  connection = await mongoose
    .createConnection(mongo.getUri('anico_breeder_contact_contract'))
    .asPromise();
  // obě strany složené jako v server.ts, s credentials soubory účtů z dev konfigurace
  responder = configuredContactResponder(
    { BREEDER_VERIFICATION_BROKER_FILE: broker.files.breederPublisher },
    {
      findContact: getBreederContact(mongooseBreederRepository(connection)),
      logger,
    },
  );
  contacts = await configuredBreederContacts({
    file: broker.files.animalConsumer,
    logger,
  });
});
afterAll(async () => {
  await contacts?.close();
  await responder?.close();
  await broker?.close();
  await connection?.close();
  await mongo?.stop();
});

describe('kontakt chovatele mezi animal-service a breeder-service (NATS)', () => {
  it('vrátí jen čtyři pole kontaktu ověřeného chovatele', async () => {
    const breederId = await storeBreeder();
    // odpovídání se k brokeru připojuje na pozadí
    const contact = await vi.waitFor(() => contacts.find(breederId), {
      timeout: 10_000,
      interval: 100,
    });
    expect(contact).toStrictEqual(CONTACT);
  });

  it('čte při každém dotazu aktuální profil (změna e-mailu se projeví hned)', async () => {
    const breederId = await storeBreeder();
    expect((await contacts.find(breederId))?.emailAddress).toBe(
      'olga@example.test',
    );
    await connection
      .db!.collection('breeders')
      .updateOne(
        { breederId },
        { $set: { emailAddress: 'nova@example.test' } },
      );
    expect((await contacts.find(breederId))?.emailAddress).toBe(
      'nova@example.test',
    );
  });

  it('neověřenému ani neexistujícímu chovateli kontakt nevrátí', async () => {
    expect(await contacts.find(await storeBreeder({ isVerified: false }))).toBe(
      null,
    );
    expect(await contacts.find(randomUUID())).toBeNull();
  });

  it('jiný účet sběrnice se na kontakt nezeptá ani dotazy neodposlouchává', async () => {
    const breederId = await storeBreeder();
    const auth = await connect({
      servers: broker.server,
      user: 'auth-publisher',
      pass: broker.passwords.authPublisher,
      inboxPrefix: '_INBOX.auth-publisher',
      reconnect: false,
    });
    const animal = await connect({
      servers: broker.server,
      user: 'animal-consumer',
      pass: broker.passwords.animalConsumer,
      inboxPrefix: '_INBOX.animal-consumer',
      reconnect: false,
    });
    try {
      await expect(
        auth.request(
          BREEDER_CONTACT_SUBJECT,
          JSON.stringify({ schemaVersion: 1, breederId }),
          { timeout: 1_000 },
        ),
      ).rejects.toThrow();
      const eavesdrop = animal.subscribe(BREEDER_CONTACT_SUBJECT);
      expect(await eavesdrop.closed).toBeInstanceOf(Error);
    } finally {
      await auth.close();
      await animal.close();
    }
  });

  it('bez běžící breeder-service dotaz rychle selže (animal-service vrátí 503)', async () => {
    await responder?.close();
    responder = undefined;
    const breederId = await storeBreeder();
    const started = Date.now();
    await expect(contacts.find(breederId)).rejects.toThrow();
    // „no responders“ přijde hned, ne až po vypršení čekání (2 s)
    expect(Date.now() - started).toBeLessThan(1_500);
  });
});
