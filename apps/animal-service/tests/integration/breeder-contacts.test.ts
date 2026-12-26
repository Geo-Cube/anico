import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { connect, type NatsConnection } from '@nats-io/transport-node';
import {
  BREEDER_CONTACT_QUEUE,
  BREEDER_CONTACT_SUBJECT,
  type BreederContactReply,
} from '@anico/shared-schemas';
import { prepareTestBroker } from '../../../../scripts/prepare-test-broker.mjs';
import {
  configuredBreederContacts,
  natsBreederContacts,
  type ClosableBreederContacts,
} from '../../src/modules/offers/infrastructure/nats-breeder-contacts.js';

const password = 'a'.repeat(64);
const contact = {
  firstName: 'Olga',
  lastName: 'Vlastníková',
  emailAddress: 'olga@example.test',
  breedingStationName: 'Od Olgy',
};
async function freePort() {
  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = (socket.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
}

describe('breeder contacts over real NATS', () => {
  let binary: string, folder: string, server: string, port: number;
  let broker: ChildProcess | undefined, admin: NatsConnection | undefined;
  let contacts: ClosableBreederContacts | undefined;
  /** Tělo odpovědi „breeder-service“; `undefined` = na dotaz nikdo neodpoví. */
  const found: BreederContactReply = { schemaVersion: 1, found: true, contact };
  let reply: string | undefined = JSON.stringify(found);
  const requests: unknown[] = [];
  // Broker přijme `animal-consumer` jen s heslem `accepted`; místo breeder-service odpovídá admin.
  async function start(accepted: string) {
    await writeFile(
      join(folder, 'server.json'),
      JSON.stringify({
        listen: `127.0.0.1:${port}`,
        authorization: {
          users: [
            { user: 'admin', password },
            {
              user: 'animal-consumer',
              password: accepted,
              permissions: {
                publish: { allow: [BREEDER_CONTACT_SUBJECT] },
                subscribe: { allow: ['_INBOX.animal-consumer.>'] },
              },
            },
          ],
        },
      }),
      { mode: 0o600 },
    );
    broker = spawn(binary, ['--config', join(folder, 'server.json')], {
      stdio: 'ignore',
    });
    broker.on('error', () => {});
    for (let attempt = 0; attempt < 80 && !admin; attempt++) {
      try {
        admin = await connect({
          servers: server,
          user: 'admin',
          pass: password,
          reconnect: false,
          timeout: 200,
        });
      } catch {
        // Skutečný proces NATS se spouští mimo JS časovače; čekáme omezeně na dostupnost TCP.
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    if (!admin) throw new Error('Broker startup failed');
    admin.subscribe(BREEDER_CONTACT_SUBJECT, {
      queue: BREEDER_CONTACT_QUEUE,
      callback: (error, message) => {
        if (error) return;
        requests.push(message.json());
        if (reply !== undefined) message.respond(reply);
      },
    });
    await admin.flush();
  }
  async function stop() {
    await admin?.close();
    admin = undefined;
    if (broker && broker.exitCode === null) {
      const exited = once(broker, 'exit');
      broker.kill('SIGTERM');
      await exited;
    }
    broker = undefined;
  }
  beforeAll(async () => {
    binary = await prepareTestBroker();
    folder = await mkdtemp(join(tmpdir(), 'animal-contacts-'));
    port = await freePort();
    server = `nats://127.0.0.1:${port}`;
  });
  afterEach(async () => {
    await contacts?.close();
    contacts = undefined;
    reply = JSON.stringify(found);
    requests.length = 0;
    await stop();
  });
  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('opens a new connection on the next request after the previous one closed for good', async () => {
    await start(password);
    const breederId = randomUUID();
    const current = natsBreederContacts({
      credentials: { server, user: 'animal-consumer', password },
      timeoutMs: 500,
    });
    contacts = current;
    expect(await current.find(breederId)).toStrictEqual(contact);

    // Broker po restartu heslo odmítá: klient po opakovaném zamítnutí reconnect vzdá a spojení
    // definitivně zavře. Dokud reconnect běží, dotazy jen vyprší.
    await stop();
    await start('b'.repeat(64));
    await vi.waitFor(
      () =>
        expect(current.find(breederId)).rejects.toThrow(
          /closed|authorization/i,
        ),
      { timeout: 10_000, interval: 100 },
    );

    await stop();
    await start(password);
    expect(await current.find(breederId)).toStrictEqual(contact);
  }, 30_000);

  it('asks with the breeder id only and maps a reply without a verified profile to null', async () => {
    await start(password);
    reply = JSON.stringify({ schemaVersion: 1, found: false });
    const breederId = randomUUID();
    contacts = natsBreederContacts({
      credentials: { server, user: 'animal-consumer', password },
      timeoutMs: 500,
    });

    expect(await contacts.find(breederId)).toBeNull();
    expect(requests).toStrictEqual([{ schemaVersion: 1, breederId }]);
  });

  it('rejects a reply outside the contract instead of passing extra personal data on', async () => {
    await start(password);
    reply = JSON.stringify({
      ...found,
      contact: { ...contact, breedingStationNumber: 'CZ-123' },
    });
    contacts = natsBreederContacts({
      credentials: { server, user: 'animal-consumer', password },
      timeoutMs: 500,
    });

    await expect(contacts.find(randomUUID())).rejects.toThrow(
      /breedingStationNumber/,
    );
  });

  it('fails the request when breeder-service does not answer in time', async () => {
    await start(password);
    reply = undefined;
    contacts = natsBreederContacts({
      credentials: { server, user: 'animal-consumer', password },
      timeoutMs: 200,
    });

    await expect(contacts.find(randomUUID())).rejects.toThrow(/timeout/i);
    expect(requests).toHaveLength(1);
  });

  it('retries the connection on the next request after the broker was unreachable', async () => {
    const current = natsBreederContacts({
      credentials: { server, user: 'animal-consumer', password },
      timeoutMs: 500,
    });
    contacts = current;
    await expect(current.find(randomUUID())).rejects.toThrow();

    await start(password);
    expect(await current.find(randomUUID())).toStrictEqual(contact);
  });

  it('refuses further requests once closed', async () => {
    await start(password);
    const current = natsBreederContacts({
      credentials: { server, user: 'animal-consumer', password },
      timeoutMs: 500,
    });
    contacts = current;
    expect(await current.find(randomUUID())).toStrictEqual(contact);

    await current.close();
    await expect(current.find(randomUUID())).rejects.toThrow(/closed/);
    expect(requests).toHaveLength(1);
  });

  describe('configuredBreederContacts', () => {
    it('without a configured file only warns and every request fails as unavailable', async () => {
      const warnings: string[] = [];
      const current = await configuredBreederContacts({
        file: undefined,
        logger: { warn: (message) => void warnings.push(message) },
      });

      expect(warnings).toEqual([
        'ANIMAL_VERIFICATION_BROKER_FILE is not set; inquiry contacts are unavailable',
      ]);
      await expect(current.find(randomUUID())).rejects.toThrow(
        'Breeder contacts are not configured',
      );
      await expect(current.close()).resolves.toBeUndefined();
    });

    it('reads the broker credentials from the file and asks breeder-service', async () => {
      await start(password);
      const file = join(folder, 'credentials.json');
      await writeFile(
        file,
        JSON.stringify({ server, user: 'animal-consumer', password }),
        { mode: 0o600 },
      );
      const warnings: string[] = [];
      contacts = await configuredBreederContacts({
        file,
        logger: { warn: (message) => void warnings.push(message) },
      });

      expect(await contacts.find(randomUUID())).toStrictEqual(contact);
      expect(warnings).toEqual([]);
    });

    it('rejects an invalid credentials file with a generic error', async () => {
      const file = join(folder, 'invalid-credentials.json');
      await writeFile(
        file,
        JSON.stringify({ server, user: 'admin', password }),
        { mode: 0o600 },
      );

      await expect(
        configuredBreederContacts({ file, logger: { warn: () => {} } }),
      ).rejects.toThrow('Invalid animal verification broker credentials file');
    });
  });
});
