import type {
  AnimalDocumentsState,
  AssessmentStatus,
} from '@anico/shared-schemas';
import { Types, type Connection, type QueryFilter } from 'mongoose';
import { documentsState } from '../../documents/domain/animal-documents.js';
import type {
  AnimalPhoto,
  AnimalRecord,
  ProfileValues,
} from '../domain/entity.js';
import type { AnimalRepository } from '../domain/ports.js';
import {
  animalModel,
  toAnimalPhoto,
  PROFILE_WITH_DOCUMENT_STATUSES,
  WRITABLE_ANIMAL,
  type StoredAnimal,
  type StoredDocumentVersion,
  type StoredPhoto,
} from '../../../database/animal-model.js';
import { blockingOfferArrayFilter } from '../../offers/infrastructure/offer-filters.js';

type StoredProfile = Omit<StoredAnimal, 'documents' | 'documentsRevision'> & {
  _id: Types.ObjectId;
  documents?: Pick<StoredDocumentVersion, 'isCurrent' | 'assessmentStatus'>[];
};

/** Pořadí stavů z `documentsState` (UC-03/7): vyšší priorita přebíjí nižší. */
const DOCUMENTS_STATE_PRIORITY = ['PENDING', 'APPROVED', 'REJECTED'] as const;
const currentVersionIn = (statuses: readonly AssessmentStatus[]) => ({
  $elemMatch: { isCurrent: true, assessmentStatus: { $in: statuses } },
});

/**
 * Filtr v databázi odpovídající odvozenému `documentsState`, aby stránkování podle kurzoru
 * zůstalo úplné: stav S = aktuální verze se stavem S a žádná aktuální s vyšší prioritou;
 * NOT_SUBMITTED = žádná aktuální verze (i chybějící pole `documents`).
 */
function documentsStateFilter(
  state: AnimalDocumentsState,
): QueryFilter<StoredAnimal> {
  if (state === 'NOT_SUBMITTED')
    return { documents: { $not: currentVersionIn(DOCUMENTS_STATE_PRIORITY) } };
  const higher = DOCUMENTS_STATE_PRIORITY.slice(
    0,
    DOCUMENTS_STATE_PRIORITY.indexOf(state),
  );
  return {
    $and: [
      { documents: currentVersionIn([state]) },
      ...(higher.length > 0
        ? [{ documents: { $not: currentVersionIn(higher) } }]
        : []),
    ],
  };
}

/** Záznamy z doby před UC-02 nová pole nemají; chybějící údaj je `null`. */
function toRecord(doc: StoredProfile): AnimalRecord {
  return {
    id: doc._id.toString(),
    ownerUserId: doc.ownerUserId,
    name: doc.name,
    species: doc.species,
    breedId: doc.breedId,
    sex: doc.sex,
    birthDate: doc.birthDate ?? null,
    coatColor: doc.coatColor ?? null,
    weightKg: doc.weightKg ?? null,
    city: doc.city ?? null,
    pedigreeNumber: doc.pedigreeNumber ?? null,
    microchipNumber: doc.microchipNumber ?? null,
    description: doc.description ?? null,
    photos: (doc.photos ?? []).map(toAnimalPhoto),
    revision: doc.profileRevision ?? 0,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    documentsState: documentsState(doc.documents ?? []),
    // záznamy před zavedením archivace pole nemají: aktivní
    active: doc.active !== false,
  };
}

function toStoredPhoto(photo: AnimalPhoto): StoredPhoto {
  return {
    _id: new Types.ObjectId(photo.id),
    file: photo.file,
    variants: photo.variants,
    isPrimary: photo.isPrimary,
  };
}

function storedProfile(values: ProfileValues & { photos: AnimalPhoto[] }) {
  return { ...values, photos: values.photos.map(toStoredPhoto) };
}

export function mongooseAnimalRepository(
  connection: Connection,
): AnimalRepository {
  const model = animalModel(connection);
  return {
    async create({ id, ...record }) {
      const doc = await model.create({
        ...storedProfile(record),
        _id: new Types.ObjectId(id),
      });
      return toRecord(doc.toObject());
    },
    async find(id) {
      const doc = await model
        .findById(id, PROFILE_WITH_DOCUMENT_STATUSES)
        .lean<StoredProfile>();
      return doc ? toRecord(doc) : null;
    },
    async list(ownerUserId, query) {
      const filter: QueryFilter<StoredAnimal> = {
        ownerUserId,
        // výchozí seznam jen aktivní; `archived=true` jen archivovaná (filtr v DB kvůli kurzoru)
        active: query.archived === 'true' ? false : { $ne: false },
      };
      if (query.species) filter.species = query.species;
      if (query.breedId) filter.breedId = query.breedId;
      if (query.sex) filter.sex = query.sex;
      if (query.documentsState)
        Object.assign(filter, documentsStateFilter(query.documentsState));
      if (query.before) filter._id = { $lt: new Types.ObjectId(query.before) };
      const docs = await model
        .find(filter, PROFILE_WITH_DOCUMENT_STATUSES)
        .sort({ _id: -1 })
        .limit(query.limit + 1)
        .lean<StoredProfile[]>();
      const items = docs.slice(0, query.limit).map(toRecord);
      return {
        items,
        nextCursor: docs.length > query.limit ? items.at(-1)!.id : null,
      };
    },
    async update(id, ownerUserId, expectedRevision, next) {
      // profil i fotografie jedním zápisem jednoho dokumentu; `documents` se nedotýká
      const doc = await model
        .findOneAndUpdate(
          {
            _id: id,
            ownerUserId,
            ...WRITABLE_ANIMAL,
            // záznamy před UC-02 revizi nemají; revize 0 = žádná úprava profilu
            ...(expectedRevision === 0
              ? { profileRevision: { $in: [0, null] } }
              : { profileRevision: expectedRevision }),
          },
          {
            $set: {
              ...storedProfile(next),
              profileRevision: expectedRevision + 1,
            },
          },
          {
            returnDocument: 'after',
            runValidators: true,
            projection: PROFILE_WITH_DOCUMENT_STATUSES,
          },
        )
        .lean<StoredProfile>();
      return doc ? toRecord(doc) : null;
    },
    async deleteOwned(id, ownerUserId) {
      // Zvíře, fotografie i všechny verze dokladů zmizí jedním zápisem (UC-02/6); podmínka
      // „bez nabídky“ je v témže filtru, souběžně přidaná nabídka smazání zablokuje.
      const doc = await model
        .findOneAndDelete(
          { _id: id, ownerUserId, 'offers.0': { $exists: false } },
          {
            projection: {
              'documents.file.fileReference': 1,
              'photos.file.fileReference': 1,
              'photos.variants': 1,
            },
          },
        )
        .lean();
      if (!doc)
        return (await model.exists({
          _id: id,
          ownerUserId,
          'offers.0': { $exists: true },
        }))
          ? { status: 'HAS_OFFERS' }
          : { status: 'NOT_FOUND' };
      return {
        status: 'DELETED',
        documentFiles: (doc.documents ?? []).map(
          (version) => version.file.fileReference,
        ),
        photoFiles: (doc.photos ?? []).map((photo) => photo.file.fileReference),
        photoVariantFiles: (doc.photos ?? []).flatMap((photo) =>
          photo.variants
            ? [
                photo.variants.thumbnail.fileReference,
                photo.variants.preview.fileReference,
              ]
            : [],
        ),
      };
    },
    async archive(id, ownerUserId, now) {
      // `active: false` i stažení blokující nabídky jedním zápisem jednoho dokumentu; filtr
      // `active` brání opakovanému zápisu, už archivované zvíře se jen přečte. Přímo přes
      // ovladač: Mongoose neumí přetypovat `$or` v `arrayFilters` (strict schéma nabídky).
      const doc = await model.collection.findOneAndUpdate(
        { _id: new Types.ObjectId(id), ownerUserId, ...WRITABLE_ANIMAL },
        {
          $set: {
            active: false,
            'offers.$[blocking].withdrawn': true,
            'offers.$[blocking].withdrawnAt': now,
            updatedAt: new Date(),
          },
        },
        {
          returnDocument: 'after',
          arrayFilters: [blockingOfferArrayFilter('blocking', now)],
          projection: PROFILE_WITH_DOCUMENT_STATUSES,
        },
      );
      if (doc) return toRecord(doc as unknown as StoredProfile);
      const current = await model
        .findOne({ _id: id, ownerUserId }, PROFILE_WITH_DOCUMENT_STATUSES)
        .lean<StoredProfile>();
      return current ? toRecord(current) : null;
    },
    async restore(id, ownerUserId) {
      const doc = await model
        .findOneAndUpdate(
          { _id: id, ownerUserId, active: false },
          { $set: { active: true } },
          {
            returnDocument: 'after',
            projection: PROFILE_WITH_DOCUMENT_STATUSES,
          },
        )
        .lean<StoredProfile>();
      if (doc) return toRecord(doc);
      const current = await model
        .findOne({ _id: id, ownerUserId }, PROFILE_WITH_DOCUMENT_STATUSES)
        .lean<StoredProfile>();
      return current ? toRecord(current) : null;
    },
  };
}
