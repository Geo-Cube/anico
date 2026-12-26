import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  databaseCredentialsSchema,
  reconcileDatabaseCredentials,
  reconcileProdDatabaseCredentials,
  prodDatabaseCredentialsSchema,
  prodDatabaseSettingsSchema,
  databaseProvisioningAccounts,
  discoverDatabaseServices,
} from '../src/dev-database.js';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const members = [
  { login: 'Example-One', email: 'one@example.com' },
  { login: 'Example-Two', email: 'two@example.com' },
];
function passwords() {
  let counter = 0;
  return () => (++counter).toString(16).padStart(64, '0');
}
test('every developer and deployed service receive separate accounts and databases', () => {
  const result = reconcileDatabaseCredentials(members, undefined, passwords());
  assert.ok(!('app' in result));
  assert.deepEqual(
    result.developers.map((member) => member.database),
    ['anico_breeding_example_one', 'anico_breeding_example_two'],
  );
  assert.equal(
    new Set([
      result.root.password,
      ...Object.values(result.services ?? {}).map((value) => value.password),
      ...result.developers.map((member) => member.password),
    ]).size,
    5,
  );
});
test('repeated provisioning preserves passwords and database identifiers', () => {
  const first = reconcileDatabaseCredentials(members, undefined, passwords());
  assert.deepEqual(
    reconcileDatabaseCredentials(members, first, () => {
      throw new Error('Must not regenerate passwords');
    }),
    first,
  );
});
test('stored credentials with the retired app account are read and reconciled into the current shape', () => {
  const current = reconcileDatabaseCredentials(members, undefined, passwords());
  const stored = {
    ...current,
    app: {
      username: 'anico_dev_app',
      database: 'anico_breeding',
      password: 'f'.repeat(64),
    },
  };
  assert.deepEqual(databaseCredentialsSchema.parse(stored), current);
  assert.throws(() =>
    databaseCredentialsSchema.parse({ ...current, unexpected: {} }),
  );
  const next = reconcileDatabaseCredentials(members, stored, () => {
    throw new Error('Must not regenerate passwords');
  });
  assert.deepEqual(next, current);
  assert.ok(!('app' in next));
});
test('removed developers are deactivated without deleting their data definitions', () => {
  const first = reconcileDatabaseCredentials(members, undefined, passwords());
  const next = reconcileDatabaseCredentials([members[0]], first, passwords());
  assert.equal(next.developers[1]?.active, false);
  assert.equal(next.developers[1]?.password, first.developers[1]?.password);
});
test('duplicates and moving a workspace to another database are rejected', () => {
  assert.throws(() =>
    reconcileDatabaseCredentials(
      [members[0], members[0]],
      undefined,
      passwords(),
    ),
  );
  const first = reconcileDatabaseCredentials(members, undefined, passwords());
  first.developers[0]!.database = 'anico_breeding_production';
  assert.throws(() => databaseCredentialsSchema.parse(first));
});
test('existing credentials gain separate deployed service accounts without rotating others', () => {
  const first = reconcileDatabaseCredentials(members, undefined, passwords());
  const { services: _services, ...legacy } = first;
  let counter = 0x100;
  const next = reconcileDatabaseCredentials(members, legacy, () =>
    (++counter).toString(16).padStart(64, '0'),
  );
  assert.deepEqual(
    { root: next.root, developers: next.developers },
    { root: legacy.root, developers: legacy.developers },
  );
  assert.equal(next.services?.['animal-service']?.database, 'anico_animal');
  assert.equal(
    next.services?.['breeder-service']?.username,
    'anico_breeder_dev_app',
  );
  const accounts = databaseProvisioningAccounts(next, [
    'animal-service',
    'breeder-service',
  ]);
  const animal = accounts.find(
    (item) => item.username === 'anico_animal_dev_app',
  );
  assert.deepEqual(animal?.databases, ['anico_animal']);
  // osobní DB vývojáře se se sdílenou DB služby nepřekrývají
  assert.ok(
    accounts
      .filter((item) => 'login' in item)
      .every((item) => !item.databases.includes('anico_animal')),
  );
  const moved = structuredClone(next);
  moved.services!['animal-service']!.database = 'anico_breeder';
  assert.throws(() => databaseCredentialsSchema.parse(moved));
});

test('one stable account receives its login database and only its own service databases', () => {
  const credentials = reconcileDatabaseCredentials(
    members,
    undefined,
    passwords(),
  );
  const accounts = databaseProvisioningAccounts(credentials, [
    'auth-service',
    'animal-service',
  ]);
  assert.deepEqual(accounts[0]?.databases, [
    'anico_animal_example_one',
    'anico_auth_example_one',
    'anico_breeding_example_one',
  ]);
  assert.deepEqual(accounts[1]?.databases, [
    'anico_animal_example_two',
    'anico_auth_example_two',
    'anico_breeding_example_two',
  ]);
  assert.equal(accounts[0]?.database, credentials.developers[0]?.database);
  assert.equal(accounts[0]?.password, credentials.developers[0]?.password);
  assert.equal(accounts[0]?.username, credentials.developers[0]?.username);
  assert.ok(!('email' in accounts[0]!));
  assert.deepEqual(
    accounts.slice(2).map((item) => item.databases),
    [['anico_animal'], ['anico_breeder']],
  );
  assert.throws(() => databaseProvisioningAccounts(credentials, []));
  assert.throws(() =>
    databaseProvisioningAccounts(credentials, [
      'auth-service',
      '../admin-service',
    ]),
  );
  assert.throws(() =>
    databaseProvisioningAccounts(credentials, ['auth-service', 'auth-service']),
  );
});

test('provisioning discovers MongoDB service manifests, excluding frontend and temporary scaffolding', () => {
  const root = mkdtempSync(join(tmpdir(), 'anico-service-discovery-'));
  try {
    for (const name of [
      'animal-service',
      'auth-service',
      'frontend',
      '.anico-scaffold-test',
    ]) {
      const folder = join(root, 'apps', name);
      mkdirSync(folder, { recursive: true });
      if (name.startsWith('.')) continue;
      writeFileSync(
        join(folder, 'package.json'),
        JSON.stringify({
          name: `@anico/${name}`,
          dependencies:
            name === 'frontend' ? { react: '*' } : { mongoose: '*' },
        }),
      );
    }
    assert.deepEqual(discoverDatabaseServices(root), [
      'animal-service',
      'auth-service',
    ]);
    mkdirSync(join(root, 'infrastructure'));
    writeFileSync(
      join(root, 'infrastructure/dev-database-services.json'),
      JSON.stringify(['auth-service', 'breeder-service']),
    );
    assert.deepEqual(discoverDatabaseServices(root), [
      'animal-service',
      'auth-service',
      'breeder-service',
    ]);
    writeFileSync(
      join(root, 'apps/auth-service/package.json'),
      JSON.stringify({
        name: '@anico/wrong-service',
        dependencies: { mongoose: '*' },
      }),
    );
    assert.throws(() => discoverDatabaseServices(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('production has only its own service accounts and no outside access', () => {
  const credentials = reconcileProdDatabaseCredentials(undefined, passwords());
  assert.deepEqual(
    databaseProvisioningAccounts(credentials, ['animal-service']).map(
      ({ username, databases }) => ({ username, databases }),
    ),
    [
      { username: 'anico_animal_prod_app', databases: ['anico_animal'] },
      { username: 'anico_breeder_prod_app', databases: ['anico_breeder'] },
    ],
  );
  assert.deepEqual(
    reconcileProdDatabaseCredentials(credentials, () => {
      throw new Error('Must not regenerate passwords');
    }),
    credentials,
  );
  const development = reconcileDatabaseCredentials(
    members,
    undefined,
    passwords(),
  );
  assert.throws(() => prodDatabaseCredentialsSchema.parse(development));
  assert.throws(() =>
    prodDatabaseCredentialsSchema.parse({ ...development, developers: [] }),
  );
  const settings = JSON.parse(
    readFileSync(new URL('../prod-database.json', import.meta.url), 'utf8'),
  );
  prodDatabaseSettingsSchema.parse(settings);
  assert.throws(() =>
    prodDatabaseSettingsSchema.parse({
      ...settings,
      hostname: 'db.anico.online',
    }),
  );
});
