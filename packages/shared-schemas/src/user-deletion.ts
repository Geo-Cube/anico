import { z } from 'zod';

/** JetStream stream a subject smazaných účtů; zakládá je infrastruktura ve stejných hodnotách. */
export const USER_DELETIONS_STREAM = 'ANICO_USER_DELETIONS';
export const USER_DELETED_SUBJECT = 'anico.dev.auth.user.deleted.v1';
/** Durable consumery vytváří infrastruktura; služby se k nim jen připojí. */
export const BREEDER_USER_DELETIONS_CONSUMER = 'breeder-user-deletions';
export const ANIMAL_USER_DELETIONS_CONSUMER = 'animal-user-deletions';

/**
 * Integrační událost: účet byl nevratně uzavřen a každá služba musí smazat jeho údaje.
 * Nese jen pseudonymní `userId`, žádné osobní údaje. Doručení se může opakovat, zpracování
 * proto musí být idempotentní.
 */
export const UserDeletedEventSchema = z.strictObject({
  eventId: z.uuid(),
  type: z.literal('user.deleted'),
  schemaVersion: z.literal(1),
  producer: z.literal('auth-service'),
  occurredAt: z.iso.datetime(),
  data: z.strictObject({ userId: z.uuid() }),
});
export type UserDeletedEvent = z.infer<typeof UserDeletedEventSchema>;
