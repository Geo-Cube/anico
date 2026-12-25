import { readFile } from 'node:fs/promises';
import { connect, type NatsConnection } from '@nats-io/transport-node';
import { jetstream, type ConsumerMessages } from '@nats-io/jetstream';
import { z } from 'zod';
import {
  BREEDER_VERIFIED_STREAM,
  ANIMAL_VERIFIED_BREEDERS_CONSUMER,
  BreederVerifiedEventSchema,
  type BreederVerifiedEvent,
} from '@anico/shared-schemas';

export const verificationBrokerCredentialsSchema = z.strictObject({
  server: z.string().refine((value) => {
    if (/^nats:\/\/anico-(dev|prod)-events:4222$/.test(value)) return true;
    try {
      const url = new URL(value);
      return (
        url.protocol === 'nats:' &&
        url.hostname === '127.0.0.1' &&
        /^\d+$/.test(url.port) &&
        Number(url.port) > 0 &&
        Number(url.port) <= 65535 &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        !url.pathname
      );
    } catch {
      return false;
    }
  }),
  user: z.literal('animal-consumer'),
  password: z.string().regex(/^[a-fA-F0-9]{64}$/),
});
export type VerificationBrokerCredentials = z.infer<
  typeof verificationBrokerCredentialsSchema
>;

/** Přihlašovací údaje účtu `animal-consumer` ze souboru `ANIMAL_VERIFICATION_BROKER_FILE`. */
export async function readVerificationBrokerCredentials(
  file: string,
): Promise<VerificationBrokerCredentials> {
  try {
    return verificationBrokerCredentialsSchema.parse(
      JSON.parse(await readFile(file, 'utf8')),
    );
  } catch {
    throw new Error('Invalid animal verification broker credentials file');
  }
}

interface Logger {
  warn(message: string): void;
  error(message: string): void;
}
export interface VerificationConsumer {
  isReady(): boolean;
  close(): Promise<void>;
}

const STALL_CHECK_MS = 60_000;
/** Krátký výpadek brokeru nesmí vyřadit celé API; uložená projekce mezitím platí. */
const OUTAGE_TOLERANCE_MS = 10 * 60_000;

/** Pouze připojení k existujícímu durable consumeru; žádné administrátorské operace. */
export function natsVerificationConsumer(options: {
  credentials: VerificationBrokerCredentials;
  project(event: BreederVerifiedEvent): Promise<void>;
  logger: Logger;
  /** Jak často se ověřuje, že odběr existuje a projekce postupuje; přepisují jen testy. */
  stallCheckMs?: number;
  now?: () => number;
}): VerificationConsumer {
  const now = options.now ?? Date.now;
  let stopping = false;
  let stallCheck: NodeJS.Timeout | undefined;
  /** Kdy broker naposledy potvrdil odběr. Objekt `messages` výpadek spojení sám neodhalí. */
  let confirmedAt: number | undefined;
  let connection: NatsConnection | undefined;
  let messages: ConsumerMessages | undefined;
  let wake: (() => void) | undefined;
  // TS knihovna projektu nepokrývá Promise.withResolvers.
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
          servers: options.credentials.server,
          user: options.credentials.user,
          pass: options.credentials.password,
          inboxPrefix: '_INBOX.animal-consumer',
          reconnect: true,
          maxReconnectAttempts: -1,
          reconnectTimeWait: 500,
          timeout: 1_000,
        });
        if (stopping) break;
        const consumer = await jetstream(connection).consumers.get(
          BREEDER_VERIFIED_STREAM,
          ANIMAL_VERIFIED_BREEDERS_CONSUMER,
        );
        // close() během připojování: pull nezačne, zpráva zůstane dalšímu consumerovi.
        if (stopping) break;
        messages = await consumer.consume({ max_messages: 1 });
        delay = 250;
        // `/ready` zaseknutou projekci neodhalí: čekající zprávy bez posunu
        // potvrzené pozice mezi dvěma kontrolami jsou chyba pro monitoring.
        let stalledAt: number | undefined;
        confirmedAt = now();
        const current = messages;
        const { created } = await consumer.info(true);
        stallCheck = setInterval(() => {
          consumer.info().then(
            (info) => {
              if (messages !== current) return;
              // Znovu vytvořený odběr: dosavadní čtení patří zaniklému a zprávy nedostává.
              if (info.created !== created) return current.stop();
              confirmedAt = now();
              const waiting = info.num_pending + info.num_ack_pending;
              const position = info.ack_floor.stream_seq;
              if (waiting > 0 && position === stalledAt)
                options.logger.error(
                  `Breeder verification projection stalled; ${waiting} events waiting`,
                );
              stalledAt = waiting > 0 ? position : undefined;
            },
            // Broker nebo odběr není dostupný: ukončit čtení, smyčka se připojí znovu.
            () => {
              if (messages === current) current.stop();
            },
          );
        }, options.stallCheckMs ?? STALL_CHECK_MS);
        stallCheck.unref();
        for await (const message of messages) {
          if (stopping) {
            // Doručená, ale nezpracovaná zpráva by jinak čekala na ack_wait (30 s).
            message.nak();
            await connection.flush();
            break;
          }
          let event: BreederVerifiedEvent;
          try {
            event = BreederVerifiedEventSchema.parse(
              JSON.parse(message.string()),
            );
          } catch {
            options.logger.error(
              'Invalid breeder verification event terminated',
            );
            message.term();
            continue;
          }
          try {
            await options.project(event);
            message.ack();
          } catch {
            options.logger.error(
              'Breeder verification projection failed; delivery delayed',
            );
            message.nak(1_000);
          }
        }
      } catch {
        if (!stopping)
          options.logger.warn(
            'Verification broker unavailable; retrying with backoff',
          );
      } finally {
        clearInterval(stallCheck);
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

export async function configuredVerificationConsumer(options: {
  file: string | undefined;
  /** Bez brokeru by nově schválení chovatelé zůstali neověření; v produkci povinný. */
  required: boolean;
  project(event: BreederVerifiedEvent): Promise<void>;
  logger: Logger;
}) {
  if (!options.file) {
    if (options.required)
      throw new Error('ANIMAL_VERIFICATION_BROKER_FILE is required');
    options.logger.warn(
      'ANIMAL_VERIFICATION_BROKER_FILE is not set; serving stored breeder projection without consumer',
    );
    return { isReady: () => true, close: async () => undefined };
  }
  return natsVerificationConsumer({
    ...options,
    credentials: await readVerificationBrokerCredentials(options.file),
  });
}
