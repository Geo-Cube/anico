import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadRemoteWorkspaces } from '../dev-workspace.mjs';
import { startTestMongo } from '../start-test-mongo.mjs';
import {
  remoteDevelopmentConfig,
  remoteDevelopmentServices,
  redactRemoteLog,
  remoteServiceMetadata,
  remoteServiceName,
  remoteArguments,
} from '../remote-dev-config.mjs';

const settings = { hostname: 'db-dev.anico.online', localPort: 27018 };
const valid =
  'MONGODB_URI=mongodb://dev_example:example-only@127.0.0.1:27018/anico_breeding_example?authSource=anico_breeding_example\nPORT=3000';
test('remote dev keeps apps local and passes credentials only as runtime environment', () => {
  const result = remoteDevelopmentConfig(
    valid + '\nHOST=0.0.0.0\nNODE_ENV=production',
    settings,
  );
  assert.equal(result.env.HOST, '127.0.0.1');
  assert.equal(result.env.NODE_ENV, 'development');
  assert.equal(result.database, 'anico_breeding_example');
});
test('direct servers, root accounts and shared app databases are rejected', () => {
  for (const invalid of [
    valid.replace('127.0.0.1', 'example.com'),
    valid.replace('dev_example:', 'anico_root:'),
    valid.replaceAll('anico_breeding_example', 'anico_breeding'),
    valid.replace('27018', '27017'),
    valid.replace('authSource=anico_breeding_example', 'authSource=admin'),
  ])
    assert.throws(() => remoteDevelopmentConfig(invalid, settings));
});
test('conflicting ports and unexpected endpoints are rejected', () => {
  assert.throws(() =>
    remoteDevelopmentConfig(valid.replace('3000', '27018'), settings),
  );
  assert.throws(() =>
    remoteDevelopmentConfig(valid, { ...settings, hostname: 'example.com' }),
  );
});
test('errors do not expose MongoDB connection strings', () => {
  assert.equal(
    redactRemoteLog('Failed mongodb://user:example@localhost/db'),
    'Failed [MongoDB URI hidden]',
  );
  assert.equal(
    redactRemoteLog(
      'https://db-dev.anico.online/cdn-cgi/access/cli?token=example-only',
    ),
    '[Cloudflare login opened in browser; private parameters hidden]',
  );
});

test('integration tests cannot use remote or configured MongoDB', async () => {
  for (const [name, value] of [
    ['ANICO_DEV_SERVICE', 'animal-service'],
    ['TEST_MONGODB_URI', 'mongodb://127.0.0.1:27018/test'],
    ['MONGODB_URI', 'mongodb://127.0.0.1:27018/test'],
  ]) {
    const previous = process.env[name];
    process.env[name] = value;
    try {
      await assert.rejects(
        () =>
          startTestMongo({
            start: async () => undefined,
          }),
        /MongoMemoryServer; remote or configured MongoDB is forbidden/,
      );
    } finally {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    }
  }
});

test('selected service reuses credentials/authSource but isolates database and application port', () => {
  const service = remoteServiceMetadata(
    'auth-service',
    {
      name: '@anico/auth-service',
      scripts: { dev: 'tsx watch src/server.ts' },
      dependencies: { mongoose: '*' },
    },
    'PORT=3001',
  );
  const config = remoteDevelopmentConfig(valid, settings, service);
  const uri = new URL(config.env.MONGODB_URI);
  assert.equal(config.database, 'anico_auth_example');
  assert.equal(uri.pathname, '/anico_auth_example');
  assert.equal(uri.username, 'dev_example');
  assert.equal(uri.password, 'example-only');
  assert.equal(uri.searchParams.get('authSource'), 'anico_breeding_example');
  assert.equal(config.port, 3001);
  assert.equal(remoteServiceName('auth'), 'auth-service');
  assert.equal(remoteArguments(['--service', 'auth']).service, 'auth-service');
  assert.equal(
    remoteArguments(['--service=auth', '--use-running-tunnel']).reuse,
    true,
  );
  for (const value of [undefined, '../auth', '@anico/auth', 'auth;echo'])
    assert.throws(() => remoteServiceName(value));
  assert.throws(() =>
    remoteServiceMetadata(
      'auth-service',
      { name: '@anico/other-service' },
      'PORT=3001',
    ),
  );
  assert.throws(() =>
    remoteServiceMetadata(
      'auth-service',
      {
        name: '@anico/auth-service',
        scripts: { dev: 'x' },
        dependencies: { mongoose: '*' },
      },
      'PORT=22',
    ),
  );
});

test('animal service accepts existing credentials or a service URI and never changes the auth database', () => {
  const service = remoteServiceMetadata(
    'animal-service',
    {
      name: '@anico/animal-service',
      scripts: { dev: 'tsx watch src/server.ts' },
      dependencies: { mongoose: '*' },
    },
    'PORT=3002',
  );
  const tom = valid.replaceAll('example', 'tom_606');
  const original = remoteDevelopmentConfig(tom, settings, service);
  assert.equal(original.database, 'anico_animal_tom_606');
  const uri = new URL(original.env.MONGODB_URI);
  assert.equal(uri.searchParams.get('authSource'), 'anico_breeding_tom_606');
  assert.equal(
    remoteDevelopmentConfig(`MONGODB_URI=${uri.href}`, settings, service)
      .database,
    original.database,
  );
  uri.pathname = '/anico_animal_another_developer';
  assert.throws(() =>
    remoteDevelopmentConfig(`MONGODB_URI=${uri.href}`, settings, service),
  );
});

test('database commands allow only named tasks and explicit recovery flags', async () => {
  const { remoteArguments } = await import('../remote-dev-config.mjs');
  assert.equal(remoteArguments([]).command, undefined);
  assert.equal(remoteArguments(['--check']).check, true);
  assert.equal(
    remoteArguments(['--db=migrate', '--use-running-tunnel']).reuse,
    true,
  );
  assert.deepEqual(
    remoteArguments(['--db', 'migrate', '--retry', 'migration-id']).extra,
    ['--retry', 'migration-id'],
  );
  assert.deepEqual(
    remoteArguments(['--db=reset', '--confirm=anico_breeding_example']).extra,
    ['--confirm', 'anico_breeding_example'],
  );
  assert.deepEqual(
    remoteArguments(['--db=unlock', '--owner', 'owner-id', '--confirm', 'db'])
      .extra,
    ['--confirm', 'db', '--owner', 'owner-id'],
  );
  for (const args of [
    ['--db=drop'],
    ['--test-integration'],
    ['--db=migrate', '--check'],
    ['--db'],
    ['--check=true'],
    ['--db=migrate', '--db=status'],
    ['--use-running-tunnel'],
    ['--db=reset'],
    ['--db=reset', '--confirm', 'db', '--use-running-tunnel'],
    ['--db=status', '--retry', 'id'],
    ['--db=status', '--owner', 'id'],
    ['--db=seed', '--confirm', 'db'],
    ['--db=seed', '--shared'],
    ['--db=unlock'],
  ])
    assert.throws(() => remoteArguments(args));
});

const root = fileURLToPath(new URL('../../', import.meta.url));

test('workspace metadata parses explicit paired local services without URL mapping', () => {
  const services = loadRemoteWorkspaces(root, 'animal-service');
  assert.deepEqual(
    services.map(({ name, port }) => ({ name, port })),
    [
      { name: 'animal-service', port: 3002 },
      { name: 'breeder-service', port: 3003 },
    ],
  );
  assert.deepEqual(services[0].developmentServices, ['breeder-service']);
  const manifest = {
    name: '@anico/animal-service',
    scripts: { dev: 'tsx watch src/server.ts' },
    dependencies: { mongoose: '*' },
  };
  for (const declaration of [
    null,
    {},
    'breeder-service',
    ['../breeder-service'],
    ['breeder'],
    ['animal-service'],
    ['breeder-service', 'breeder-service'],
    [3003],
  ])
    assert.throws(() =>
      remoteServiceMetadata(
        'animal-service',
        { ...manifest, anicoDevServices: declaration },
        'PORT=3002',
      ),
    );
});

test('paired config uses distinct personal databases and ports without HTTP coupling', () => {
  const services = loadRemoteWorkspaces(root, 'animal-service');
  for (const text of [
    valid,
    valid.replace('/anico_breeding_example?', '/anico_animal_example?'),
  ]) {
    const [animal, breeder] = remoteDevelopmentServices(
      `${text}\nMIGRATE_ON_START=true`,
      settings,
      services,
    );
    assert.equal(animal.database, 'anico_animal_example');
    assert.equal(breeder.database, 'anico_breeder_example');
    assert.equal(animal.env.PORT, '3002');
    assert.equal(breeder.env.PORT, '3003');
    for (const config of [animal, breeder]) {
      const uri = new URL(config.env.MONGODB_URI);
      assert.equal(uri.pathname, `/${config.database}`);
      assert.equal(uri.username, 'dev_example');
      assert.equal(uri.password, 'example-only');
      assert.equal(uri.port, '27018');
      assert.equal(
        uri.searchParams.get('authSource'),
        'anico_breeding_example',
      );
      assert.equal(config.env.MIGRATE_ON_START, 'true');
      assert.equal(config.env.HOST, '127.0.0.1');
    }
  }
});

test('single-service launch config stays unchanged without a declaration', () => {
  const services = loadRemoteWorkspaces(root, 'breeder-service');
  assert.equal(services.length, 1);
  assert.deepEqual(services[0].developmentServices, []);
  const [config] = remoteDevelopmentServices(valid, settings, services);
  assert.deepEqual(config, {
    service: services[0],
    ...remoteDevelopmentConfig(valid, settings, services[0]),
  });
});

test('paired config rejects duplicate ports and missing dependencies before launch', () => {
  const services = loadRemoteWorkspaces(root, 'animal-service');
  assert.throws(
    () =>
      remoteDevelopmentServices(valid, settings, [
        services[0],
        { ...services[1], port: services[0].port },
      ]),
    /ports must be distinct/,
  );
  assert.throws(
    () => remoteDevelopmentServices(valid, settings, [services[0]]),
    /Missing local dependency breeder-service/,
  );
});
