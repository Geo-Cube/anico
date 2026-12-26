import { z } from 'zod';

/** JetStream stream a subject (dev); infrastruktura je drží ve stejných hodnotách. */
export const BREEDER_VERIFIED_STREAM = 'ANICO_BREEDER_VERIFICATIONS';
/** `.v1` v subjectu je verze kanálu, ne payloadu; verzi payloadu nese `schemaVersion`. */
export const BREEDER_VERIFIED_SUBJECT = 'anico.dev.breeder.verified.v1';
/** Durable consumer animal-service; vytváří ho infrastruktura, služba se k němu jen připojí. */
export const ANIMAL_VERIFIED_BREEDERS_CONSUMER = 'animal-verified-breeders';

const envelope = {
  eventId: z.uuid(),
  type: z.literal('breeder.verified'),
  producer: z.literal('breeder-service'),
  occurredAt: z.iso.datetime(),
};
const verified = {
  breederId: z.uuid(),
  verifiedAt: z.iso.datetime(),
};
/** Stejné meze jako při podání žádosti; po schválení se jméno v breeder-service nemění. */
const personName = z.string().min(1).max(100);

/** Verze 1: jen identita a okamžik schválení (publikovaná do 1. 12. 2026). */
export const BreederVerifiedEventV1Schema = z.strictObject({
  ...envelope,
  schemaVersion: z.literal(1),
  data: z.strictObject(verified),
});

/** Verze 2: navíc jméno schváleného chovatele pro administraci (fronta a detail dokladu). */
export const BreederVerifiedEventV2Schema = z.strictObject({
  ...envelope,
  schemaVersion: z.literal(2),
  data: z.strictObject({
    ...verified,
    firstName: personName,
    lastName: personName,
  }),
});

/**
 * Integrační událost: chovatel byl schválen (UC-01, `isVerified` = true).
 * Schválení je konečné; odebírající služba si drží vlastní projekci ověřených chovatelů
 * a ukládá ji idempotentně podle `breederId`. Publisher posílá verzi 2, consumer přijímá
 * obě verze (starší zprávy zůstávají ve streamu).
 */
export const BreederVerifiedEventSchema = z.discriminatedUnion(
  'schemaVersion',
  [BreederVerifiedEventV1Schema, BreederVerifiedEventV2Schema],
);

export type BreederVerifiedEventV1 = z.infer<
  typeof BreederVerifiedEventV1Schema
>;
export type BreederVerifiedEventV2 = z.infer<
  typeof BreederVerifiedEventV2Schema
>;
export type BreederVerifiedEvent = z.infer<typeof BreederVerifiedEventSchema>;
