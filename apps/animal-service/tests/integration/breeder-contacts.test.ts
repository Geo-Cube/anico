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
        const reply: BreederContactReply = {
          schemaVersion: 1,
          found: true,
          contact,
        };
        message.respond(JSON.stringify(reply));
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
});
