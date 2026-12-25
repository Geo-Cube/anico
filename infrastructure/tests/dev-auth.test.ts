import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import { generateKeyPairSync } from 'node:crypto';
import {
  reconcileAuthProviders,
  authProviderEnvironment,
  assertProductionProviders,
  identityKeySet,
  rotateSigningKey,
} from '../src/dev-auth.js';

const google = {
  clientId: 'example.apps.googleusercontent.com',
  clientSecret: 'example-google-value',
};
const microsoft = {
  clientId: '11111111-1111-4111-8111-111111111111',
  clientSecret: 'example-ms-value~#$\\n with spaces',
};

test('adding Microsoft preserves the existing Google configuration and serializes literal secrets', () => {
  const result = reconcileAuthProviders(
    {
      MICROSOFT_CLIENT_ID: microsoft.clientId,
      MICROSOFT_CLIENT_SECRET: microsoft.clientSecret,
    },
    { google },
  );
  assert.deepEqual(result, { google, microsoft });
  assert.deepEqual(parseEnv(authProviderEnvironment(result)), {
    GOOGLE_CLIENT_ID: google.clientId,
    GOOGLE_CLIENT_SECRET: google.clientSecret,
    MICROSOFT_CLIENT_ID: microsoft.clientId,
    MICROSOFT_CLIENT_SECRET: microsoft.clientSecret,
  });
});

test('Google-only installations remain valid and absent local values do not remove a provider', () => {
  assert.deepEqual(reconcileAuthProviders({}, { google }), { google });
  assert.deepEqual(reconcileAuthProviders({}, { google, microsoft }), {
    google,
    microsoft,
  });
  assert.equal(
    'MICROSOFT_CLIENT_ID' in parseEnv(authProviderEnvironment({ google })),
    false,
  );
});

test('incomplete, invalid and injected credentials are rejected without exposing values', () => {
  for (const env of [
    { MICROSOFT_CLIENT_ID: microsoft.clientId },
    { MICROSOFT_CLIENT_SECRET: microsoft.clientSecret },
    {
      MICROSOFT_CLIENT_ID: 'not-a-guid',
      MICROSOFT_CLIENT_SECRET: microsoft.clientSecret,
    },
    { MICROSOFT_CLIENT_ID: microsoft.clientId, MICROSOFT_CLIENT_SECRET: '' },
    {
      MICROSOFT_CLIENT_ID: microsoft.clientId,
      MICROSOFT_CLIENT_SECRET: "value'\nAUTH_ISSUER=evil",
    },
    {
      MICROSOFT_CLIENT_ID: microsoft.clientId,
      MICROSOFT_CLIENT_SECRET: 'value\r\nINJECTED=1',
    },
  ]) {
    assert.throws(() => reconcileAuthProviders(env, { google }), {
      message:
        'Invalid or incomplete auth provider configuration; values hidden',
    });
  }
  assert.throws(
    () =>
      authProviderEnvironment({
        google,
        microsoft: { ...microsoft, clientSecret: "invalid'value" },
      }),
    {
      message: 'Invalid auth provider configuration; values hidden',
    },
  );
});

const generateKey = () =>
  generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString();

test('rotation always publishes the active key and never a private part', () => {
  const kids = (config: Parameters<typeof identityKeySet>[0]) =>
    identityKeySet(config).keys.map((key) => key.kid);
  const initial = { signingKey: generateKey(), gatewayKey: 'kept' };
  const [oldKid] = kids(initial);
  const prepared = rotateSigningKey(initial, 'prepare', generateKey);
  assert.equal(prepared.signingKey, initial.signingKey);
  const [, newKid] = kids(prepared);
  assert.deepEqual(kids(prepared), [oldKid, newKid]);
  const active = rotateSigningKey(prepared, 'activate', generateKey);
  assert.notEqual(active.signingKey, initial.signingKey);
  assert.deepEqual(kids(active), [newKid, oldKid]);
  assert.ok(!JSON.stringify(active).includes('nextSigningKey'));
  const finished = rotateSigningKey(active, 'finish', generateKey);
  assert.deepEqual(kids(finished), [newKid]);
  assert.equal(finished.gatewayKey, 'kept');
  assert.ok(identityKeySet(active).keys.every((key) => !('d' in key)));
  for (const [config, step] of [
    [initial, 'activate'],
    [initial, 'finish'],
    [prepared, 'prepare'],
    [active, 'prepare'],
  ] as const)
    assert.throws(() => rotateSigningKey(config, step, generateKey));
});

test('production requires both providers and rejects development OIDC clients', () => {
  const own = {
    google: { ...google, clientId: 'prod.apps.googleusercontent.com' },
    microsoft: {
      ...microsoft,
      clientId: '22222222-2222-4222-8222-222222222222',
    },
  };
  const development = { google, microsoft };
  assertProductionProviders(own, development);
  for (const invalid of [
    { google: own.google },
    { ...own, google },
    { ...own, microsoft },
  ])
    assert.throws(() => assertProductionProviders(invalid, development));
});
