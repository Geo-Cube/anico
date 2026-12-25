import { Types, type Connection } from 'mongoose';
import type { StoredAnimal } from '../../../database/animal-model.js';
import {
  DELETED_USERS_COLLECTION,
  type DeletedUser,
} from '../../animal/infrastructure/verified-breeders.js';
import type { UserAnimalData } from '../domain/ports.js';

export function mongoUserAnimalData(connection: Connection): UserAnimalData {
  const animals = connection.collection<
    Partial<StoredAnimal> & { _id: Types.ObjectId }
  >('animals');
  return {
    async nextOwnedAnimal(userId) {
      const animal = await animals.findOne(
        { ownerUserId: userId },
        {
          projection: {
            profileRevision: 1,
            documentsRevision: 1,
            'documents.file.fileReference': 1,
            'photos.file.fileReference': 1,
            'photos.variants': 1,
          },
        },
      );
      if (!animal) return null;
      const photos = animal.photos ?? [];
      return {
        id: animal._id.toString(),
        profileRevision: animal.profileRevision ?? null,
        documentsRevision: animal.documentsRevision ?? null,
        documentFiles: (animal.documents ?? []).map(
          (version) => version.file.fileReference,
        ),
        photoFiles: photos.map((photo) => photo.file.fileReference),
        photoVariantFiles: photos.flatMap((photo) =>
          photo.variants
            ? [
                photo.variants.thumbnail.fileReference,
                photo.variants.preview.fileReference,
              ]
            : [],
        ),
      };
    },
    async removeAnimal({ id, profileRevision, documentsRevision }) {
      // záznamy z doby před zavedením revizí pole nemají; `null` ve filtru je najde také
      await connection.collection('animals').deleteOne({
        _id: new Types.ObjectId(id),
        profileRevision,
        documentsRevision,
      });
    },
    async removeSentInquiries(userId) {
      await connection.collection('animals').updateMany(
        { 'offers.inquiries.senderBreederId': userId },
        {
          $pull: {
            'offers.$[].inquiries': { senderBreederId: userId },
          } as never,
        },
      );
      await connection
        .collection('sentInquiryOrders')
        .deleteMany({ senderBreederId: userId });
    },
    async complete(userId, now) {
      await connection
        .collection<DeletedUser>(DELETED_USERS_COLLECTION)
        .updateOne(
          { _id: userId, completedAt: { $exists: false } },
          { $set: { completedAt: now } },
        );
    },
  };
}
