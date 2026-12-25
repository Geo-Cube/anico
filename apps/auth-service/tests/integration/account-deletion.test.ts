import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportPKCS8, generateKeyPair } from 'jose';
import mongoose, { type Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { pino } from 'pino';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { UserDeletedEventSchema } from '@anico/shared-schemas';
import { startTestMongo } from '../../../../scripts/start-test-mongo.mjs';
import { createApp } from '../../src/app.js';
import { migrateDatabase } from '../../src/database/engine.js';
import { loadMigrations } from '../../src/database/registry.js';
import {
  accountClosingJob,
  createAccountDeletionService,
  overdueDeletionMonitor,
} from '../../src/modules/auth/application/account-deletion.js';
import { createAuthService } from '../../src/modules/auth/application/auth.js';
import type { ProviderClient } from '../../src/modules/auth/domain/auth.js';
import { authRouter } from '../../src/modules/auth/http/router.js';
import { mongoAccountDeletionRepository } from '../../src/modules/auth/infrastructure/account-deletion-repository.js';
import { appointInitialOwner } from '../../src/modules/auth/infrastructure/appoint-owner.js';
import { mongoAuthRepository } from '../../src/modules/auth/infrastructure/repository.js';
import { identitySigner } from '../../src/modules/auth/infrastructure/signer.js';

const DAY = 24 * 60 * 60 * 1000;
const origin = 'https://dev.example.test';

describe('account deletion', () => {
  let mongo: MongoMemoryServer, connection: Connection, folder: string;
  let signer: Awaited<ReturnType<typeof identitySigner>>;
  let app: ReturnType<typeof createApp>;
  let job: ReturnType<typeof accountClosingJob>;
  let now: Date;
  let subject: string;
  const fake: ProviderClient = {
    authorize: async ({ state }) => `https://idp.example.test/?state=${state}`,
    exchange: async () => ({
      provider: 'google',
      issuer: 'https://accounts.google.com',
      subject,
      givenName: 'Jana',
      familyName: 'Tajná',
      email: 'jana.tajna@example.test',
    }),
  };
  beforeAll(async () => {
    mongo = await startTestMongo(new MongoMemoryServer());
    connection = await mongoose
      .createConnection(mongo.getUri('auth_account_deletion'))
      .asPromise();
    folder = await mkdtemp(join(tmpdir(), 'anico-account-deletion-'));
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
    const service = createAuthService({
      repository: mongoAuthRepository(connection),
      providers: { google: fake },
      publicOrigin: origin,
      sessionSeconds: 3600,
      now: () => now,
    });
    const repository = mongoAccountDeletionRepository(connection);
    const logger = pino({ level: 'silent' });
    job = accountClosingJob({ repository, logger, now: () => now });
    app = createApp({
      logger,
      isReady: () => true,
      modules: authRouter({
        service,
        accountDeletion: createAccountDeletionService({
          auth: service,
          repository,
          now: () => now,
        }),
        signer,
        publicOrigin: origin,
        gatewayKey: 'test-gateway-secret',
        sessionSeconds: 3600,
      }),
    });
  });
  afterAll(async () => {
    await connection?.close();
    await mongo?.stop();
    await rm(folder, { recursive: true, force: true });
  });

  const users = () => connection.db!.collection('users');
  const cookieOf = (response: { headers: Record<string, unknown> }) =>
    (response.headers['set-cookie'] as string[])[0]!.split(';')[0]!;
  async function login(as = 'jana') {
    subject = as;
    const start = await request(app).get('/login/google').expect(302);
    const finish = await request(app)
      .get('/login/google/callback')
      .query({
        state: new URL(start.headers.location!).searchParams.get('state'),
        code: 'code',
      })
      .set('Cookie', cookieOf(start))
      .expect(303);
    const cookie = cookieOf(finish);
    const { body } = await request(app)
      .get('/session')
      .set('Cookie', cookie)
      .expect(200);
    return {
      cookie,
      csrf: body.csrfToken as string,
      userId: body.identity.userId as string,
    };
  }
  type Signed = Awaited<ReturnType<typeof login>>;
  const session = (signed: Signed) =>
    request(app).get('/session').set('Cookie', signed.cookie);
  const mutate = (method: 'post' | 'delete', signed: Signed) =>
    request(app)
      [method]('/account/deletion')
      .set('Cookie', signed.cookie)
      .set('Origin', origin)
      .set('X-CSRF-Token', signed.csrf);

  it('schedules the deletion in seven days, shows it in the session and keeps the first schedule', async () => {
    const signed = await login();
    expect((await session(signed)).body).not.toHaveProperty('accountDeletion');
    const { body } = await mutate('post', signed).expect(200);
    expect(body).toEqual({
      requestedAt: now.toISOString(),
      scheduledFor: new Date(now.getTime() + 7 * DAY).toISOString(),
    });
    now = new Date(now.getTime() + 60_000);
    expect((await mutate('post', signed).expect(200)).body).toEqual(body);
    expect((await session(signed).expect(200)).body.accountDeletion).toEqual(
      body,
    );
    expect(await job.once()).toBe(false);
  });

  it('requires a browser session, CSRF and a recent login', async () => {
    const signed = await login();
    await request(app).post('/account/deletion').expect(401);
    await request(app)
      .post('/account/deletion')
      .set('Cookie', signed.cookie)
      .set('Origin', origin)
      .expect(403);
    await mutate('post', signed)
      .set('x-anico-development-token', 'x'.repeat(43))
      .expect(403, { error: 'ACCOUNT_MANAGEMENT_REQUIRES_BROWSER' });
    now = new Date(now.getTime() + 301_000);
    await mutate('post', signed).expect(401, {
      error: 'RECENT_LOGIN_REQUIRED',
    });
    expect(
      await users().countDocuments({ deletionRequest: { $exists: true } }),
    ).toBe(0);
  });

  it('lets the user keep the account during the grace period', async () => {
    const signed = await login();
    await mutate('post', signed).expect(200);
    await mutate('delete', signed).expect(204);
    await mutate('delete', signed).expect(204);
    expect((await session(signed)).body).not.toHaveProperty('accountDeletion');
    now = new Date(now.getTime() + 8 * DAY);
    expect(await job.once()).toBe(false);
    expect((await login()).userId).toBe(signed.userId);
  });

  it('refuses the owner and never lets a pending deletion coexist with ownership', async () => {
    const owner = await login('owner');
    await appointInitialOwner(connection, owner.userId, owner.userId);
    await mutate('post', owner).expect(409, {
      error: 'OWNER_ACCOUNT_DELETION_FORBIDDEN',
    });
    await users().deleteMany({});
    const leaving = await login('leaving');
    await mutate('post', leaving).expect(200);
    await expect(
      appointInitialOwner(connection, leaving.userId, leaving.userId),
    ).rejects.toThrow('No eligible user');
  });

  it('closes a due account: no personal data, identities or sessions remain and an event waits', async () => {
    const signed = await login();
    const other = await login('petr');
    const { userId } = signed;
    const expiresAt = new Date(now.getTime() + 30 * DAY);
    await connection.db!.collection('development_sessions').insertMany([
      { userId, expiresAt },
      { userId: other.userId, expiresAt },
    ]);
    await connection
      .db!.collection('development_codes')
      .insertOne({ userId, expiresAt });
    await connection
      .db!.collection('login_attempts')
      .insertOne({ link: { userId }, expiresAt });
    await mutate('post', signed).expect(200);
    now = new Date(now.getTime() + 7 * DAY);

    expect(await job.once()).toBe(true);
    expect(await job.once()).toBe(false);

    const closed = (await users().findOne({ userId }))!;
    expect(Object.keys(closed).sort()).toEqual([
      '_id',
      'deletion',
      'roles',
      'status',
      'userId',
    ]);
    expect(JSON.stringify(closed)).not.toMatch(/Jana|Tajná|example|google/);
    const event = UserDeletedEventSchema.parse(closed.deletion.event);
    expect(event).toMatchObject({
      eventId: closed.deletion.id,
      occurredAt: now.toISOString(),
      data: { userId },
    });
    expect(closed.deletion.status).toBe('pending');
    for (const name of ['sessions', 'development_sessions'])
      expect(
        (await connection.db!.collection(name).distinct('userId')).filter(
          (id) => id === userId,
        ),
      ).toEqual([]);
    expect(
      await connection.db!.collection('development_codes').countDocuments(),
    ).toBe(0);
    expect(
      await connection
        .db!.collection('login_attempts')
        .countDocuments({ 'link.userId': userId }),
    ).toBe(0);
    // Data of other accounts stay.
    expect(
      await connection.db!.collection('development_sessions').countDocuments(),
    ).toBe(1);
    expect(await users().findOne({ userId: other.userId })).toMatchObject({
      status: 'active',
      email: 'jana.tajna@example.test',
    });

    const again = await login();
    expect(again.userId).not.toBe(userId);
  });

  it('rejects a session that survived a crash between closing and the session cleanup', async () => {
    const signed = await login();
    await mutate('post', signed).expect(200);
    const due = new Date(now.getTime() + 7 * DAY);
    await mongoAccountDeletionRepository(connection).closeNextDue(due);
    await session(signed).expect(401, { error: 'ACCOUNT_DISABLED' });
    await mutate('delete', signed).expect(401);
  });

  it('reports deletions that were not closed or published within an hour', async () => {
    const logger = pino({ level: 'silent' });
    const error = vi.spyOn(logger, 'error');
    const repository = mongoAccountDeletionRepository(connection);
    const monitor = overdueDeletionMonitor({
      repository,
      logger,
      now: () => now,
    });
    const signed = await login();
    await mutate('post', signed).expect(200);
    await monitor.once();
    expect(error).not.toHaveBeenCalled();

    now = new Date(now.getTime() + 7 * DAY + 2 * 60 * 60 * 1000);
    await monitor.once();
    expect(error).toHaveBeenCalledWith('Account deletion overdue; 1 accounts');

    await job.once();
    await monitor.once();
    expect(error).toHaveBeenCalledTimes(1);
    now = new Date(now.getTime() + 2 * 60 * 60 * 1000);
    await monitor.once();
    expect(error).toHaveBeenCalledTimes(2);
    await users().updateOne(
      { userId: signed.userId },
      { $set: { 'deletion.status': 'published' } },
    );
    await monitor.once();
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('closes an account again after a restore that brought it back', async () => {
    const signed = await login();
    // Same writes as in docs/OSOBNI-UDAJE.md, section on restoring a backup.
    await users().updateMany(
      { userId: { $in: [signed.userId] }, status: { $ne: 'deleted' } },
      {
        $set: {
          status: 'disabled',
          deletionRequest: { requestedAt: now, scheduledFor: now },
        },
      },
    );
    await session(signed).expect(401, { error: 'ACCOUNT_DISABLED' });
    expect(await job.once()).toBe(true);
    expect(await users().findOne({ userId: signed.userId })).toMatchObject({
      status: 'deleted',
      deletion: { status: 'pending' },
    });
    expect(
      await connection
        .db!.collection('sessions')
        .countDocuments({ userId: signed.userId }),
    ).toBe(0);
  });

  it('gives a concurrent cancellation and closing exactly one winner', async () => {
    const accounts = mongoAccountDeletionRepository(connection);
    for (let round = 0; round < 15; round++) {
      const { userId } = await mongoAuthRepository(connection).register({
        provider: 'google',
        issuer: 'https://accounts.google.com',
        subject: randomUUID(),
        givenName: 'Jana',
        familyName: null,
        email: null,
      });
      await accounts.request(userId, { requestedAt: now, scheduledFor: now });
      const [cancelled, closed, closedAgain] = await Promise.all([
        accounts.cancel(userId),
        accounts.closeNextDue(now),
        accounts.closeNextDue(now),
      ]);
      expect([closed, closedAgain].filter(Boolean)).toHaveLength(
        cancelled ? 0 : 1,
      );
      expect(await users().findOne({ userId })).toMatchObject(
        cancelled
          ? { status: 'active', givenName: 'Jana' }
          : { status: 'deleted' },
      );
    }
  });
});
