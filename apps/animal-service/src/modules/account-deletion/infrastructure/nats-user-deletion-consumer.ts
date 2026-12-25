import { connect, type NatsConnection } from '@nats-io/transport-node';
import { jetstream, type ConsumerMessages } from '@nats-io/jetstream';
import {
  ANIMAL_USER_DELETIONS_CONSUMER,
  USER_DELETIONS_STREAM,
  UserDeletedEventSchema,
  type UserDeletedEvent,
} from '@anico/shared-schemas';
import {
  readVerificationBrokerCredentials,
  type VerificationBrokerCredentials,
} from '../../animal/infrastructure/nats-verification-consumer.js';

interface Logger {
  warn(message: string): void;
  error(message: string): void;
}
export interface UserDeletionConsumer {
  /** Broker odběr potvrdil v posledních 10 minutách; bez něj by se účty zavíraly bez smazání dat. */
  isReady(): boolean;
  close(): Promise<void>;
}

/** Jak často se u brokeru ověřuje, že odběr stále existuje a je dostupný. */
const PROBE_MS = 60_000;
/** Čekající zprávy bez posunu potvrzené pozice po tuto dobu znamenají zaseknuté mazání. */
const STALL_MS = 30 * 60_000;
/** Mazání smí trvat déle než `ack_wait` (30 s); průběžně se hlásí, že pokračuje. */
const WORKING_MS = 10_000;
/** Krátký výpadek brokeru nesmí vyřadit celé API; událost mezitím čeká ve streamu. */
const OUTAGE_TOLERANCE_MS = 10 * 60_000;

/**
 * Odběr `user.deleted` z existujícího durable consumeru. Zpráva se potvrdí až po
 * závěrečném průchodu smazání (`done`), do té doby se odkládá; při chybě se doručí znovu.
 * Do logu nejdou ID ani osobní údaje.
 */
export function natsUserDeletionConsumer(options: {
  credentials: VerificationBrokerCredentials;
  deleteUserData(
    userId: string,
  ): Promise<{ done: true } | { done: false; retryInMs: number }>;
  logger: Logger;
  /** Přepisují jen testy. */
  probeMs?: number;
  now?: () => number;
}): UserDeletionConsumer {
  const { credentials, logger } = options;
  const now = options.now ?? Date.now;
  let stopping = false;
  let probe: NodeJS.Timeout | undefined;
  let connection: NatsConnection | undefined;
  let messages: ConsumerMessages | undefined;
  let wake: (() => void) | undefined;
  /** Kdy broker naposledy potvrdil odběr. Objekt `messages` výpadek spojení sám neodhalí. */
  let confirmedAt: number | undefined;
  let stalled: { position: number; since: number } | undefined;
  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        wake = undefined;
        resolve();
      }, ms);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  const done = (async () => {
    let delay = 250;
    while (!stopping) {
      try {
        connection = await connect({
          servers: credentials.server,
          user: credentials.user,
          pass: credentials.password,
          name: 'anico-animal-user-deletions',
          inboxPrefix: '_INBOX.animal-consumer',
          reconnect: true,
          maxReconnectAttempts: -1,
          reconnectTimeWait: 500,
          timeout: 1_000,
        });
        if (stopping) break;
        const consumer = await jetstream(connection).consumers.get(
          USER_DELETIONS_STREAM,
          ANIMAL_USER_DELETIONS_CONSUMER,
        );
        if (stopping) break;
        messages = await consumer.consume({ max_messages: 1 });
        delay = 250;
        confirmedAt = now();
        const current = messages;
        const { created } = await consumer.info(true);
        probe = setInterval(() => {
          consumer.info().then(
            (info) => {
              if (messages !== current) return;
              // Znovu vytvořený odběr: dosavadní čtení patří zaniklému a zprávy nedostává.
              if (info.created !== created) return current.stop();
              confirmedAt = now();
              const waiting = info.num_pending + info.num_ack_pending;
              const position = info.ack_floor.stream_seq;
              if (waiting === 0) stalled = undefined;
              else if (stalled?.position !== position)
                stalled = { position, since: confirmedAt };
              else if (confirmedAt - stalled.since >= STALL_MS) {
                logger.error(
                  `User deletion stalled; ${waiting} deleted accounts waiting`,
                );
                stalled.since = confirmedAt;
              }
            },
            // Broker nebo odběr není dostupný: ukončit čtení, smyčka se připojí znovu.
            () => {
              if (messages === current) current.stop();
            },
          );
        }, options.probeMs ?? PROBE_MS);
        probe.unref();
        for await (const message of messages) {
          if (stopping) {
            // doručená, ale nezpracovaná zpráva by jinak čekala na ack_wait
            message.nak();
            await connection.flush();
            break;
          }
          let event: UserDeletedEvent;
          try {
            event = UserDeletedEventSchema.parse(JSON.parse(message.string()));
          } catch {
            logger.error('Invalid user deletion event terminated');
            message.term();
            continue;
          }
          const working = setInterval(() => message.working(), WORKING_MS);
          try {
            const result = await options.deleteUserData(event.data.userId);
            if (result.done) message.ack();
            else message.nak(result.retryInMs);
          } catch {
            logger.error('User data deletion failed; delivery delayed');
            message.nak(5_000);
          } finally {
            clearInterval(working);
          }
        }
      } catch {
        if (!stopping)
          logger.warn(
            'User deletion broker unavailable; retrying with backoff',
          );
      } finally {
        clearInterval(probe);
        messages?.stop();
        messages = undefined;
        await connection?.close();
        connection = undefined;
      }
      if (!stopping) {
        await pause(delay);
        delay = Math.min(delay * 2, 30_000);
      }
    }
  })();
  return {
    isReady: () =>
      !stopping &&
      confirmedAt !== undefined &&
      now() - confirmedAt < OUTAGE_TOLERANCE_MS,
    async close() {
      stopping = true;
      wake?.();
      messages?.stop();
      await done;
    },
  };
}

/** Bez credentials souboru odběr neběží; v produkci ho vyžaduje už odběr ověření. */
export async function configuredUserDeletionConsumer(
  options: Omit<
    Parameters<typeof natsUserDeletionConsumer>[0],
    'credentials'
  > & { file: string | undefined },
): Promise<UserDeletionConsumer> {
  if (!options.file) {
    options.logger.warn(
      'ANIMAL_VERIFICATION_BROKER_FILE is not set; data of deleted accounts are kept',
    );
    return { isReady: () => true, close: async () => undefined };
  }
  return natsUserDeletionConsumer({
    ...options,
    credentials: await readVerificationBrokerCredentials(options.file),
  });
}
