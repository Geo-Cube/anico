import { z } from 'zod';

/**
 * Dotaz animal-service → breeder-service na aktuální kontakt chovatele (UC-10, ADR-0010).
 * Core NATS request-reply na privátní sběrnici: zpráva se neukládá (nejde přes JetStream)
 * a odpověď dostane jen inbox tazatele. `.v1` je verze kanálu, verzi payloadu nese
 * `schemaVersion`.
 */
export const BREEDER_CONTACT_SUBJECT = 'anico.dev.breeder.contact.get.v1';
/** Fronta instancí breeder-service: na jeden dotaz odpoví právě jedna. */
export const BREEDER_CONTACT_QUEUE = 'breeder-contacts';

export const BreederContactRequestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  breederId: z.uuid(),
});
export type BreederContactRequest = z.infer<typeof BreederContactRequestSchema>;

/**
 * Jen tato čtyři pole; číslo stanice, certifikát ani stav žádosti kanál nenese.
 * Meze jsou stejné jako při podání žádosti o ověření.
 */
export const BreederContactSchema = z.strictObject({
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  emailAddress: z.email().max(254),
  breedingStationName: z.string().min(1).max(150),
});
export type BreederContact = z.infer<typeof BreederContactSchema>;

/** `found: false` = chovatel neexistuje, nebo nemá ověřený účet. */
export const BreederContactReplySchema = z.discriminatedUnion('found', [
  z.strictObject({
    schemaVersion: z.literal(1),
    found: z.literal(true),
    contact: BreederContactSchema,
  }),
  z.strictObject({
    schemaVersion: z.literal(1),
    found: z.literal(false),
  }),
]);
export type BreederContactReply = z.infer<typeof BreederContactReplySchema>;
