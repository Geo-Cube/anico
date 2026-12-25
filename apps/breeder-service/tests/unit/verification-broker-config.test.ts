import { expect, it } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  configuredVerificationPublisher,
  natsVerificationPublisher,
} from '../../src/modules/breeders/infrastructure/nats-verification-publisher.js';

it('refuses to start in production without the broker file', () => {
  expect(() => configuredVerificationPublisher({ APP_ENV: 'prod' })).toThrow(
    'BREEDER_VERIFICATION_BROKER_FILE is required',
  );
  expect(() =>
    configuredVerificationPublisher({
      APP_ENV: 'prod',
      BREEDER_VERIFICATION_BROKER_FILE: join(tmpdir(), 'anico-missing.json'),
    }),
  ).toThrow('Invalid verification broker credentials; private values hidden');
});

it('accepts the private broker or an exact loopback endpoint, never a remote development override', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'anico-broker-config-'));
  const file = join(directory, 'broker.json');
  try {
    for (const server of [
      'nats://anico-dev-events:4222',
      'nats://anico-prod-events:4222',
      'nats://127.0.0.1:34567',
    ]) {
      await writeFile(
        file,
        JSON.stringify({
          server,
          user: 'breeder-publisher',
          password: 'a'.repeat(64),
        }),
        { mode: 0o600 },
      );
      const publisher = configuredVerificationPublisher({
        BREEDER_VERIFICATION_BROKER_FILE: file,
      });
      expect(publisher).toBeDefined();
      await publisher!.close();
    }
    for (const server of [
      'nats://example.com:4222',
      'nats://127.0.0.1:0',
      'nats://127.0.0.1:65536',
      'nats://127.0.0.1:4222/path',
      'nats://user:secret@127.0.0.1:4222',
      'nats://127.0.0.1:4222?server=example.com',
      'nats://localhost:4222',
    ]) {
      await writeFile(
        file,
        JSON.stringify({
          server,
          user: 'breeder-publisher',
          password: 'a'.repeat(64),
        }),
      );
      expect(() =>
        configuredVerificationPublisher({
          BREEDER_VERIFICATION_BROKER_FILE: file,
        }),
      ).toThrow(
        'Invalid verification broker credentials; private values hidden',
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('refuses to publish after close without contacting the broker', async () => {
  const publisher = natsVerificationPublisher({
    // na tomto portu broker neběží; publish se k připojení nesmí dostat
    server: 'nats://127.0.0.1:1',
    user: 'breeder-publisher',
    password: 'a'.repeat(64),
  });
  await publisher.close();
  await expect(
    publisher.publish({} as Parameters<typeof publisher.publish>[0]),
  ).rejects.toThrow('Publisher closed');
});
