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

/**
 * Náhrobky smazaných účtů (`_id` = `userId`, žádné osobní údaje). Jsou mimo projekci, protože
 * vyhledávání nabídek bere jakýkoli její záznam jako ověřeného chovatele.
 */
export const DELETED_USERS_COLLECTION = 'deletedUsers';
export interface DeletedUser {
  _id: string;
  deletedAt: Date;
  /** Závěrečný průchod smazání doběhl. */
  completedAt?: Date;
}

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
  /**
   * Smaže projekci zaniklého účtu a trvale zabrání jejímu obnovení opožděnou událostí.
   * Vrací čas prvního zpracování smazání; opakování ho nemění.
   */
  forget(userId: string, now: Date): Promise<Date>;
} {
  const model =
    (connection.models.VerifiedBreeder as
      Model<InferSchemaType<typeof schema>> | undefined) ??
    connection.model('VerifiedBreeder', schema);
  const deletedUsers = connection.collection<DeletedUser>(
    DELETED_USERS_COLLECTION,
  );
  return {
    async isVerified(breederId) {
      return (await model.exists({ breederId })) !== null;
    },
    async project(event) {
      const { breederId } = event.data;
      const isDeleted = () =>
        deletedUsers.findOne({ _id: breederId }, { projection: { _id: 1 } });
      if (await isDeleted()) {
        // i po pádu mezi zápisem projekce a následnou kontrolou níže
        await model.deleteOne({ breederId });
        return;
      }
      await model.updateOne(
        { breederId },
        {
          $setOnInsert: {
            breederId,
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
      // Souběžné smazání nejdřív zapíše náhrobek a potom maže projekci: buď smaže tento
      // zápis ono, nebo zde náhrobek uvidíme.
      if (await isDeleted()) await model.deleteOne({ breederId });
    },
    async forget(userId, now) {
      const tombstone = await deletedUsers.findOneAndUpdate(
        { _id: userId },
        { $setOnInsert: { deletedAt: now } },
        { upsert: true, returnDocument: 'after' },
      );
      await model.deleteOne({ breederId: userId });
      return tombstone!.deletedAt;
    },
  };
}
