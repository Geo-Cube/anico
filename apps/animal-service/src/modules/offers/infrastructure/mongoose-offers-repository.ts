import { isValidObjectId, Types, type Connection } from 'mongoose';
import {
  animalModel,
  WRITABLE_ANIMAL,
  toAnimalPhoto,
  type StoredInquiry,
  type StoredOffer,
} from '../../../database/animal-model.js';
import { VERIFIED_BREEDERS_COLLECTION } from '../../animal/infrastructure/verified-breeders.js';
import type { InquiryRecord, OfferRecord } from '../domain/offer.js';
import type {
  ActiveOfferFilter,
  ActiveOfferSource,
  OfferRepository,
} from '../domain/ports.js';
import { blockingOfferMatch } from './offer-filters.js';
import type { DecideInquiryOutcome } from '../domain/ports.js';

/** Vlastník a identita zvířete, ke kterému nabídka patří (`offers` je podřízené pole). */
interface OfferOwner {
  animalId: Types.ObjectId;
  ownerUserId: string;
}

function toDomain(stored: StoredOffer, owner: OfferOwner): OfferRecord {
  return {
    id: stored._id.toString(),
    animalId: owner.animalId.toString(),
    ownerUserId: owner.ownerUserId,
    regionId: stored.regionId,
    validFrom: stored.validFrom,
    validTo: stored.validTo ?? null,
    message: stored.message ?? null,
    createdAt: stored.createdAt,
    createdBy: stored.createdBy,
    withdrawn: stored.withdrawn === true || stored.withdrawnAt != null,
  };
}

function toStored(offer: OfferRecord): StoredOffer {
  return {
    _id: new Types.ObjectId(offer.id),
    regionId: offer.regionId,
    validFrom: offer.validFrom,
    validTo: offer.validTo,
    message: offer.message,
    createdAt: offer.createdAt,
    createdBy: offer.createdBy,
    withdrawn: offer.withdrawn,
  };
}

function toStoredInquiry(inquiry: InquiryRecord): StoredInquiry {
  return {
    _id: new Types.ObjectId(inquiry.id),
    senderBreederId: inquiry.senderBreederId,
    message: inquiry.message,
    status: inquiry.status,
    submittedAt: inquiry.submittedAt,
    decidedAt: inquiry.decidedAt ?? null,
  };
}

/** Nabídky jsou pole `offers` v dokumentu zvířete; každý zápis je jeden atomický update. */
export function mongooseOffersRepository(
  connection: Connection,
): OfferRepository {
  const model = animalModel(connection);
  return {
    async load(animalId) {
      if (!isValidObjectId(animalId)) return null;
      const doc = await model
        .findById(animalId, { ownerUserId: 1, active: 1, offers: 1 })
        .lean();
      if (!doc) return null;
      const owner = { animalId: doc._id, ownerUserId: doc.ownerUserId };
      return {
        animalId: doc._id.toString(),
        ownerUserId: doc.ownerUserId,
        offers: (doc.offers ?? []).map((offer) => toDomain(offer, owner)),
        active: doc.active !== false,
      };
    },

    async append(offer, now) {
      if (!isValidObjectId(offer.animalId)) return false;
      const result = await model.updateOne(
        {
          _id: offer.animalId,
          ownerUserId: offer.ownerUserId,
          // archivace a nová nabídka se nepřekrývají: podmínka je v témže zápisu
          ...WRITABLE_ANIMAL,
          offers: { $not: { $elemMatch: blockingOfferMatch(now) } },
        },
        { $push: { offers: toStored(offer) } },
        { runValidators: true, timestamps: false },
      );
      return result.modifiedCount === 1;
    },

    async listByOwner(ownerUserId) {
      const docs = await model
        .find(
          { ownerUserId, 'offers.0': { $exists: true } },
          { name: 1, species: 1, breedId: 1, ownerUserId: 1, offers: 1 },
        )
        .lean();
      return docs.flatMap((doc) => {
        const owner = { animalId: doc._id, ownerUserId: doc.ownerUserId };
        const animal = {
          id: doc._id.toString(),
          name: doc.name,
          species: doc.species,
          breedId: doc.breedId,
        };
        return doc.offers.map((offer) => ({
          offer: toDomain(offer, owner),
          animal,
        }));
      });
    },

    async findOwned(offerId, ownerUserId) {
      if (!isValidObjectId(offerId)) return null;
      const id = new Types.ObjectId(offerId);
      const doc = await model
        .findOne(
          { ownerUserId, 'offers._id': id },
          { ownerUserId: 1, offers: { $elemMatch: { _id: id } } },
        )
        .lean();
      const offer = doc?.offers?.[0];
      return doc && offer
        ? toDomain(offer, { animalId: doc._id, ownerUserId: doc.ownerUserId })
        : null;
    },

    async withdraw(offerId, ownerUserId, now) {
      if (!isValidObjectId(offerId)) return null;
      const id = new Types.ObjectId(offerId);
      const doc = await model
        .findOneAndUpdate(
          {
            ownerUserId,
            offers: {
              $elemMatch: { _id: id, ...blockingOfferMatch(now) },
            },
          },
          { $set: { 'offers.$.withdrawn': true, 'offers.$.withdrawnAt': now } },
          {
            new: true,
            timestamps: false,
            projection: { ownerUserId: 1, offers: { $elemMatch: { _id: id } } },
          },
        )
        .lean();
      const offer = doc?.offers?.[0];
      return doc && offer
        ? toDomain(offer, { animalId: doc._id, ownerUserId: doc.ownerUserId })
        : null;
    },

    async findForInquiry(offerId) {
      if (!isValidObjectId(offerId)) return null;
      const id = new Types.ObjectId(offerId);
      const doc = await model
        .findOne(
          { 'offers._id': id },
          {
            name: 1,
            ownerUserId: 1,
            offers: { $elemMatch: { _id: id } },
          },
        )
        .lean();
      const offer = doc?.offers?.[0];
      return doc && offer
        ? {
            animalId: doc._id.toString(),
            animalName: doc.name,
            ownerUserId: doc.ownerUserId,
            offer: toDomain(offer, {
              animalId: doc._id,
              ownerUserId: doc.ownerUserId,
            }),
          }
        : null;
    },

    async findDetail(offerId, viewerUserId) {
      if (!isValidObjectId(offerId)) return null;
      const id = new Types.ObjectId(offerId);
      // inkluzní projekce: soubory, důvody ani posouzení dokladů se nečtou; `offers.$elemMatch`
      // načte celou nabídku včetně všech poptávek, ven z repozitáře jde jen `status` poptávek čtenáře
      const doc = await model
        .findOne(
          { 'offers._id': id },
          {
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
            description: 1,
            'photos._id': 1,
            'photos.isPrimary': 1,
            'documents.documentType': 1,
            'documents.isCurrent': 1,
            'documents.assessmentStatus': 1,
            offers: { $elemMatch: { _id: id } },
          },
        )
        .lean();
      const offer = doc?.offers?.[0];
      if (!doc || !offer) return null;
      return {
        offer: toDomain(offer, {
          animalId: doc._id,
          ownerUserId: doc.ownerUserId,
        }),
        animal: {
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
          photos: (doc.photos ?? []).map((photo) => ({
            id: photo._id.toString(),
            isPrimary: photo.isPrimary,
          })),
          documents: (doc.documents ?? []).map((document) => ({
            documentType: document.documentType,
            isCurrent: document.isCurrent,
            assessmentStatus: document.assessmentStatus,
          })),
        },
        viewerInquiries: (offer.inquiries ?? [])
          .filter((inquiry) => inquiry.senderBreederId === viewerUserId)
          .map((inquiry) => ({ status: inquiry.status })),
      };
    },

    async findPhoto(offerId, photoId) {
      if (!isValidObjectId(offerId)) return null;
      const id = new Types.ObjectId(offerId);
      // neplatné ID fotografie se do projekce nedostane: nabídka se vrátí s `photo: null`
      const doc = await model
        .findOne(
          { 'offers._id': id },
          {
            ownerUserId: 1,
            offers: { $elemMatch: { _id: id } },
            ...(isValidObjectId(photoId) && {
              photos: { $elemMatch: { _id: new Types.ObjectId(photoId) } },
            }),
          },
        )
        .lean();
      const offer = doc?.offers?.[0];
      if (!doc || !offer) return null;
      const photo = doc.photos?.[0];
      return {
        offer: toDomain(offer, {
          animalId: doc._id,
          ownerUserId: doc.ownerUserId,
        }),
        photo: photo ? toAnimalPhoto(photo) : null,
      };
    },

    async findSentInquiry(offerId, inquiryId, senderBreederId) {
      if (!isValidObjectId(offerId) || !isValidObjectId(inquiryId)) return null;
      const id = new Types.ObjectId(offerId);
      const inquiryObjectId = new Types.ObjectId(inquiryId);
      // odesílatel je součástí filtru: cizí poptávka dokument vůbec nenajde; `offers.$elemMatch`
      // načte celou nabídku, ven z repozitáře jde jen tato jedna poptávka
      const doc = await model
        .findOne(
          {
            offers: {
              $elemMatch: {
                _id: id,
                inquiries: {
                  $elemMatch: { _id: inquiryObjectId, senderBreederId },
                },
              },
            },
          },
          { name: 1, ownerUserId: 1, offers: { $elemMatch: { _id: id } } },
        )
        .lean();
      const offer = doc?.offers?.[0];
      const inquiry = offer?.inquiries?.find(
        (stored) =>
          stored._id.equals(inquiryObjectId) &&
          stored.senderBreederId === senderBreederId,
      );
      if (!doc || !offer || !inquiry) return null;
      return {
        inquiry: {
          id: inquiry._id.toString(),
          offerId: offer._id.toString(),
          senderBreederId: inquiry.senderBreederId,
          message: inquiry.message,
          status: inquiry.status,
          submittedAt: inquiry.submittedAt,
          decidedAt: inquiry.decidedAt ?? null,
        },
        offer: toDomain(offer, {
          animalId: doc._id,
          ownerUserId: doc.ownerUserId,
        }),
        animalName: doc.name,
      };
    },

    async appendInquiry(target, inquiry, senderBreederId, now) {
      if (!isValidObjectId(inquiry.offerId)) return false;
      const offerId = new Types.ObjectId(inquiry.offerId);
      const result = await model.updateOne(
        {
          _id: target.animalId,
          ownerUserId: target.ownerUserId,
          offers: {
            $elemMatch: {
              _id: offerId,
              ...blockingOfferMatch(now),
              validFrom: { $lte: now },
              inquiries: {
                $not: {
                  $elemMatch: {
                    senderBreederId,
                    status: 'PENDING',
                  },
                },
              },
            },
          },
        },
        { $push: { 'offers.$.inquiries': toStoredInquiry(inquiry) } },
        { runValidators: true, timestamps: false },
      );
      return result.modifiedCount === 1;
    },

    async findActive(
      filter: ActiveOfferFilter,
      now: Date,
    ): Promise<ActiveOfferSource[]> {
      const offerMatch = {
        ...blockingOfferMatch(now),
        validFrom: { $lte: now },
        ...(filter.regionId && { regionId: filter.regionId }),
      };

      const animalMatch: Record<string, unknown> = {
        offers: { $elemMatch: offerMatch },
        ...(filter.species && { species: filter.species }),
        ...(filter.breedId && { breedId: filter.breedId }),
        ...(filter.sex && { sex: filter.sex }),
      };

      let cursorOffer: { _id: Types.ObjectId; createdAt: Date } | null = null;
      if (filter.before && isValidObjectId(filter.before)) {
        const beforeId = new Types.ObjectId(filter.before);
        // jen `_id` a `createdAt` nabídek zvířete: `$elemMatch` v projekci by vrátil celou
        // nabídku včetně poptávek (odesílatelé, zprávy) a podpole s ním vybrat nejdou
        const cursorDoc = await model
          .findOne(
            { 'offers._id': beforeId },
            { _id: 0, 'offers._id': 1, 'offers.createdAt': 1 },
          )
          .lean<{ offers?: Pick<StoredOffer, '_id' | 'createdAt'>[] }>();
        const found = cursorDoc?.offers?.find((offer) =>
          offer._id.equals(beforeId),
        );
        if (!found) return [];
        cursorOffer = { _id: found._id, createdAt: found.createdAt };
      }

      const unwoundOfferMatch: Record<string, unknown> = {
        'offers.withdrawn': { $ne: true },
        'offers.withdrawnAt': null,
        'offers.validFrom': { $lte: now },
        $or: [{ 'offers.validTo': null }, { 'offers.validTo': { $gt: now } }],
        ...(filter.regionId && { 'offers.regionId': filter.regionId }),
        ...(cursorOffer && {
          $and: [
            {
              $or: [
                { 'offers.createdAt': { $lt: cursorOffer.createdAt } },
                {
                  'offers.createdAt': cursorOffer.createdAt,
                  'offers._id': { $lt: cursorOffer._id },
                },
              ],
            },
          ],
        }),
      };

      interface AggregatedOfferRow {
        _id: Types.ObjectId;
        ownerUserId: string;
        name: string;
        species: ActiveOfferFilter['species'] & string;
        breedId: string;
        sex: ActiveOfferFilter['sex'] & string;
        birthDate?: string | null;
        city?: string | null;
        photos?: { _id: Types.ObjectId; isPrimary: boolean }[];
        documents?: {
          documentType: string;
          isCurrent: boolean;
          assessmentStatus: string;
        }[];
        offers: Omit<StoredOffer, 'inquiries'>;
      }

      const rows = await model.aggregate<AggregatedOfferRow>([
        { $match: animalMatch },
        // obrana do hloubky: jen zvířata ověřených vlastníků (projekce `verifiedBreeders`,
        // unikátní index `breederId`); filtr před `$limit`, aby stránka i kurzor seděly
        {
          $lookup: {
            from: VERIFIED_BREEDERS_COLLECTION,
            localField: 'ownerUserId',
            foreignField: 'breederId',
            pipeline: [{ $project: { _id: 1 } }, { $limit: 1 }],
            as: 'verifiedOwner',
          },
        },
        { $match: { 'verifiedOwner.0': { $exists: true } } },
        { $unwind: '$offers' },
        { $match: unwoundOfferMatch },
        { $sort: { 'offers.createdAt': -1, 'offers._id': -1 } },
        { $limit: filter.limit },
        {
          $project: {
            ownerUserId: 1,
            name: 1,
            species: 1,
            breedId: 1,
            sex: 1,
            birthDate: 1,
            city: 1,
            'photos._id': 1,
            'photos.isPrimary': 1,
            'documents.documentType': 1,
            'documents.isCurrent': 1,
            'documents.assessmentStatus': 1,
            // pole nabídky vyjmenovaná: poptávky (odesílatelé, zprávy) se z DB nečtou
            'offers._id': 1,
            'offers.regionId': 1,
            'offers.validFrom': 1,
            'offers.validTo': 1,
            'offers.message': 1,
            'offers.createdAt': 1,
            'offers.createdBy': 1,
            'offers.withdrawn': 1,
          },
        },
      ]);

      return rows.map((doc) => {
        const primaryPhoto = (doc.photos ?? []).find((p) => p.isPrimary);
        return {
          offer: toDomain(doc.offers, {
            animalId: doc._id,
            ownerUserId: doc.ownerUserId,
          }),
          animal: {
            name: doc.name,
            species: doc.species,
            breedId: doc.breedId,
            sex: doc.sex,
            birthDate: doc.birthDate ?? null,
            city: doc.city ?? null,
            primaryPhotoId: primaryPhoto ? primaryPhoto._id.toString() : null,
            documents: (doc.documents ?? []) as {
              documentType: 'PEDIGREE' | 'HEALTH_RESULTS' | 'BREEDING_APPROVAL';
              isCurrent: boolean;
              assessmentStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
            }[],
          },
        };
      });
    },

    async decideInquiry({
      offerId,
      inquiryId,
      ownerUserId,
      decision,
      decidedAt,
    }): Promise<DecideInquiryOutcome> {
      if (!isValidObjectId(offerId)) return { kind: 'offer_not_found' };
      if (!isValidObjectId(inquiryId)) return { kind: 'inquiry_not_found' };

      const offerObjectId = new Types.ObjectId(offerId);
      const inquiryObjectId = new Types.ObjectId(inquiryId);

      // Atomický podmíněný zápis: ověří vlastníka, aktivní nabídku i stav PENDING najednou.
      // Používáme přímo `model.collection`, protože Mongoose neumí přetypovat `$or` v `arrayFilters`.
      const updated = await model.collection.findOneAndUpdate(
        {
          ownerUserId,
          offers: {
            $elemMatch: {
              _id: offerObjectId,
              withdrawnAt: null,
              inquiries: {
                $elemMatch: {
                  _id: inquiryObjectId,
                  status: 'PENDING',
                },
              },
            },
          },
          $expr: {
            $anyElementTrue: {
              $map: {
                input: { $ifNull: ['$offers', []] },
                as: 'offer',
                in: {
                  $and: [
                    { $eq: ['$$offer._id', offerObjectId] },
                    { $eq: [{ $ifNull: ['$$offer.withdrawnAt', null] }, null] },
                    { $lte: ['$$offer.validFrom', '$$NOW'] },
                    {
                      $or: [
                        { $eq: [{ $ifNull: ['$$offer.validTo', null] }, null] },
                        { $gt: ['$$offer.validTo', '$$NOW'] },
                      ],
                    },
                  ],
                },
              },
            },
          },
        },
        {
          $set: {
            'offers.$[offer].inquiries.$[inquiry].status': decision,
            'offers.$[offer].inquiries.$[inquiry].decidedAt': decidedAt,
          },
        },
        {
          returnDocument: 'after',
          arrayFilters: [
            { 'offer._id': offerObjectId },
            { 'inquiry._id': inquiryObjectId, 'inquiry.status': 'PENDING' },
          ],
          projection: {
            offers: { $elemMatch: { _id: offerObjectId } },
          },
        },
      );

      if (updated) {
        return {
          kind: 'decided',
          inquiry: {
            id: inquiryObjectId.toString(),
            offerId: offerObjectId.toString(),
            status: decision,
            decidedAt: decidedAt.toISOString(),
          },
        };
      }

      // Pokud atomický zápis neprošel, rozlišíme přesný důvod (404 / 403 / 409):
      const doc = await model
        .findOne(
          { 'offers._id': offerObjectId },
          {
            ownerUserId: 1,
            offers: { $elemMatch: { _id: offerObjectId } },
          },
        )
        .lean();

      const offer = doc?.offers?.[0];
      if (!doc || !offer) return { kind: 'offer_not_found' };
      if (doc.ownerUserId !== ownerUserId) return { kind: 'forbidden' };

      // const isOfferActive =
      //   offer.withdrawnAt == null &&
      //   offer.validFrom.getTime() <= decidedAt.getTime() &&
      //   (offer.validTo == null ||
      //     offer.validTo.getTime() > decidedAt.getTime());
      //if (!isOfferActive) return { kind: 'offer_not_active' };
      const currentTime = new Date();
      const isOfferActive =
        offer.withdrawnAt == null &&
        offer.validFrom.getTime() <= currentTime.getTime() &&
        (offer.validTo == null ||
          offer.validTo.getTime() > currentTime.getTime());
      if (!isOfferActive) return { kind: 'offer_not_active' };

      const inquiry = (offer.inquiries ?? []).find((item) =>
        item._id.equals(inquiryObjectId),
      );
      if (!inquiry) return { kind: 'inquiry_not_found' };

      return { kind: 'already_decided' };
    },
  };
}
