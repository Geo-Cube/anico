import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { connect, type NatsConnection } from '@nats-io/transport-node';
import { jetstream } from '@nats-io/jetstream';
import {
  USER_DELETED_SUBJECT,
  USER_DELETIONS_STREAM,
  type UserDeletedEvent,
  type UserRegisteredEvent,
} from '@anico/shared-schemas';
import type { EventPublisher } from '../domain/event-outbox.js';

export const registrationSubject = 'anico.dev.auth.user.registered.v1';
export const registrationStream = 'ANICO_AUTH_REGISTRATIONS';
const credentialsSchema = z.strictObject({
  server: z.string().refine((value) => {
    if (/^nats:\/\/anico-(dev|prod)-events:4222$/.test(value)) return true;
    const match = /^nats:\/\/127\.0\.0\.1:(\d+)$/.exec(value);
    return match !== null && Number(match[1]) > 0 && Number(match[1]) <= 65535;
  }),
  user: z.literal('auth-publisher'),
  password: z.string().regex(/^[a-f0-9]{64}$/),
});
interface BrokerAccount {
  server: string;
  user: string;
  password: string;
}
function natsEventPublisher<Event extends { eventId: string }>(
  options: BrokerAccount,
  { subject, stream }: { subject: string; stream: string },
): EventPublisher<Event> {
  let connection: NatsConnection | undefined;
  let closed = false;
  return {
    async publish(event) {
      if (closed) throw new Error('Publisher closed');
      if (!connection || connection.isClosed())
        connection = await connect({
          servers: options.server,
          user: options.user,
          pass: options.password,
          name: 'anico-auth-publisher',
          inboxPrefix: '_INBOX.auth-publisher',
          timeout: 3000,
          reconnect: false,
        });
      const ack = await jetstream(connection, { timeout: 5000 }).publish(
        subject,
        JSON.stringify(event),
        {
          msgID: event.eventId,
          expect: { streamName: stream },
          timeout: 5000,
        },
      );
      if (ack.stream !== stream) throw new Error('Unexpected event stream');
    },
    async close() {
      closed = true;
      await connection?.close();
    },
  };
}
export const natsRegistrationPublisher = (options: BrokerAccount) =>
  natsEventPublisher<UserRegisteredEvent>(options, {
    subject: registrationSubject,
    stream: registrationStream,
  });
export const natsDeletionPublisher = (options: BrokerAccount) =>
  natsEventPublisher<UserDeletedEvent>(options, {
    subject: USER_DELETED_SUBJECT,
    stream: USER_DELETIONS_STREAM,
  });

/**
 * Account `auth-publisher`. Without explicit enabling the events only wait in
 * the database; production refuses to start, because the other services would
 * never learn about deleted accounts.
 */
export function authBrokerCredentials(
  env: NodeJS.ProcessEnv,
): BrokerAccount | undefined {
  const enabled = env.AUTH_REGISTRATION_PUBLISHER_ENABLED;
  if (enabled === undefined || enabled === 'false') {
    if (env.APP_ENV === 'prod')
      throw new Error('Event publisher is required in production');
    return undefined;
  }
  if (
    enabled !== 'true' ||
    !['dev', 'prod'].includes(env.APP_ENV ?? '') ||
    !env.AUTH_REGISTRATION_BROKER_FILE
  )
    throw new Error('Invalid event publisher configuration');
  try {
    return credentialsSchema.parse(
      JSON.parse(readFileSync(env.AUTH_REGISTRATION_BROKER_FILE, 'utf8')),
    );
  } catch {
    throw new Error('Invalid event broker credentials; private values hidden');
  }
}
