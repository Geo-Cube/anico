import { randomUUID } from 'node:crypto';
import {
  UserDeletedEventSchema,
  UserRegisteredEventSchema,
  type UserDeletedEvent,
  type UserRegisteredEvent,
} from '@anico/shared-schemas';
import type { Logger } from 'pino';
import type { EventOutbox, EventPublisher } from '../domain/event-outbox.js';
import { workerLoop } from './worker-loop.js';

interface DispatcherOptions<Event> {
  outbox: EventOutbox;
  publisher: EventPublisher<Event>;
  logger: Logger;
  now?: () => Date;
}

function eventDispatcher<
  Event extends { eventId: string; data: { userId: string } },
>(
  name: string,
  schema: {
    safeParse(
      value: unknown,
    ): { success: true; data: Event } | { success: false };
  },
  options: DispatcherOptions<Event>,
) {
  const now = options.now ?? (() => new Date());
  async function once() {
    const claim = await options.outbox.claim(
      now(),
      new Date(now().getTime() + 30000),
      randomUUID(),
    );
    if (!claim) return false;
    const parsed = schema.safeParse(claim.event);
    if (
      !parsed.success ||
      parsed.data.eventId !== claim.eventId ||
      parsed.data.data.userId !== claim.userId ||
      Buffer.byteLength(JSON.stringify(parsed.data)) > 16384
    ) {
      await options.outbox.invalid(claim);
      options.logger.error(
        `${name} event quarantined; payload and private details hidden`,
      );
      return true;
    }
    try {
      await options.publisher.publish(parsed.data);
      if (!(await options.outbox.published(claim, now())))
        options.logger.warn(
          `${name} publish lease changed; delivery may repeat`,
        );
    } catch {
      const delay = Math.min(
        60000,
        1000 * 2 ** Math.min(claim.attempts - 1, 6),
      );
      await options.outbox.retry(claim, new Date(now().getTime() + delay));
      options.logger.warn(
        `${name} publish failed; retry scheduled, private details hidden`,
      );
    }
    return true;
  }
  const loop = workerLoop({
    name: `${name} dispatcher`,
    once,
    onError: () =>
      options.logger.error(
        `${name} dispatcher unavailable; retrying, private details hidden`,
      ),
    pauseMs: 1000,
  });
  return {
    once,
    start: loop.start,
    async stop() {
      await loop.stop();
      await options.publisher.close();
    },
  };
}
export type EventDispatcher = ReturnType<typeof eventDispatcher>;

export const registrationDispatcher = (
  options: DispatcherOptions<UserRegisteredEvent>,
) => eventDispatcher('Registration', UserRegisteredEventSchema, options);

export const deletionDispatcher = (
  options: DispatcherOptions<UserDeletedEvent>,
) => eventDispatcher('Account deletion', UserDeletedEventSchema, options);
