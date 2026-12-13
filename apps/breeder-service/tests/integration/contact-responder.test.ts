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
  BREEDER_CONTACT_SUBJECT,
  BREEDER_VERIFIED_SUBJECT,
  BreederContactReplySchema,
} from '@anico/shared-schemas';
import { prepareTestBroker } from '../../../../scripts/prepare-test-broker.mjs';
import type { BreederContact } from '../../src/modules/breeders/domain/breeder.js';
import {
  natsContactResponder,
  type ContactResponder,
} from '../../src/modules/breeders/infrastructure/nats-contact-responder.js';

const password = 'a'.repeat(64);
const logger = { warn: () => undefined, error: () => undefined };
const contact: BreederContact = {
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

describe('contact responder over real NATS', () => {
  let binary: string, folder: string, server: string, port: number;
  let broker: ChildProcess | undefined, admin: NatsConnection | undefined;
  let responder: ContactResponder | undefined;
  // oprávnění `breeder-publisher` odpovídají brokeru v infrastructure/src/dev-events.ts;
  // `contactAllowed: false` je broker se starou konfigurací bez odběru dotazů na kontakt
  const writeConfig = (contactAllowed: boolean) =>
    writeFile(
      join(folder, 'server.json'),
      JSON.stringify({
        listen: `127.0.0.1:${port}`,
        authorization: {
          users: [
            { user: 'admin', password },
            {
              user: 'breeder-publisher',
              password,
              permissions: {
                publish: { allow: [BREEDER_VERIFIED_SUBJECT] },
                subscribe: {
                  allow: [
                    '_INBOX.breeder-publisher.>',
                    ...(contactAllowed ? [BREEDER_CONTACT_SUBJECT] : []),
                  ],
                },
                allow_responses: { max: 1, expires: '5s' },
              },
            },
          ],
        },
      }),
      { mode: 0o600 },
    );
  beforeAll(async () => {
    binary = await prepareTestBroker();
    folder = await mkdtemp(join(tmpdir(), 'breeder-contacts-'));
    port = await freePort();
    server = `nats://127.0.0.1:${port}`;
    await writeConfig(true);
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
  });
  afterEach(async () => {
    await responder?.close();
    responder = undefined;
  });
  afterAll(async () => {
    await admin?.close();
    if (broker && broker.exitCode === null) {
      const exited = once(broker, 'exit');
      broker.kill('SIGTERM');
      await exited;
    }
    await rm(folder, { recursive: true, force: true });
  });
  const ask = async (breederId: string, timeout: number) =>
    BreederContactReplySchema.parse(
      (
        await admin!.request(
          BREEDER_CONTACT_SUBJECT,
          JSON.stringify({ schemaVersion: 1, breederId }),
          { timeout },
        )
      ).json(),
    );

  it('stops taking requests on close and still answers the ones already accepted', async () => {
    const breederId = randomUUID();
    let release!: (value: BreederContact) => void;
    let accepted!: () => void;
    const lookup = new Promise<void>((resolve) => {
      accepted = resolve;
    });
    const current = natsContactResponder({
      credentials: { server, user: 'breeder-publisher', password },
      // čtení profilu přijatého dotazu běží, dokud jej test nepustí
      findContact: async (id) => {
        if (id !== breederId) return null;
        accepted();
        return new Promise<BreederContact>((resolve) => {
          release = resolve;
        });
      },
      logger,
    });
    responder = current;
    await vi.waitFor(
      () =>
        expect(ask(randomUUID(), 500)).resolves.toStrictEqual({
          schemaVersion: 1,
          found: false,
        }),
      { timeout: 5_000, interval: 50 },
    );

    const answer = ask(breederId, 5_000);
    await lookup;
    let stopped = false;
    const closing = current.close().then(() => {
      stopped = true;
    });
    // nové dotazy instance už nepřijímá (ve frontě by je převzala jiná instance)
    await vi.waitFor(
      () => expect(ask(randomUUID(), 500)).rejects.toThrow(/no responders/),
      { timeout: 5_000, interval: 50 },
    );
    // Čtení profilu trvá déle než samotné zavírání spojení. Že close() na rozpracovanou odpověď
    // čeká, lze ukázat jen omezeným čekáním: skutečný broker falešné časovače neřídí.
    await Promise.race([
      closing,
      new Promise((resolve) => setTimeout(resolve, 300)),
    ]);
    expect(stopped).toBe(false);

    release(contact);
    await expect(answer).resolves.toStrictEqual({
      schemaVersion: 1,
      found: true,
      contact,
    });
    await closing;
  });

  it('subscribes again once the broker grants contact permissions after a refusal', async () => {
    // broker se starou konfigurací odběr odmítne; spojení samo zůstane otevřené
    await writeConfig(false);
    broker!.kill('SIGHUP');
    const error = vi.fn();
    try {
      responder = natsContactResponder({
        credentials: { server, user: 'breeder-publisher', password },
        findContact: async () => contact,
        logger: { warn: () => undefined, error },
      });
      await vi.waitFor(
        () =>
          expect(error).toHaveBeenCalledWith(
            'Breeder contact subscription refused; retrying with backoff',
          ),
        { timeout: 5_000, interval: 50 },
      );
      await expect(ask(randomUUID(), 300)).rejects.toThrow(/no responders/);
    } finally {
      // nasazení oprávnění brokeru: bez restartu breeder-service musí kontakt začít odpovídat
      await writeConfig(true);
      broker!.kill('SIGHUP');
    }
    await vi.waitFor(
      () =>
        expect(ask(randomUUID(), 500)).resolves.toStrictEqual({
          schemaVersion: 1,
          found: true,
          contact,
        }),
      { timeout: 10_000, interval: 100 },
    );
  }, 20_000);
});
