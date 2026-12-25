import mongoose from 'mongoose';
import { pino } from 'pino';
import { LOG_REDACT_PATHS } from './shared/logging.js';
import { z } from 'zod';
import { createApp } from './app.js';
import { migrateDatabase } from './database/engine.js';
import { loadMigrations } from './database/registry.js';
import { databaseTarget } from './database/policy.js';
import { createModules } from './modules/index.js';
import { gridFsFileStorage } from './modules/breeders/infrastructure/gridfs-file-storage.js';
import { loggingDecisionNotifier } from './modules/breeders/infrastructure/logging-decision-notifier.js';
import { mongooseBreederRepository } from './modules/breeders/infrastructure/mongoose-breeder-repository.js';
import { apiDocsEnabled } from './openapi/docs-router.js';
import { requestAuthenticator } from '@anico/auth';
import {
  verificationDispatcher,
  type VerificationDispatcher,
} from './modules/breeders/application/verification-dispatcher.js';
import { mongoVerificationOutbox } from './modules/breeders/infrastructure/verification-outbox.js';
import { configuredVerificationPublisher } from './modules/breeders/infrastructure/nats-verification-publisher.js';
import {
  configuredContactResponder,
  type ContactResponder,
} from './modules/breeders/infrastructure/nats-contact-responder.js';
import { getBreederContact } from './modules/breeders/application/get-breeder-contact.js';
import { deleteBreederData } from './modules/breeders/application/delete-breeder-data.js';
import { mongoBreederDataEraser } from './modules/breeders/infrastructure/breeder-data-eraser.js';
import {
  configuredUserDeletionConsumer,
  type UserDeletionConsumer,
} from './modules/breeders/infrastructure/nats-user-deletion-consumer.js';
import { closeObservability, initObservability } from './observability.js';

const env = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(3003),
    HOST: z.enum(['127.0.0.1', '0.0.0.0', '::1', '::']).default('127.0.0.1'),
    MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\//),
    MIGRATE_ON_START: z.enum(['true', 'false']).default('false'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    SENTRY_DSN: z.union([z.literal(''), z.url()]).optional(),
    SENTRY_RELEASE: z.string().optional(),
  })
  .parse(process.env);

initObservability({
  dsn: env.SENTRY_DSN,
  environment: process.env.APP_ENV || 'local',
  release: env.SENTRY_RELEASE,
  service: 'breeder-service',
});

const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'breeder-service' },
  redact: LOG_REDACT_PATHS,
});

const connection = mongoose.createConnection();
let dispatcher: VerificationDispatcher | undefined;
let contactResponder: ContactResponder | undefined;
let deletionConsumer: UserDeletionConsumer | undefined;

try {
  const authenticate = requestAuthenticator(process.env);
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
  // jeden repozitář: model `Breeder` lze na spojení zaregistrovat jen jednou
  const repository = mongooseBreederRepository(connection);
  const files = gridFsFileStorage(connection);
  const modules = createModules(connection, {
    repository,
    files,
    notifier: loggingDecisionNotifier(logger),
    logger,
  });
  // indexy (unikátní breederId apod.) všech modulů musí existovat před přijetím provozu
  await Promise.all(
    Object.values(connection.models).map((model) => model.init()),
  );
  const publisher = configuredVerificationPublisher(process.env);
  if (publisher) {
    dispatcher = verificationDispatcher({
      outbox: mongoVerificationOutbox(connection),
      publisher,
      logger,
    });
    dispatcher.start();
  } else {
    logger.warn(
      'Verification publisher disabled: broker file missing; pending events retained',
    );
  }
  contactResponder = configuredContactResponder(process.env, {
    findContact: getBreederContact(repository),
    logger,
  });
  if (!contactResponder) {
    logger.warn(
      'Contact responder disabled: broker file missing; inquiry contacts unavailable',
    );
  }
  deletionConsumer = configuredUserDeletionConsumer(process.env, {
    deleteUserData: deleteBreederData({
      eraser: mongoBreederDataEraser(connection),
      files,
    }),
    logger,
  });
  if (!deletionConsumer) {
    logger.warn(
      'User deletion consumer disabled: broker file missing; data of deleted accounts are kept',
    );
  }
  logger.warn(
    'E-mail delivery is not configured: decision e-mails are only logged (development adapter)',
  );
  let stopping = false;
  const app = createApp({
    logger,
    modules,
    ...(authenticate ? { authenticate } : {}),
    apiDocs: apiDocsEnabled(process.env),
    isReady: () =>
      !stopping &&
      connection.readyState === 1 &&
      (deletionConsumer?.isReady() ?? true),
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
      await dispatcher?.stop();
      await contactResponder?.close();
      await deletionConsumer?.close();
      await connection.close();
      logger.info('Server stopped');
      process.exitCode = code;
    } catch (error) {
      logger.error({ err: error }, 'Shutdown failed');
      await dispatcher?.stop().catch(() => undefined);
      await contactResponder?.close().catch(() => undefined);
      await deletionConsumer?.close().catch(() => undefined);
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
  await dispatcher?.stop().catch(() => undefined);
  await contactResponder?.close().catch(() => undefined);
  await deletionConsumer?.close().catch(() => undefined);
  await connection.close();
  process.exitCode = 1;
}
