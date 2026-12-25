import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { connect, type NatsConnection } from '@nats-io/transport-node';
import {
  jetstream,
  jetstreamManager,
  type StreamConfig,
} from '@nats-io/jetstream';
import { prepareTestBroker } from '../../scripts/prepare-test-broker.mjs';
import {
  devEventsConfiguration,
  devRegistrationStream,
  devUserDeletionStream,
  eventStreams,
} from '../src/dev-events.js';
import { reconcileEventStreams } from '../src/event-streams.js';

test(
  'existing streams only gain expiration, data and permissions stay scoped',
  { timeout: 120_000 },
  async () => {
    const folder = await mkdtemp(join(tmpdir(), 'anico-event-streams-'));
    const listener = createServer().listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const { port } = listener.address() as AddressInfo;
    listener.close();
    await once(listener, 'close');
    const passwords = {
      adminPassword: 'a'.repeat(64),
      publisherPassword: 'b'.repeat(64),
      breederPublisherPassword: 'c'.repeat(64),
      animalConsumerPassword: 'd'.repeat(64),
    };
    const { http: _http, ...configuration } = devEventsConfiguration(
      passwords,
      'prod',
    );
    await writeFile(
      join(folder, 'server.json'),
      JSON.stringify({
        ...configuration,
        listen: `127.0.0.1:${port}`,
        jetstream: { ...configuration.jetstream, store_dir: folder },
      }),
    );
    const child = spawn(
      await prepareTestBroker(),
      ['-c', join(folder, 'server.json')],
      { stdio: 'ignore' },
    );
    const exited = once(child, 'exit');
    const connections: NatsConnection[] = [];
    const login = async (user: string, pass: string) => {
      for (let attempt = 0; ; attempt++)
        try {
          const connection = await connect({
            servers: `nats://127.0.0.1:${port}`,
            user,
            pass,
            inboxPrefix: `_INBOX.${user}`,
            reconnect: false,
            timeout: 1000,
          });
          connections.push(connection);
          return connection;
        } catch (error) {
          if (attempt === 50) throw error;
          await delay(100);
        }
    };
    try {
      const manager = await jetstreamManager(
        await login('events-admin', passwords.adminPassword),
      );
      // Dnešní dev: registrace bez expirace a s nedoručenou zprávou.
      await manager.streams.add({
        ...devRegistrationStream,
        max_age: 0,
      } as Partial<StreamConfig> & { name: string });
      const auth = jetstream(
        await login('auth-publisher', passwords.publisherPassword),
      );
      await auth.publish(devRegistrationStream.subjects[0]!, 'kept');
      await assert.rejects(
        reconcileEventStreams(manager, eventStreams, { verify: true }),
        /review required/,
      );
      assert.equal(
        (await reconcileEventStreams(manager, eventStreams)).changed,
        true,
      );
      const migrated = await manager.streams.info(devRegistrationStream.name);
      assert.equal(migrated.config.max_age, devRegistrationStream.max_age);
      assert.equal(migrated.state.messages, 1);
      assert.equal(
        (await reconcileEventStreams(manager, eventStreams, { verify: true }))
          .changed,
        false,
      );

      await auth.publish(devUserDeletionStream.subjects[0]!, 'deleted');
      const breeder = jetstream(
        await login('breeder-publisher', passwords.breederPublisherPassword),
      );
      const animal = jetstream(
        await login('animal-consumer', passwords.animalConsumerPassword),
        { timeout: 500 },
      );
      for (const [client, durable] of [
        [breeder, 'breeder-user-deletions'],
        [animal, 'animal-user-deletions'],
      ] as const) {
        const consumer = await client.consumers.get(
          devUserDeletionStream.name,
          durable,
        );
        const message = await consumer.next({ expires: 2000 });
        assert.equal(message?.string(), 'deleted');
        assert.equal(await message!.ackAck(), true);
      }
      await assert.rejects(
        animal.consumers.get(
          devUserDeletionStream.name,
          'breeder-user-deletions',
        ),
      );
      await assert.rejects(
        animal.publish(devUserDeletionStream.subjects[0]!, 'forged'),
      );

      // Jiná odchylka než chybějící expirace se nikdy nepřepíše.
      const { config } = await manager.streams.info(devUserDeletionStream.name);
      await manager.streams.update(config.name, {
        ...config,
        max_bytes: config.max_bytes / 2,
      });
      await assert.rejects(
        reconcileEventStreams(manager, eventStreams),
        /review required/,
      );
    } finally {
      await Promise.all(connections.map((connection) => connection.close()));
      child.kill('SIGTERM');
      await exited;
      await rm(folder, { recursive: true, force: true });
    }
  },
);
