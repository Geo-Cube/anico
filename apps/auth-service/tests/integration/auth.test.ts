import mongoose, { type Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { startTestMongo } from '../../../../scripts/start-test-mongo.mjs';
import { pino } from 'pino';
import request from 'supertest';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createLocalJWKSet, generateKeyPair, SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { createIdentityVerifier, requireAuth, requireRole } from '@anico/auth';
import express from 'express';
import { createApp } from '../../src/app.js';
import { appointInitialOwner } from '../../src/modules/auth/infrastructure/appoint-owner.js';
import { mongoAuthRepository } from '../../src/modules/auth/infrastructure/repository.js';
import { createAccountDeletionService } from '../../src/modules/auth/application/account-deletion.js';
import { mongoAccountDeletionRepository } from '../../src/modules/auth/infrastructure/account-deletion-repository.js';
import {
  createAuthService,
  hash,
} from '../../src/modules/auth/application/auth.js';
import { authRouter } from '../../src/modules/auth/http/router.js';
import { identitySigner } from '../../src/modules/auth/infrastructure/signer.js';
import type {
  ExternalIdentity,
  ProviderClient,
  Provider,
} from '../../src/modules/auth/domain/auth.js';
import { migrateDatabase } from '../../src/database/engine.js';
import { loadMigrations, loadSeed } from '../../src/database/registry.js';
import { exportPKCS8 } from 'jose';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function firstCookie(response: { headers: Record<string, unknown> }): string {
  const values = response.headers['set-cookie'];
  if (!Array.isArray(values) || typeof values[0] !== 'string')
    throw new Error('Missing cookie');
  return values[0].split(';')[0]!;
}

describe('auth HTTP, sessions, authorization and MongoDB', () => {
  let mongo: MongoMemoryServer, connection: Connection, folder: string;
  let app: ReturnType<typeof createApp>,
    repo: ReturnType<typeof mongoAuthRepository>;
  let signer: Awaited<ReturnType<typeof identitySigner>>;
  let modules: ReturnType<typeof authRouter>;
  let now = new Date();
  const origin = 'https://dev.example.test',
    gatewayKey = 'test-gateway-secret';
  let provider: Provider = 'google',
    subject = 'first-user',
    exchangeFails = false,
    profileName: Pick<
      ExternalIdentity,
      'givenName' | 'familyName' | 'displayName'
    >,
    received: URL | globalThis.Request | undefined;
  const fake: ProviderClient = {
    async authorize(input) {
      return 'https://provider.example.test/login?state=' + input.state;
    },
    async exchange(input) {
      received = input.response;
      if (exchangeFails) throw new Error('provider rejected the response');
      return {
        provider,
        issuer: 'https://' + provider + '.example.test',
        subject,
        ...profileName,
        email: 'test@example.test',
      };
    },
  };
  function failedLogin(
    response: { status: number; headers: Record<string, unknown> },
    page: '/prihlaseni' | '/ucet',
    code: string,
  ) {
    expect(response.status).toBe(303);
    expect(response.headers.location).toBe(`${origin}${page}?error=${code}`);
    // Only the transient login cookie is cleared; no session is issued.
    expect(response.headers['set-cookie']).toEqual([
      expect.stringMatching(/^__Host-anico-login=;/),
    ]);
  }
  beforeAll(async () => {
    mongo = await startTestMongo(new MongoMemoryServer());
    connection = await mongoose
      .createConnection(mongo.getUri('auth_test'))
      .asPromise();
    folder = await mkdtemp(join(tmpdir(), 'anico-auth-'));
    const keys = await generateKeyPair('ES256', { extractable: true });
    await writeFile(
      join(folder, 'key.pem'),
      await exportPKCS8(keys.privateKey),
      { mode: 0o600 },
    );
    signer = await identitySigner(
      join(folder, 'key.pem'),
      'https://auth.example.test',
      'anico-api-test',
    );
  });
  beforeEach(async () => {
    await connection.dropDatabase();
    await migrateDatabase(connection, await loadMigrations());
    now = new Date();
    provider = 'google';
    subject = 'first-user';
    exchangeFails = false;
    profileName = { givenName: 'Test', familyName: 'User' };
    received = undefined;
    repo = mongoAuthRepository(connection);
    const service = createAuthService({
      repository: repo,
      providers: { google: fake, microsoft: fake, apple: fake },
      publicOrigin: origin,
      sessionSeconds: 3600,
      now: () => now,
    });
    modules = authRouter({
      service,
      signer,
      accountDeletion: createAccountDeletionService({
        auth: service,
        repository: mongoAccountDeletionRepository(connection),
        now: () => now,
      }),
      publicOrigin: origin,
      gatewayKey,
      sessionSeconds: 3600,
    });
    app = createApp({
      logger: pino({ level: 'silent' }),
      isReady: () => true,
      modules,
    });
  });
  afterAll(async () => {
    await connection?.close();
    await mongo?.stop();
    await rm(folder, { recursive: true, force: true });
  });
  async function login(which: Provider = 'google', user = 'first-user') {
    provider = which;
    subject = user;
    const start = await request(app)
      .get('/login/' + which)
      .expect(302);
    const state = new URL(start.headers.location!).searchParams.get('state')!;
    const browser = firstCookie(start);
    const finish = await request(app)
      .get(`/login/${which}/callback`)
      .query({ state, code: 'test-code' })
      .set('Cookie', browser)
      .expect(303);
    const cookie = firstCookie(finish);
    const session = await request(app)
      .get('/session?include=displayName')
      .set('Cookie', cookie)
      .expect(200);
    return {
      cookie,
      identity: session.body.identity,
      displayName: session.body.displayName,
      csrf: session.body.csrfToken,
      browser,
      state,
    };
  }
  async function startLink(signed: Awaited<ReturnType<typeof login>>) {
    provider = 'microsoft';
    subject = 'linked-microsoft';
    const start = await request(app)
      .post('/connections/microsoft')
      .set('Cookie', signed.cookie)
      .set('Origin', origin)
      .set('X-CSRF-Token', signed.csrf)
      .expect(200);
    return {
      state: new URL(start.body.url).searchParams.get('state')!,
      browser: firstCookie(start),
    };
  }
  function completeLink(
    attempt: { state: string; browser: string },
    sessionCookie: string,
  ) {
    return request(app)
      .get('/login/microsoft/callback')
      .query({ state: attempt.state, code: 'test-code' })
      .set('Cookie', sessionCookie + '; ' + attempt.browser);
  }
  it('fills in a missing name on a later login and never overwrites a stored one', async () => {
    profileName = { givenName: null, familyName: null };
    const first = await login('microsoft');
    expect(first.identity).toMatchObject(profileName);
    expect(first.displayName).toBeUndefined();

    // The full name is only shown; it never reaches the identity or its parts.
    profileName = {
      givenName: null,
      familyName: null,
      displayName: 'Nováková Jana',
    };
    for (const signed of [
      await login('microsoft'),
      await login('microsoft', 'created-with-full-name'),
    ]) {
      expect(signed.displayName).toBe('Nováková Jana');
      expect(signed.identity).toEqual({
        ...first.identity,
        userId: signed.identity.userId,
      });
      // Pages loaded before the deploy reject unknown fields.
      for (const path of ['/session', '/session?include=other']) {
        const plain = await request(app)
          .get(path)
          .set('Cookie', signed.cookie)
          .expect(200);
        expect(plain.body).not.toHaveProperty('displayName');
        expect(plain.body.identity).toEqual(signed.identity);
      }
    }

    profileName = { givenName: 'Jana', familyName: 'Nováková' };
    const named = await login('microsoft');
    expect(named.identity).toEqual({ ...first.identity, ...profileName });
    expect(named.displayName).toBeUndefined();

    profileName = { givenName: 'Jiná', familyName: null };
    expect((await login('microsoft')).identity).toEqual(named.identity);
    profileName = { givenName: null, familyName: null };
    expect((await login('microsoft')).identity).toEqual(named.identity);

    // A closed account must not get personal data back.
    await connection
      .db!.collection('users')
      .updateOne(
        { userId: first.identity.userId },
        { $set: { status: 'deleted', givenName: null, familyName: null } },
      );
    const closed = await repo.register({
      provider: 'microsoft',
      issuer: 'https://microsoft.example.test',
      subject: 'first-user',
      givenName: 'Jana',
      familyName: 'Nováková',
      email: null,
    });
    expect(closed).toMatchObject({
      status: 'deleted',
      givenName: null,
      familyName: null,
    });
  });
  it('links a verified secondary provider to the same owner without changing its profile, roles or registration', async () => {
    const primary = await login();
    await appointInitialOwner(
      connection,
      primary.identity.userId,
      primary.identity.userId,
    );
    const before = await connection
      .db!.collection('users')
      .findOne({ userId: primary.identity.userId });
    const attempt = await startLink(primary);
    const complete = await completeLink(attempt, primary.cookie).expect(303);
    const current = await request(app)
      .get('/session')
      .set('Cookie', firstCookie(complete))
      .expect(200);
    expect(current.body.identity.userId).toBe(primary.identity.userId);
    expect(current.body.identity.roles).toContain('owner');
    expect(current.body.linkedProviders).toEqual(['google', 'microsoft']);
    await request(app)
      .get('/session')
      .set('Cookie', primary.cookie)
      .expect(401);
    const after = await connection
      .db!.collection('users')
      .findOne({ userId: primary.identity.userId });
    expect(after?.registration).toEqual(before?.registration);
    expect(after?.email).toBe(before?.email);
    expect(after?.ownerSlot).toBe('primary');
    expect(after?.identityAudit).toHaveLength(1);
    expect(await connection.db!.collection('users').countDocuments()).toBe(1);
    const secondaryLogin = await login('microsoft', 'linked-microsoft');
    expect(secondaryLogin.identity.userId).toBe(primary.identity.userId);
    expect(secondaryLogin.identity.roles).toContain('owner');
    const repeatedPrimary = await login();
    expect(repeatedPrimary.identity.userId).toBe(primary.identity.userId);
    failedLogin(
      await completeLink(attempt, firstCookie(complete)),
      '/prihlaseni',
      'LOGIN_EXPIRED',
    );
  });
  it('requires a current session, exact origin, CSRF and recent primary login to initiate linking', async () => {
    await request(app).post('/connections/microsoft').expect(401);
    const primary = await login();
    await request(app)
      .post('/connections/microsoft')
      .set('Cookie', primary.cookie)
      .expect(403);
    await request(app)
      .post('/connections/microsoft')
      .set('Cookie', primary.cookie)
      .set('Origin', 'https://attacker.example.test')
      .set('X-CSRF-Token', primary.csrf)
      .expect(403);
    await request(app)
      .post('/connections/google')
      .set('Cookie', primary.cookie)
      .set('Origin', origin)
      .set('X-CSRF-Token', primary.csrf)
      .expect(409);
    await request(app)
      .post('/connections/apple')
      .set('Cookie', primary.cookie)
      .set('Origin', origin)
      .set('X-CSRF-Token', primary.csrf)
      .expect(503);
    now = new Date(now.getTime() + 300001);
    const stale = await request(app)
      .post('/connections/microsoft')
      .set('Cookie', primary.cookie)
      .set('Origin', origin)
      .set('X-CSRF-Token', primary.csrf)
      .expect(401);
    expect(stale.body.error).toBe('RECENT_LOGIN_REQUIRED');
    await connection
      .db!.collection('sessions')
      .updateMany({}, { $unset: { authenticatedAt: '' } });
    await request(app)
      .post('/connections/microsoft')
      .set('Cookie', primary.cookie)
      .set('Origin', origin)
      .set('X-CSRF-Token', primary.csrf)
      .expect(401);
  });
  it('binds linking to the original primary session and rejects a swapped browser session', async () => {
    const primary = await login();
    const other = await login('google', 'other-user');
    const attempt = await startLink(primary);
    failedLogin(
      await completeLink(attempt, other.cookie),
      '/ucet',
      'RECENT_LOGIN_REQUIRED',
    );
    expect(await repo.linkedProviders(primary.identity.userId)).toEqual([
      'google',
    ]);
    expect(await repo.linkedProviders(other.identity.userId)).toEqual([
      'google',
    ]);
  });
  it('rejects linking after logout, expiry of recent authentication or disabling the primary account', async () => {
    const primary = await login();
    const revoked = await startLink(primary);
    await request(app)
      .post('/logout')
      .set('Cookie', primary.cookie)
      .set('Origin', origin)
      .set('X-CSRF-Token', primary.csrf)
      .expect(204);
    failedLogin(
      await completeLink(revoked, primary.cookie),
      '/ucet',
      'RECENT_LOGIN_REQUIRED',
    );
    const fresh = await login();
    const stale = await startLink(fresh);
    now = new Date(now.getTime() + 300001);
    failedLogin(
      await completeLink(stale, fresh.cookie),
      '/ucet',
      'RECENT_LOGIN_REQUIRED',
    );
    const again = await login();
    const disabled = await startLink(again);
    await connection
      .db!.collection('users')
      .updateOne(
        { userId: again.identity.userId },
        { $set: { status: 'disabled' } },
      );
    failedLogin(
      await completeLink(disabled, again.cookie),
      '/ucet',
      'ACCOUNT_DISABLED',
    );
    expect(await repo.linkedProviders(primary.identity.userId)).toEqual([
      'google',
    ]);
  });
  it('never moves an existing secondary account or imports its roles merely because emails match', async () => {
    const primary = await login();
    const secondary = await login('microsoft', 'linked-microsoft');
    const attempt = await startLink(primary);
    failedLogin(
      await completeLink(attempt, primary.cookie),
      '/ucet',
      'IDENTITY_ALREADY_LINKED',
    );
    expect(await repo.linkedProviders(primary.identity.userId)).toEqual([
      'google',
    ]);
    expect((await repo.user(primary.identity.userId))?.roles).toEqual([
      'breeder',
    ]);
    expect((await repo.user(secondary.identity.userId))?.roles).toEqual([
      'breeder',
    ]);
    expect(await connection.db!.collection('users').countDocuments()).toBe(2);
  });
  it('enforces identity uniqueness and one connection per provider under concurrent linking', async () => {
    const one = await login();
    const two = await login('google', 'second-user');
    const identity = {
      provider: 'microsoft' as const,
      issuer: 'https://microsoft.example.test',
      subject: 'contended',
      email: 'test@example.test',
      givenName: 'Test',
      familyName: 'User',
    };
    const results = await Promise.allSettled([
      repo.linkIdentity(one.identity.userId, identity),
      repo.linkIdentity(two.identity.userId, identity),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const owner = await connection.db!.collection('users').findOne({
      identities: {
        $elemMatch: { issuer: identity.issuer, subject: identity.subject },
      },
    });
    expect(owner).not.toBeNull();
    const same = await repo.linkIdentity(owner!.userId, identity);
    expect(same.userId).toBe(owner!.userId);
    await expect(
      repo.linkIdentity(owner!.userId, { ...identity, subject: 'different' }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      repo.linkIdentity(randomUUID(), { ...identity, subject: 'not-linked' }),
    ).rejects.toMatchObject({ status: 401 });
    expect(
      (
        await connection
          .db!.collection('users')
          .findOne({ userId: owner!.userId })
      )?.identityAudit,
    ).toHaveLength(1);
  });
  it('surfaces storage failures during registration and linking instead of treating them as duplicates', async () => {
    const primary = await login();
    // Validátor, který odmítne každý zápis: chyba úložiště jiná než duplicitní klíč.
    await connection.db!.command({
      collMod: 'users',
      validator: { rejectEveryWrite: { $exists: true } },
    });
    const identity = {
      provider: 'microsoft' as const,
      issuer: 'https://microsoft.example.test',
      subject: 'storage-failure',
      email: null,
      givenName: null,
      familyName: null,
    };
    await expect(repo.register(identity)).rejects.toMatchObject({
      code: 121,
    });
    const link = repo.linkIdentity(primary.identity.userId, identity);
    await expect(link).rejects.toMatchObject({ code: 121 });
    await expect(link).rejects.not.toMatchObject({ status: 409 });
    expect(await connection.db!.collection('users').countDocuments()).toBe(1);
    expect(await repo.linkedProviders(primary.identity.userId)).toEqual([
      'google',
    ]);
  });
  it('lists the provider of a legacy account without identities and nothing for an unknown user', async () => {
    const userId = randomUUID();
    await connection.db!.collection('users').insertOne({
      userId,
      provider: 'microsoft',
      issuer: 'https://microsoft.example.test',
      subject: 'legacy',
      roles: ['breeder'],
      status: 'active',
    });
    expect(await repo.linkedProviders(userId)).toEqual(['microsoft']);
    expect(await repo.linkedProviders(randomUUID())).toEqual([]);
  });
  it('rejects a provider response that carries an identity of another provider', async () => {
    const start = await request(app).get('/login/google').expect(302);
    const state = new URL(start.headers.location!).searchParams.get('state');
    provider = 'microsoft';
    failedLogin(
      await request(app)
        .get('/login/google/callback')
        .query({ state, code: 'x' })
        .set('Cookie', firstCookie(start)),
      '/prihlaseni',
      'LOGIN_FAILED',
    );
    expect(await connection.db!.collection('users').countDocuments()).toBe(0);
    expect(await connection.db!.collection('sessions').countDocuments()).toBe(
      0,
    );
  });
  it.each([
    ['disabled', { status: 'disabled' }],
    ['seeded fixture', { fixture: true }],
  ])(
    'refuses to open a session for a %s account on the next login',
    async (_, change) => {
      const signed = await login();
      await connection
        .db!.collection('users')
        .updateOne({ userId: signed.identity.userId }, { $set: change });
      await connection.db!.collection('sessions').deleteMany({});
      const start = await request(app).get('/login/google').expect(302);
      const state = new URL(start.headers.location!).searchParams.get('state');
      failedLogin(
        await request(app)
          .get('/login/google/callback')
          .query({ state, code: 'x' })
          .set('Cookie', firstCookie(start)),
        '/prihlaseni',
        'ACCOUNT_DISABLED',
      );
      expect(await connection.db!.collection('sessions').countDocuments()).toBe(
        0,
      );
    },
  );
  it('forwards only single-valued callback parameters to the provider', async () => {
    const start = await request(app).get('/login/google').expect(302);
    const state = new URL(start.headers.location!).searchParams.get('state')!;
    await request(app)
      .get(
        `/login/google/callback?state=${state}&code=x&scope=a&scope=b&iss=https%3A%2F%2Fprovider.example.test`,
      )
      .set('Cookie', firstCookie(start))
      .expect(303);
    expect(received).toBeInstanceOf(URL);
    const forwarded = (received as URL).searchParams;
    expect(forwarded.get('code')).toBe('x');
    expect(forwarded.get('iss')).toBe('https://provider.example.test');
    expect(forwarded.has('scope')).toBe(false);
  });
  it('migrates legacy identities without changing owner data and is repeatable', async () => {
    const userId = randomUUID();
    await connection.db!.collection('users').insertOne({
      userId,
      provider: 'google',
      issuer: 'https://google.example.test',
      subject: 'legacy',
      roles: ['breeder', 'owner'],
      ownerSlot: 'primary',
      status: 'active',
    });
    const migration = (await loadMigrations()).find((item) =>
      item.id.endsWith('-link-provider-identities'),
    )!;
    await migration.up(connection);
    await migration.up(connection);
    const user = await repo.user(userId);
    expect(user?.roles).toEqual(['breeder', 'owner']);
    expect(await repo.linkedProviders(userId)).toEqual(['google']);
    const before = await connection.db!.collection('users').findOne({ userId });
    expect(before?.identities).toHaveLength(1);
    const signed = await login('google', 'legacy');
    expect(signed.identity.userId).toBe(userId);
  });
  it.each(['google', 'microsoft', 'apple'] as const)(
    'registers %s as breeder and never merges matching email across issuers',
    async (which) => {
      const first = await login(which);
      expect(first.identity.roles).toEqual(['breeder']);
      const repeated = await login(which);
      expect(repeated.identity.userId).toBe(first.identity.userId);
      expect(await connection.db!.collection('users').countDocuments()).toBe(1);
      const second = await login(which === 'google' ? 'microsoft' : 'google');
      expect(second.identity.userId).not.toBe(first.identity.userId);
      expect(
        (
          await connection
            .db!.collection('users')
            .findOne({ userId: first.identity.userId })
        )?.registration.status,
      ).toBe('pending');
    },
  );
  it('requires browser binding, consumes each callback once and rejects expired attempts', async () => {
    const start = await request(app).get('/login/google');
    const state = new URL(start.headers.location!).searchParams.get('state')!;
    const browser = firstCookie(start);
    failedLogin(
      await request(app)
        .get('/login/google/callback')
        .query({ state, code: 'x' }),
      '/prihlaseni',
      'LOGIN_EXPIRED',
    );
    await request(app)
      .get('/login/google/callback')
      .query({ state, code: 'x' })
      .set('Cookie', browser)
      .expect(303);
    failedLogin(
      await request(app)
        .get('/login/google/callback')
        .query({ state, code: 'x' })
        .set('Cookie', browser),
      '/prihlaseni',
      'LOGIN_EXPIRED',
    );
    const stale = await request(app).get('/login/google');
    const staleState = new URL(stale.headers.location!).searchParams.get(
      'state',
    )!;
    now = new Date(now.getTime() + 601000);
    failedLogin(
      await request(app)
        .get('/login/google/callback')
        .query({ state: staleState, code: 'x' })
        .set('Cookie', firstCookie(stale)),
      '/prihlaseni',
      'LOGIN_EXPIRED',
    );
  });
  it('returns to a safe in-app path after login and rejects anything that could leave the app', async () => {
    const start = await request(app)
      .get('/login/google')
      .query({ returnTo: '/administrace/chovatele?stav=PENDING' })
      .expect(302);
    const state = new URL(start.headers.location!).searchParams.get('state');
    const finish = await request(app)
      .get('/login/google/callback')
      .query({ state, code: 'x' })
      .set('Cookie', firstCookie(start))
      .expect(303);
    expect(finish.headers.location).toBe(
      origin + '/administrace/chovatele?stav=PENDING',
    );
    for (const returnTo of [
      'https://attacker.example.test/',
      '//attacker.example.test',
      '/\\attacker.example.test',
      '/%2F%2Fattacker.example.test',
      '/./ucet',
      '/a/../ucet',
      '/api/auth/session',
      '/API/animal',
      '/ucet#fragment',
      'ucet',
      '/' + 'a'.repeat(160),
    ])
      await request(app).get('/login/google').query({ returnTo }).expect(400);
  });
  it('reports a cancelled or failed provider login with a fixed public code', async () => {
    exchangeFails = true;
    for (const [query, code] of [
      [{ error: 'access_denied' }, 'LOGIN_CANCELLED'],
      [{ error: 'server_error', error_description: 'secret' }, 'LOGIN_FAILED'],
    ] as const) {
      const start = await request(app).get('/login/google').expect(302);
      const state = new URL(start.headers.location!).searchParams.get('state');
      failedLogin(
        await request(app)
          .get('/login/google/callback')
          .query({ state, ...query })
          .set('Cookie', firstCookie(start)),
        '/prihlaseni',
        code,
      );
    }
  });
  it('completes a form_post callback the way Apple returns it and forwards the posted fields to the provider', async () => {
    provider = 'apple';
    const start = await request(app).get('/login/apple').expect(302);
    // Apple posílá odpověď z cizího původu; cookie pokusu proto musí jít cross-site.
    expect(start.headers['set-cookie']?.[0]).toMatch(/SameSite=None/i);
    const state = new URL(start.headers.location!).searchParams.get('state')!;
    const finish = await request(app)
      .post('/login/apple/callback')
      .type('form')
      .send({ state, code: 'apple-code', user: '{"name":{}}' })
      .set('Cookie', firstCookie(start))
      .expect(303);
    expect(finish.headers.location).toBe(origin + '/');
    expect(received).toBeInstanceOf(globalThis.Request);
    const forwarded = received as globalThis.Request;
    expect(forwarded.method).toBe('POST');
    expect(forwarded.url).toBe(`${origin}/api/auth/login/apple/callback`);
    expect(
      Object.fromEntries(new URLSearchParams(await forwarded.text())),
    ).toEqual({ state, code: 'apple-code', user: '{"name":{}}' });
    const session = await request(app)
      .get('/session')
      .set('Cookie', firstCookie(finish))
      .expect(200);
    expect(session.body.linkedProviders).toEqual(['apple']);
  });
  it('revokes the replaced session even when the Apple callback carries no session cookie', async () => {
    const previous = await login();
    provider = 'apple';
    subject = 'apple-user';
    const start = await request(app)
      .get('/login/apple')
      .set('Cookie', previous.cookie)
      .expect(302);
    const state = new URL(start.headers.location!).searchParams.get('state')!;
    // Starting a login alone must not sign the user out.
    await request(app)
      .get('/session')
      .set('Cookie', previous.cookie)
      .expect(200);
    const finish = await request(app)
      .post('/login/apple/callback')
      .type('form')
      .send({ state, code: 'apple-code' })
      .set('Cookie', firstCookie(start))
      .expect(303);
    expect(finish.headers['set-cookie']).toContainEqual(
      expect.stringMatching(/^__Host-anico-return=;/),
    );
    await request(app)
      .get('/session')
      .set('Cookie', previous.cookie)
      .expect(401);
    await request(app)
      .get('/session')
      .set('Cookie', firstCookie(finish))
      .expect(200);
  });
  it('turns malformed callbacks into fixed codes without consuming the pending login', async () => {
    const start = await request(app).get('/login/google').expect(302);
    const state = new URL(start.headers.location!).searchParams.get('state')!;
    const browser = firstCookie(start);
    failedLogin(
      await request(app)
        .get('/login/google/callback')
        .query({ code: 'x' })
        .set('Cookie', browser),
      '/prihlaseni',
      'LOGIN_EXPIRED',
    );
    failedLogin(
      await request(app)
        .post('/login/google/callback')
        .send({ state: [state], code: 'x' })
        .set('Cookie', browser),
      '/prihlaseni',
      'LOGIN_FAILED',
    );
    expect(received).toBeUndefined();
    await request(app)
      .get('/login/google/callback')
      .query({ state, code: 'x' })
      .set('Cookie', browser)
      .expect(303);
  });
  it('sends the browser to the login page with a fixed code when storage fails during the callback', async () => {
    const broken = createApp({
      logger: pino({ level: 'silent' }),
      isReady: () => true,
      modules: authRouter({
        accountDeletion: createAccountDeletionService({
          auth: createAuthService({
            repository: repo,
            providers: {},
            publicOrigin: origin,
            sessionSeconds: 3600,
          }),
          repository: mongoAccountDeletionRepository(connection),
        }),
        service: createAuthService({
          repository: {
            ...repo,
            consumeAttempt: () =>
              Promise.reject(new Error('mongodb://user:secret@db')),
          },
          providers: { google: fake },
          publicOrigin: origin,
          sessionSeconds: 3600,
        }),
        signer,
        publicOrigin: origin,
        gatewayKey,
        sessionSeconds: 3600,
      }),
    });
    const start = await request(broken).get('/login/google').expect(302);
    const state = new URL(start.headers.location!).searchParams.get('state');
    const failed = await request(broken)
      .get('/login/google/callback')
      .query({ state, code: 'x' })
      .set('Cookie', firstCookie(start));
    failedLogin(failed, '/prihlaseni', 'LOGIN_FAILED');
    expect(failed.headers.location).not.toContain('secret');
  });
  it('requires CSRF and immediately revokes logged-out sessions while keeping other sessions active', async () => {
    const one = await login(),
      two = await login();
    await request(app).post('/logout').set('Cookie', one.cookie).expect(403);
    await request(app)
      .post('/logout')
      .set('Cookie', one.cookie)
      .set('Origin', 'https://evil.example.test')
      .set('x-csrf-token', one.csrf)
      .expect(403);
    await request(app)
      .post('/logout')
      .set('Cookie', one.cookie)
      .set('Origin', origin)
      .set('x-csrf-token', one.csrf)
      .expect(204);
    await request(app).get('/session').set('Cookie', one.cookie).expect(401);
    await request(app).get('/session').set('Cookie', two.cookie).expect(200);
    now = new Date(now.getTime() + 3601000);
    await request(app).get('/session').set('Cookie', two.cookie).expect(401);
  });
  it('only owner appoints admins, records audit and cannot promote another owner via role payload', async () => {
    const breeder = await login('google', 'breeder'),
      owner = await login('google', 'owner');
    await request(app)
      .put(`/users/${breeder.identity.userId}/admin`)
      .set('Cookie', breeder.cookie)
      .set('Origin', origin)
      .set('x-csrf-token', breeder.csrf)
      .send({ admin: true })
      .expect(403);
    await connection
      .db!.collection('users')
      .updateOne(
        { userId: owner.identity.userId },
        { $addToSet: { roles: 'owner' } },
      );
    await request(app)
      .put(`/users/${breeder.identity.userId}/admin`)
      .set('Cookie', owner.cookie)
      .set('Origin', origin)
      .set('x-csrf-token', owner.csrf)
      .send({ admin: true, roles: ['owner'] })
      .expect(400);
    const changed = await request(app)
      .put(`/users/${breeder.identity.userId}/admin`)
      .set('Cookie', owner.cookie)
      .set('Origin', origin)
      .set('x-csrf-token', owner.csrf)
      .send({ admin: true })
      .expect(200);
    expect(changed.body.identity.roles).toContain('admin');
    expect(
      (
        await connection
          .db!.collection('users')
          .findOne({ userId: breeder.identity.userId })
      )?.roleAudit[0].actorId,
    ).toBe(owner.identity.userId);
    await request(app)
      .put(`/users/${owner.identity.userId}/admin`)
      .set('Cookie', owner.cookie)
      .set('Origin', origin)
      .set('x-csrf-token', owner.csrf)
      .send({ admin: false })
      .expect(404);
  });
  it('gateway requires its credential and CSRF for unsafe methods; services reject spoofed headers and wrong JWT audience', async () => {
    const loginResult = await login();
    await request(app)
      .get('/internal/verify')
      .set('Cookie', loginResult.cookie)
      .expect(401);
    await request(app)
      .get('/internal/verify')
      .set('Cookie', loginResult.cookie)
      .set('x-anico-gateway-key', gatewayKey)
      .set('x-forwarded-method', 'POST')
      .expect(403);
    const verifyResponse = await request(app)
      .get('/internal/verify')
      .set('Cookie', loginResult.cookie)
      .set('x-anico-gateway-key', gatewayKey)
      .set('x-forwarded-method', 'GET')
      .expect(204);
    await request(app)
      .get('/internal/verify')
      .set('Cookie', loginResult.cookie)
      .set('x-anico-gateway-key', 'wrong')
      .set('x-forwarded-method', 'GET')
      .expect(401);
    const token = verifyResponse.headers['x-anico-identity']!;
    expect(token).toBeTruthy();
    const verify = createIdentityVerifier({
      key: createLocalJWKSet(signer.jwks),
      issuer: 'https://auth.example.test',
      audience: 'anico-api-test',
    });
    expect(await verify(token)).toEqual(loginResult.identity);
    const backend = express()
      .get('/private', requireAuth(verify), (_req, res) =>
        res.json({ ok: true }),
      )
      .get(
        '/admin',
        requireAuth(verify),
        requireRole('admin', 'owner'),
        (_req, res) => res.sendStatus(204),
      );
    await request(backend)
      .get('/private')
      .set('x-user-id', loginResult.identity.userId)
      .expect(401);
    await request(backend)
      .get('/private')
      .set('x-anico-identity', token)
      .expect(200);
    await request(backend)
      .get('/admin')
      .set('x-anico-identity', token)
      .expect(403);
    const wrong = createIdentityVerifier({
      key: createLocalJWKSet(signer.jwks),
      issuer: 'https://auth.example.test',
      audience: 'another-api',
    });
    await expect(wrong(token)).rejects.toThrow();
    await connection
      .db!.collection('users')
      .updateOne(
        { userId: loginResult.identity.userId },
        { $set: { status: 'disabled' } },
      );
    await request(app)
      .get('/session')
      .set('Cookie', loginResult.cookie)
      .expect(401);
  });
  it('keeps session cookies, OAuth codes and internal identity tokens out of HTTP logs', async () => {
    const loginResult = await login();
    const lines: string[] = [];
    const logged = createApp({
      logger: pino(
        { level: 'info' },
        {
          write(line: string) {
            lines.push(line);
          },
        },
      ),
      isReady: () => true,
      modules,
    });
    const response = await request(logged)
      .get('/internal/verify?code=private-authorization-code')
      .set('Cookie', loginResult.cookie)
      .set('x-anico-gateway-key', gatewayKey)
      .set('x-forwarded-method', 'GET')
      .expect(204);
    const text = lines.join('');
    expect(text).not.toContain(loginResult.cookie.split('=')[1]);
    expect(text).not.toContain(gatewayKey);
    expect(text).not.toContain(response.headers['x-anico-identity']);
    expect(text).not.toContain('private-authorization-code');
  });
  it('operator bootstrap appoints exactly one real owner and refuses seeded or unconfirmed accounts', async () => {
    const seed = await loadSeed();
    await seed(connection);
    const fixture = '00000000-0000-4000-8000-000000000003';
    await expect(
      appointInitialOwner(connection, fixture, fixture),
    ).rejects.toThrow();
    const real = await login('google', 'initial-owner');
    await expect(
      appointInitialOwner(connection, real.identity.userId, 'wrong'),
    ).rejects.toThrow();
    await appointInitialOwner(
      connection,
      real.identity.userId,
      real.identity.userId,
    );
    expect((await repo.user(real.identity.userId))?.roles).toContain('owner');
    const other = await login('google', 'second');
    await expect(
      appointInitialOwner(
        connection,
        other.identity.userId,
        other.identity.userId,
      ),
    ).rejects.toThrow();
  });
  it('seed is repeatable and has no real identities or usable sessions; bearer session tokens are hashed in storage', async () => {
    const seed = await loadSeed();
    await seed(connection);
    await seed(connection);
    expect(
      await connection
        .db!.collection('users')
        .countDocuments({ fixture: true }),
    ).toBe(3);
    expect(
      await connection
        .db!.collection('users')
        .countDocuments({ fixture: true, issuer: { $exists: true } }),
    ).toBe(0);
    const signed = await login();
    const session = await connection
      .db!.collection('sessions')
      .findOne({ userId: signed.identity.userId });
    const raw = decodeURIComponent(signed.cookie.split('=')[1]!);
    expect(String(session!._id)).toBe(hash(raw));
    expect(String(session!._id)).not.toBe(raw);
    await request(app)
      .get('/session')
      .set('x-user-id', randomUUID())
      .expect(401);
  });
});
