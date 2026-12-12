import { readFile } from 'node:fs/promises';
import { connect, type NatsConnection } from '@nats-io/transport-node';
import {
  BREEDER_CONTACT_SUBJECT,
  BreederContactReplySchema,
  type BreederContactRequest,
} from '@anico/shared-schemas';
import {
  verificationBrokerCredentialsSchema,
  type VerificationBrokerCredentials,
} from '../../animal/infrastructure/nats-verification-consumer.js';
import type { BreederContacts } from '../domain/ports.js';

/** Na odpověď breeder-service se čeká nejvýš 2 s, potom je kontakt nedostupný (503). */
const REQUEST_TIMEOUT_MS = 2_000;

export interface ClosableBreederContacts extends BreederContacts {
  close(): Promise<void>;
}

/**
 * Kontakt chovatele dotazem na breeder-service přes NATS request-reply (UC-10, ADR-0010).
 * Používá scoped účet `animal-consumer` z odběru ověření: smí publikovat jen dotaz na kontakt
 * a odpovědi čte ve vlastním inboxu. Každé volání se ptá znovu, nic se neukládá ani necachuje.
 */
export function natsBreederContacts(options: {
  credentials: VerificationBrokerCredentials;
  timeoutMs?: number;
}): ClosableBreederContacts {
  let connecting: Promise<NatsConnection> | undefined;
  let closed = false;
  const open = () =>
    connect({
      servers: options.credentials.server,
      user: options.credentials.user,
      pass: options.credentials.password,
      name: 'anico-animal-contacts',
      inboxPrefix: '_INBOX.animal-consumer',
      timeout: 1_000,
      reconnect: true,
      maxReconnectAttempts: -1,
      reconnectTimeWait: 500,
    }).catch((error: unknown) => {
      // nepovedené připojení zkusí znovu až další dotaz
      connecting = undefined;
      throw error;
    });
  const connection = async () => {
    const attempt = (connecting ??= open());
    const current = await attempt;
    if (!current.isClosed()) return current;
    // Reconnect klient definitivně vzdal (např. broker po výpadku odmítl přihlášení). Bez nového
    // spojení by kontakt vracel 503 až do restartu služby. Souběžné dotazy otevřou jen jedno.
    if (closed) throw new Error('Breeder contacts closed');
    if (connecting === attempt) connecting = undefined;
    return (connecting ??= open());
  };
  return {
    async find(breederId) {
      if (closed) throw new Error('Breeder contacts closed');
      const request: BreederContactRequest = { schemaVersion: 1, breederId };
      const reply = await (
        await connection()
      ).request(BREEDER_CONTACT_SUBJECT, JSON.stringify(request), {
        timeout: options.timeoutMs ?? REQUEST_TIMEOUT_MS,
      });
      const parsed = BreederContactReplySchema.parse(reply.json());
      return parsed.found ? parsed.contact : null;
    },
    async close() {
      closed = true;
      const current = await connecting?.catch(() => undefined);
      await current?.close();
    },
  };
}

/** Bez credentials souboru (lokální vývoj bez brokeru) je kontakt vždy nedostupný (503). */
export async function configuredBreederContacts(options: {
  file: string | undefined;
  logger: { warn(message: string): void };
}): Promise<ClosableBreederContacts> {
  if (!options.file) {
    options.logger.warn(
      'ANIMAL_VERIFICATION_BROKER_FILE is not set; inquiry contacts are unavailable',
    );
    return {
      find: async () => {
        throw new Error('Breeder contacts are not configured');
      },
      close: async () => undefined,
    };
  }
  let credentials: VerificationBrokerCredentials;
  try {
    credentials = verificationBrokerCredentialsSchema.parse(
      JSON.parse(await readFile(options.file, 'utf8')),
    );
  } catch {
    throw new Error('Invalid animal verification broker credentials file');
  }
  return natsBreederContacts({ credentials });
}
