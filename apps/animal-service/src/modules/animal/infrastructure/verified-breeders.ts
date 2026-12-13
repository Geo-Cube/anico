import {
  Schema,
  type Connection,
  type Model,
  type InferSchemaType,
} from 'mongoose';
import type { BreederVerification } from '../domain/ports.js';
import type { BreederVerifiedEvent } from '@anico/shared-schemas';

/** Projekce ověřených chovatelů; čte ji i vyhledávání nabídek (`$lookup`, defense in depth). */
export const VERIFIED_BREEDERS_COLLECTION = 'verifiedBreeders';

const schema = new Schema(
  {
    breederId: { type: String, required: true },
    verifiedAt: { type: Date, required: true },
    eventId: { type: String, required: true },
    projectedAt: { type: Date, required: true },
    /** Jen z události verze 2; záznamy z verze 1 je nemají, dokud je nedoplní backfill. */
    firstName: { type: String },
    lastName: { type: String },
  },
  {
    collection: VERIFIED_BREEDERS_COLLECTION,
    autoIndex: false,
    autoCreate: false,
    versionKey: false,
  },
);

/**
 * Schválení je konečné; opakované doručení nemění původní projekci (`verifiedAt`, `eventId`
 * zůstávají z první události). Verze 2 navíc doplní jméno i existujícímu záznamu; jméno se
 * po schválení nemění, opakované nastavení je proto idempotentní.
 */
export function mongoVerifiedBreeders(
  connection: Connection,
): BreederVerification & {
  project(event: BreederVerifiedEvent): Promise<void>;
} {
  const model =
    (connection.models.VerifiedBreeder as
      Model<InferSchemaType<typeof schema>> | undefined) ??
    connection.model('VerifiedBreeder', schema);
  return {
    async isVerified(breederId) {
      return (await model.exists({ breederId })) !== null;
    },
    async project(event) {
      await model.updateOne(
        { breederId: event.data.breederId },
        {
          $setOnInsert: {
            breederId: event.data.breederId,
            verifiedAt: new Date(event.data.verifiedAt),
            eventId: event.eventId,
            projectedAt: new Date(),
          },
          ...(event.schemaVersion === 2
            ? {
                $set: {
                  firstName: event.data.firstName,
                  lastName: event.data.lastName,
                },
              }
            : {}),
        },
        { upsert: true },
      );
    },
  };
}
