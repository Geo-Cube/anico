import { isValidObjectId, Types, type Connection } from 'mongoose';
import type { Animal, DocumentAnimal } from '@anico/shared-schemas';
import {
  animalModel,
  WRITABLE_ANIMAL,
  type StoredDocumentVersion,
} from '../../../database/animal-model.js';
import type { DocumentVersion } from '../domain/animal-documents.js';
import type {
  AnimalDocumentsRepository,
  DocumentOwner,
} from '../domain/ports.js';
import { VERIFIED_BREEDERS_COLLECTION } from '../../animal/infrastructure/verified-breeders.js';

type StoredOwner = { firstName?: string | null; lastName?: string | null };

/** Záznam projekce z události verze 1 jméno nemá. */
function toOwner(stored: StoredOwner | null | undefined): DocumentOwner | null {
  return stored?.firstName && stored.lastName
    ? { firstName: stored.firstName, lastName: stored.lastName }
    : null;
}

const OWNER_FIELDS = { _id: 0, firstName: 1, lastName: 1 } as const;

function toDomain(stored: StoredDocumentVersion): DocumentVersion {
  return {
    id: stored._id.toString(),
    documentType: stored.documentType,
    versionNumber: stored.versionNumber,
    previousDocumentId: stored.previousDocumentId?.toString() ?? null,
    isCurrent: stored.isCurrent,
    file: {
      fileName: stored.file.fileName,
      fileReference: stored.file.fileReference,
      contentType: stored.file.contentType,
      size: stored.file.size,
    },
    assessmentStatus: stored.assessmentStatus,
    submittedAt: stored.submittedAt,
    submittedBy: stored.submittedBy,
    reviewedBy: stored.reviewedBy,
    reviewedAt: stored.reviewedAt,
    rejectionReason: stored.rejectionReason,
  };
}

function toStored(version: DocumentVersion): StoredDocumentVersion {
  return {
    ...version,
    _id: new Types.ObjectId(version.id),
    previousDocumentId: version.previousDocumentId
      ? new Types.ObjectId(version.previousDocumentId)
      : null,
  };
}

/** Údaje zvířete, které posuzovatel vidí u dokladu (fronta i historie). */
const ANIMAL_FIELDS = {
  ownerUserId: 1,
  name: 1,
  species: 1,
  breedId: 1,
  sex: 1,
  birthDate: 1,
  coatColor: 1,
  weightKg: 1,
  city: 1,
  pedigreeNumber: 1,
  microchipNumber: 1,
} as const;

type StoredAnimalFields = {
  _id: Types.ObjectId;
  ownerUserId: string;
  name: string;
  species: Animal['species'];
  breedId: string;
  sex: Animal['sex'];
  birthDate?: string | null;
  coatColor?: string | null;
  weightKg?: number | null;
  city?: string | null;
  pedigreeNumber?: string | null;
  microchipNumber?: string | null;
};

function toDocumentAnimal(row: StoredAnimalFields): DocumentAnimal {
  return {
    id: row._id.toString(),
    ownerUserId: row.ownerUserId,
    name: row.name,
    species: row.species,
    breedId: row.breedId,
    sex: row.sex,
    birthDate: row.birthDate ?? null,
    coatColor: row.coatColor ?? null,
    weightKg: row.weightKg ?? null,
    city: row.city ?? null,
    pedigreeNumber: row.pedigreeNumber ?? null,
    microchipNumber: row.microchipNumber ?? null,
  };
}

/** Doklady jsou pole `documents` v dokumentu zvířete; každý zápis je jeden atomický update (ADR-0005). */
export function mongooseDocumentsRepository(
  connection: Connection,
): AnimalDocumentsRepository {
  const model = animalModel(connection);
  return {
    async load(animalId) {
      if (!isValidObjectId(animalId)) return null;
      const doc = await model
        .findById(animalId, {
          ...ANIMAL_FIELDS,
          documents: 1,
          documentsRevision: 1,
          active: 1,
        })
        .lean();
      if (!doc) return null;
      return {
        animal: toDocumentAnimal(doc),
        revision: doc.documentsRevision ?? 0,
        versions: (doc.documents ?? []).map(toDomain),
        active: doc.active !== false,
      };
    },

    async saveVersions(
      animalId,
      ownerUserId,
      expectedRevision,
      versions,
      replacementId,
    ) {
      const result = await model.updateOne(
        {
          _id: animalId,
          ownerUserId,
          // archivace a podání se nepřekrývají: podmínka je v témže zápisu
          ...WRITABLE_ANIMAL,
          ...(replacementId
            ? {
                documents: {
                  $elemMatch: {
                    _id: new Types.ObjectId(replacementId),
                    isCurrent: true,
                    assessmentStatus: 'REJECTED',
                  },
                },
              }
            : {}),
          // dokumenty před zavedením dokladů pole nemají; revize 0 = žádný zápis dokladů
          ...(expectedRevision === 0
            ? { documentsRevision: { $in: [0, null] } }
            : { documentsRevision: expectedRevision }),
        },
        {
          $set: {
            documents: versions.map(toStored),
            documentsRevision: expectedRevision + 1,
          },
        },
        { runValidators: true, timestamps: false },
      );
      return result.modifiedCount === 1;
    },

    async decide(animalId, documentId, decision) {
      if (!isValidObjectId(animalId) || !isValidObjectId(documentId))
        return null;
      const doc = await model
        .findOneAndUpdate(
          {
            _id: animalId,
            documents: {
              $elemMatch: {
                _id: new Types.ObjectId(documentId),
                isCurrent: true,
                assessmentStatus: 'PENDING',
              },
            },
          },
          {
            $set: {
              'documents.$.assessmentStatus': decision.assessmentStatus,
              'documents.$.reviewedBy': decision.reviewedBy,
              'documents.$.reviewedAt': decision.reviewedAt,
              'documents.$.rejectionReason': decision.rejectionReason,
            },
            // souběžné podání vychází ze starší revize a rozhodnutí tak nepřepíše
            $inc: { documentsRevision: 1 },
          },
          {
            returnDocument: 'after',
            timestamps: false,
            projection: { documents: { $elemMatch: { _id: documentId } } },
          },
        )
        .lean();
      const decided = doc?.documents?.[0];
      return decided ? toDomain(decided) : null;
    },

    async reviewQueue(limit) {
      const rows = await model.aggregate<
        StoredAnimalFields & {
          document: StoredDocumentVersion;
          owner: StoredOwner[];
        }
      >([
        {
          $match: {
            documents: {
              $elemMatch: { isCurrent: true, assessmentStatus: 'PENDING' },
            },
          },
        },
        { $unwind: '$documents' },
        {
          $match: {
            'documents.isCurrent': true,
            'documents.assessmentStatus': 'PENDING',
          },
        },
        { $sort: { 'documents.submittedAt': 1, 'documents._id': 1 } },
        { $limit: limit },
        // jméno vlastníka z projekce ověřených chovatelů (unikátní `breederId`) v témže
        // dotazu, až po `$limit`; bez dotazu na každou položku fronty
        {
          $lookup: {
            from: VERIFIED_BREEDERS_COLLECTION,
            localField: 'ownerUserId',
            foreignField: 'breederId',
            pipeline: [{ $project: OWNER_FIELDS }, { $limit: 1 }],
            as: 'owner',
          },
        },
        { $project: { ...ANIMAL_FIELDS, document: '$documents', owner: 1 } },
      ]);
      return rows.map((row) => ({
        version: toDomain(row.document),
        animal: { ...toDocumentAnimal(row), owner: toOwner(row.owner[0]) },
      }));
    },

    async ownerName(ownerUserId) {
      return toOwner(
        await connection
          .collection(VERIFIED_BREEDERS_COLLECTION)
          .findOne<StoredOwner>(
            { breederId: ownerUserId },
            { projection: OWNER_FIELDS },
          ),
      );
    },
  };
}
