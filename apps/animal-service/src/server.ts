import mongoose from 'mongoose';
import { pino } from 'pino';
import { z } from 'zod';
import { requestAuthenticator } from '@anico/auth';
import { createApp } from './app.js';
import { createModules } from './modules/index.js';
import { migrateDatabase } from './database/engine.js';
import { loadMigrations } from './database/registry.js';
import { databaseTarget } from './database/policy.js';
import { mongoVerifiedBreeders } from './modules/animal/infrastructure/verified-breeders.js';
import { configuredVerificationConsumer } from './modules/animal/infrastructure/nats-verification-consumer.js';
import { configuredBreederContacts } from './modules/offers/infrastructure/nats-breeder-contacts.js';
import { gridFsFileStorage } from './files/gridfs-file-storage.js';
import { deleteUserData } from './modules/account-deletion/application/delete-user-data.js';
import { mongoUserAnimalData } from './modules/account-deletion/infrastructure/mongo-user-animal-data.js';
import { configuredUserDeletionConsumer } from './modules/account-deletion/infrastructure/nats-user-deletion-consumer.js';
import { apiDocsEnabled } from './openapi/docs-router.js';
import { closeObservability, initObservability } from './observability.js';

const env = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(3002),
    HOST: z.enum(['127.0.0.1', '0.0.0.0', '::1', '::']).default('127.0.0.1'),
    MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\//),
    MIGRATE_ON_START: z.enum(['true', 'false']).default('false'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    ANIMAL_VERIFICATION_BROKER_FILE: z.string().optional(),
    SENTRY_DSN: z.union([z.literal(''), z.url()]).optional(),
    SENTRY_RELEASE: z.string().optional(),
  })
  .parse(process.env);

initObservability({
  dsn: env.SENTRY_DSN,
  environment: process.env.APP_ENV || 'local',
  release: env.SENTRY_RELEASE,
  service: 'animal-service',
  suppressErrorMessages: true,
});

const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'animal-service' },
  redact: [
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers["x-anico-identity"]',
    'req.headers["x-anico-development-token"]',
    'req.headers["cf-access-token"]',
    'req.headers["cf-access-jwt-assertion"]',
    'req.headers["cf-access-client-secret"]',
  ],
});

const connection = mongoose.createConnection();

try {
  await connection.openUri(env.MONGODB_URI, {
    serverSelectionTimeoutMS: 10_000,
  });
  if (env.MIGRATE_ON_START === 'true') {
    try {
      databaseTarget(env.MONGODB_URI, process.env);
      const applied = await migrateDatabase(connection, await loadMigrations());
      logger.info(
        { applied },
        'Database migrations verified before HTTP startup',
      );
    } catch {
      throw new Error(
        'Database migrations failed; inspect db:status before retrying',
      );
    }
  }
  let stopping = false;
  const authenticate = requestAuthenticator(process.env);
  const verification = mongoVerifiedBreeders(connection);
  const consumer = await configuredVerificationConsumer({
    file: env.ANIMAL_VERIFICATION_BROKER_FILE,
    required: process.env.APP_ENV === 'prod',
    project: verification.project,
    logger,
  });
  const contacts = await configuredBreederContacts({
    file: env.ANIMAL_VERIFICATION_BROKER_FILE,
    logger,
  });
  const deletions = await configuredUserDeletionConsumer({
    file: env.ANIMAL_VERIFICATION_BROKER_FILE,
    deleteUserData: deleteUserData({
      registry: verification,
      data: mongoUserAnimalData(connection),
      documentFiles: gridFsFileStorage(connection, 'animalDocuments'),
      photos: gridFsFileStorage(connection, 'animalPhotos'),
      photoVariants: gridFsFileStorage(connection, 'animalPhotoVariants'),
    }),
    logger,
  });
  const app = createApp({
    ...(authenticate ? { authenticate } : {}),
    logger,
    apiDocs: apiDocsEnabled(process.env),
    modules: createModules(connection, {
      logger,
      verification,
      contacts,
    }),
    isReady: () =>
      !stopping &&
      connection.readyState === 1 &&
      consumer.isReady() &&
      deletions.isReady(),
  });
  const server = app.listen(env.PORT, env.HOST, () =>
    logger.info({ port: env.PORT }, 'Server listening'),
  );
  server.on('error', (error) => {
    logger.fatal({ err: error }, 'HTTP server failed');
    void shutdown(1);
  });

  async function shutdown(code: number) {
    if (stopping) return;
    stopping = true;
    const timeout = setTimeout(() => process.exit(1), 10_000);
    timeout.unref();
    try {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      await consumer.close();
      await contacts.close();
      await deletions.close();
      await connection.close();
      logger.info('Server stopped');
      process.exitCode = code;
    } catch (error) {
      logger.error({ err: error }, 'Shutdown failed');
      await connection.close().catch(() => undefined);
      process.exitCode = 1;
    } finally {
      await closeObservability(2_000);
      clearTimeout(timeout);
    }
  }

  process.once('SIGINT', () => void shutdown(0));
  process.once('SIGTERM', () => void shutdown(0));
} catch {
  logger.fatal(
    'Startup failed; inspect database connectivity and migration status. Private details suppressed.',
  );
  await closeObservability(2_000);
  await connection.close();
  process.exitCode = 1;
}
