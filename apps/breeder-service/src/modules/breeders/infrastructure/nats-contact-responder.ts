import {
  connect,
  type Msg,
  type NatsConnection,
  type Subscription,
} from '@nats-io/transport-node';
import {
  BREEDER_CONTACT_QUEUE,
  BREEDER_CONTACT_SUBJECT,
  BreederContactRequestSchema,
  type BreederContactReply,
} from '@anico/shared-schemas';
import type { BreederContact } from '../domain/breeder.js';
import {
  breederBrokerCredentials,
  type BreederBrokerCredentials,
} from './nats-verification-publisher.js';

interface Logger {
  warn(message: string): void;
  error(message: string): void;
}

export interface ContactResponder {
  close(): Promise<void>;
}

/**
 * Odpovídá animal-service na dotaz na aktuální kontakt chovatele (UC-10, ADR-0010) přes core
 * NATS request-reply ve frontě `breeder-contacts`. Kontakt se čte z databáze při každém dotazu;
 * do logu jdou jen texty bez osobních údajů a ID. Odpojení brokeru řeší reconnect, nedostupný
 * broker při startu i odmítnutý odběr (např. broker ještě nemá nová oprávnění) opakované
 * připojení s backoffem; HTTP API služby na brokeru nezávisí.
 * `close()` nejdřív odhlásí odběr a pak počká na odpovědi už přijatých dotazů.
 */
export function natsContactResponder(options: {
  credentials: BreederBrokerCredentials;
  findContact(breederId: string): Promise<BreederContact | null>;
  logger: Logger;
}): ContactResponder {
  const { credentials, logger } = options;
  let stopping = false;
  let connection: NatsConnection | undefined;
  let subscription: Subscription | undefined;
  // přijaté dotazy, jejichž odpověď ještě neodešla
  const answering = new Set<Promise<void>>();
  let wake: (() => void) | undefined;
  // TS knihovna projektu nepokrývá Promise.withResolvers (stejně jako odběr v animal-service).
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

  async function answer(message: Msg) {
    let breederId: string;
    try {
      breederId = BreederContactRequestSchema.parse(message.json()).breederId;
    } catch {
      logger.error('Invalid breeder contact request ignored');
      return;
    }
    let reply: BreederContactReply;
    try {
      const contact = await options.findContact(breederId);
      reply = contact
        ? { schemaVersion: 1, found: true, contact }
        : { schemaVersion: 1, found: false };
    } catch {
      // tazatel po vypršení čekání odpoví 503
      logger.error('Breeder contact lookup failed; request left unanswered');
      return;
    }
    try {
      message.respond(JSON.stringify(reply));
    } catch {
      logger.warn('Breeder contact reply could not be sent');
    }
  }

  const done = (async () => {
    let delay = 250;
    while (!stopping) {
      try {
        connection = await connect({
          servers: credentials.server,
          user: credentials.user,
          pass: credentials.password,
          name: 'anico-breeder-contacts',
          inboxPrefix: '_INBOX.breeder-publisher',
          reconnect: true,
          maxReconnectAttempts: -1,
          reconnectTimeWait: 500,
          timeout: 1_000,
        });
        if (stopping) break;
        subscription = connection.subscribe(BREEDER_CONTACT_SUBJECT, {
          queue: BREEDER_CONTACT_QUEUE,
          callback: (error, message) => {
            if (error) return;
            const reply = answer(message).finally(() =>
              answering.delete(reply),
            );
            answering.add(reply);
          },
        });
        // Odmítnutý odběr spojení nezavře a knihovna ho sama neobnoví; řádné odhlášení
        // při close() chybu nenese, takže se dál čeká na zavření spojení.
        const refused = subscription.closed.then(
          (error) => error ?? new Promise<never>(() => undefined),
        );
        // s neomezeným reconnectem se spojení zavře jen při close() nebo fatální chybě
        const outcome = await Promise.race([
          connection.closed().then((error) => ({ refused: false, error })),
          refused.then((error) => ({ refused: true, error })),
        ]);
        if (outcome.refused) {
          if (!stopping)
            logger.error(
              'Breeder contact subscription refused; retrying with backoff',
            );
        } else {
          delay = 250;
          if (outcome.error && !stopping)
            logger.warn('Contact broker connection closed; reconnecting');
        }
      } catch {
        if (!stopping)
          logger.warn('Contact broker unavailable; retrying with backoff');
      } finally {
        subscription = undefined;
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
    async close() {
      stopping = true;
      wake?.();
      // nové dotazy už nepřijímat: frontu převezme jiná instance, bez ní tazatel vrátí 503
      await subscription?.drain().catch(() => undefined);
      // už přijaté dotazy doběhnou a jejich odpovědi odejdou před zavřením spojení
      await Promise.all(answering);
      await connection?.drain().catch(() => undefined);
      await done;
    },
  };
}

/** Bez credentials souboru odpovídání neběží (`undefined`); kontakty pak animal-service hlásí 503. */
export function configuredContactResponder(
  env: NodeJS.ProcessEnv,
  options: {
    findContact(breederId: string): Promise<BreederContact | null>;
    logger: Logger;
  },
): ContactResponder | undefined {
  const credentials = breederBrokerCredentials(env);
  return credentials && natsContactResponder({ ...options, credentials });
}
