import { Readable } from 'node:stream';
import { vi } from 'vitest';
import { testIdentity } from '@anico/auth/testing';
import { type CreateOfferInput, type OfferStatus } from '@anico/shared-schemas';
import type { FileStorage } from '../../src/files/file-storage.js';
import { offerUseCases } from '../../src/modules/offers/application/offers.js';
import {
  canWithdraw,
  offerStatus,
  type OfferRecord,
} from '../../src/modules/offers/domain/offer.js';
import type {
  AnimalOffers,
  BreederContacts,
  OfferAnimal,
  OfferDetailAnimal,
  OfferRepository,
} from '../../src/modules/offers/domain/ports.js';
import { type AnimalPhoto } from '../../src/modules/animal/domain/entity.js';

const NOW = new Date('2026-11-19T12:00:00.000Z');
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);
const HOUR = 3_600_000;

const owner = testIdentity({ roles: ['breeder'] });
const stranger = testIdentity({ roles: ['breeder'] });
const ANIMAL_ID = '000000000000000000000001';
const animal: OfferAnimal = {
  id: ANIMAL_ID,
  name: 'Luna',
  species: 'dog',
  breedId: 'aljassky-malamut',
};

function record(overrides: Partial<OfferRecord> = {}): OfferRecord {
  return {
    id: 'f00000000000000000000001',
    animalId: ANIMAL_ID,
    ownerUserId: owner.userId,
    regionId: 'praha',
    validFrom: at(-HOUR),
    validTo: null,
    message: null,
    createdAt: at(-HOUR),
    createdBy: owner.userId,
    withdrawn: false,
    ...overrides,
  };
}

/** Poptávka uložená fake repozitářem v `offer.inquiries` (bez `offerId`, jako v Mongo). */
interface StoredFakeInquiry {
  id: string;
  senderBreederId: string;
  message: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  submittedAt: Date;
  decidedAt: Date | null;
}

/** Zvíře ve fake repozitáři; bez `active` aktivní (jako záznam bez pole v Mongo). */
type FakeAnimal = Omit<AnimalOffers, 'active'> & { active?: boolean };

/** Paměťový repozitář se stejnou sémantikou podmíněných zápisů jako Mongo. */
function memoryRepository(initial: FakeAnimal[] = []) {
  const detailAnimals = new Map<string, OfferDetailAnimal>();
  const photoRecords = new Map<string, AnimalPhoto[]>();
  const sentInquiryOrders = new Map<
    string,
    { senderBreederId: string; pendingIds: Set<string> }
  >();
  const storedInquiries: {
    offerId: string;
    senderBreederId: string;
    status: 'PENDING' | 'EXPIRED';
  }[] = [];
  const animals = new Map(
    initial.map((entry) => [
      entry.animalId,
      { active: true, ...entry, offers: [...entry.offers] },
    ]),
  );
  const blocking = (offer: OfferRecord, now: Date) =>
    canWithdraw(offerStatus(offer, now));
  const repository: OfferRepository = {
    findActive: vi.fn(),
    // kontakt (UC-10) testuje use case s vlastní odpovědí repozitáře
    findInquiry: vi.fn(async () => null),
    load: vi.fn(async (animalId: string) => {
      const found = animals.get(animalId);
      return found ? { ...found, offers: [...found.offers] } : null;
    }),
    append: vi.fn(async (offer: OfferRecord, now: Date) => {
      const found = animals.get(offer.animalId);
      if (
        !found ||
        found.ownerUserId !== offer.ownerUserId ||
        !found.active ||
        found.offers.some((existing) => blocking(existing, now))
      )
        return false;
      found.offers.push(offer);
      return true;
    }),
    listByOwner: vi.fn(async (ownerUserId: string) =>
      [...animals.values()]
        .filter((entry) => entry.ownerUserId === ownerUserId)
        .flatMap((entry) =>
          entry.offers.map((offer) => ({
            offer,
            animal: { ...animal, id: entry.animalId },
          })),
        ),
    ),
    findOwned: vi.fn(async (offerId: string, ownerUserId: string) => {
      for (const entry of animals.values())
        if (entry.ownerUserId === ownerUserId) {
          const offer = entry.offers.find((o) => o.id === offerId);
          if (offer) return offer;
        }
      return null;
    }),
    withdraw: vi.fn(async (offerId: string, ownerUserId: string, now: Date) => {
      for (const entry of animals.values())
        if (entry.ownerUserId === ownerUserId) {
          const index = entry.offers.findIndex(
            (o) => o.id === offerId && blocking(o, now),
          );
          if (index >= 0) {
            const updated = { ...entry.offers[index]!, withdrawn: true };
            entry.offers[index] = updated;
            return updated;
          }
        }
      return null;
    }),
    findForInquiry: vi.fn(async (offerId: string) => {
      for (const entry of animals.values()) {
        const offer = entry.offers.find((item) => item.id === offerId);
        if (offer)
          return {
            animalId: entry.animalId,
            animalName: animal.name,
            ownerUserId: entry.ownerUserId,
            offer,
          };
      }
      return null;
    }),
    findDetail: vi.fn(async (offerId: string, viewerUserId: string) => {
      for (const entry of animals.values()) {
        const offer = entry.offers.find((item) => item.id === offerId);
        if (offer)
          return {
            offer,
            animal: detailAnimals.get(entry.animalId) ?? detailAnimal(),
            // stejná sémantika jako Mongo: jen poptávky čtenáře, jen `status`
            viewerInquiries: storedInquiries
              .filter(
                (item) =>
                  item.offerId === offerId &&
                  item.senderBreederId === viewerUserId,
              )
              .map(({ status }) => ({ status })),
          };
      }
      return null;
    }),
    findPhoto: vi.fn(async (offerId: string, photoId: string) => {
      for (const entry of animals.values()) {
        const offer = entry.offers.find((item) => item.id === offerId);
        if (offer)
          return {
            offer,
            photo:
              photoRecords
                .get(entry.animalId)
                ?.find((photo) => photo.id === photoId) ?? null,
          };
      }
      return null;
    }),
    findSentInquiry: vi.fn(
      async (offerId: string, inquiryId: string, senderBreederId: string) => {
        for (const entry of animals.values()) {
          const offer = entry.offers.find((item) => item.id === offerId);
          if (!offer) continue;
          const inquiries =
            (offer as OfferRecord & { inquiries?: StoredFakeInquiry[] })
              .inquiries ?? [];
          const found = inquiries.find(
            (item) =>
              item.id === inquiryId && item.senderBreederId === senderBreederId,
          );
          return found
            ? {
                inquiry: { ...found, offerId, decidedAt: null },
                offer,
                animalName: animal.name,
              }
            : null;
        }
        return null;
      },
    ),
    listSentInquiries: vi.fn(async (senderBreederId, request, now) => {
      // jako Mongo: další stránky řadí podle skupiny uložené první stránkou
      const order = request.before
        ? sentInquiryOrders.get(request.before.orderId)
        : undefined;
      if (request.before && order?.senderBreederId !== senderBreederId)
        return null;
      const pending = (item: StoredFakeInquiry, offer: OfferRecord) =>
        order
          ? order.pendingIds.has(item.id)
          : item.status === 'PENDING' && offerStatus(offer, now) === 'ACTIVE';
      const all = [...animals.values()].flatMap((entry) =>
        entry.offers.flatMap((offer) => {
          const inquiries =
            (offer as OfferRecord & { inquiries?: StoredFakeInquiry[] })
              .inquiries ?? [];
          return inquiries
            .filter((item) => item.senderBreederId === senderBreederId)
            .map((item) => ({
              inquiry: { ...item, offerId: offer.id },
              offer,
              animal: { ...animal, id: entry.animalId },
              pending: pending(item, offer),
            }));
        }),
      );
      const sorted = all.sort(
        (left, right) =>
          Number(right.pending) - Number(left.pending) ||
          right.inquiry.submittedAt.getTime() -
            left.inquiry.submittedAt.getTime() ||
          right.inquiry.id.localeCompare(left.inquiry.id),
      );
      const cursor = request.before;
      const afterCursor = cursor
        ? sorted.filter(
            (item) =>
              (cursor.pending && !item.pending) ||
              (cursor.pending === item.pending &&
                (item.inquiry.submittedAt.getTime() <
                  cursor.submittedAt.getTime() ||
                  (item.inquiry.submittedAt.getTime() ===
                    cursor.submittedAt.getTime() &&
                    item.inquiry.id < cursor.inquiryId))),
          )
        : sorted;
      const hasMore = afterCursor.length > request.limit;
      let orderId = request.before?.orderId ?? null;
      if (!request.before && hasMore) {
        orderId = (sentInquiryOrders.size + 1).toString(16).padStart(24, '0');
        sentInquiryOrders.set(orderId, {
          senderBreederId,
          pendingIds: new Set(
            all.filter((item) => item.pending).map((item) => item.inquiry.id),
          ),
        });
      }
      return {
        items: afterCursor.slice(0, request.limit),
        hasMore,
        orderId,
      };
    }),
    listReceivedInquiries: vi.fn(async (ownerUserId, request, now) => {
      const all = [...animals.values()]
        .filter((entry) => entry.ownerUserId === ownerUserId)
        .flatMap((entry) =>
          entry.offers.flatMap((offer) => {
            const inquiries =
              (offer as OfferRecord & { inquiries?: StoredFakeInquiry[] })
                .inquiries ?? [];
            return inquiries.map((item) => ({
              inquiry: { ...item, offerId: offer.id },
              offer,
              animal: { ...animal, id: entry.animalId },
              senderVerified: item.senderBreederId !== 'unverified',
            }));
          }),
        );
      const sorted = all.sort(
        (left, right) =>
          right.inquiry.submittedAt.getTime() -
            left.inquiry.submittedAt.getTime() ||
          right.inquiry.id.localeCompare(left.inquiry.id),
      );
      const cursor = request.before;
      const afterCursor = cursor
        ? sorted.filter(
            (item) =>
              item.inquiry.submittedAt.getTime() <
                cursor.submittedAt.getTime() ||
              (item.inquiry.submittedAt.getTime() ===
                cursor.submittedAt.getTime() &&
                item.inquiry.id < cursor.inquiryId),
          )
        : sorted;
      return {
        items: afterCursor.slice(0, request.limit),
        hasMore: afterCursor.length > request.limit,
        pendingCount: all.filter(
          (item) =>
            item.inquiry.status === 'PENDING' &&
            offerStatus(item.offer, now) === 'ACTIVE',
        ).length,
      };
    }),
    findSentInquiryById: vi.fn(
      async (inquiryId: string, senderBreederId: string) => {
        for (const entry of animals.values())
          for (const offer of entry.offers) {
            const inquiries =
              (offer as OfferRecord & { inquiries?: StoredFakeInquiry[] })
                .inquiries ?? [];
            const found = inquiries.find(
              (item) =>
                item.id === inquiryId &&
                item.senderBreederId === senderBreederId,
            );
            if (found)
              return {
                inquiry: { ...found, offerId: offer.id },
                offer,
                animal: { ...animal, id: entry.animalId },
              };
          }
        return null;
      },
    ),
    findReceivedInquiry: vi.fn(
      async (inquiryId: string, ownerUserId: string) => {
        for (const entry of animals.values())
          if (entry.ownerUserId === ownerUserId)
            for (const offer of entry.offers) {
              const inquiries =
                (offer as OfferRecord & { inquiries?: StoredFakeInquiry[] })
                  .inquiries ?? [];
              const found = inquiries.find((item) => item.id === inquiryId);
              if (found)
                return {
                  inquiry: { ...found, offerId: offer.id },
                  offer,
                  animal: { ...animal, id: entry.animalId },
                  senderVerified: found.senderBreederId !== 'unverified',
                };
            }
        return null;
      },
    ),
    historyFull: vi.fn(async () => false),
    appendInquiry: vi.fn(async (target, inquiry, senderBreederId, now) => {
      const entry = animals.get(target.animalId);
      if (
        !entry ||
        entry.ownerUserId !== target.ownerUserId ||
        entry.ownerUserId === senderBreederId
      )
        return false;
      const offer = entry.offers.find((item) => item.id === target.offer.id);
      if (!offer || offer.withdrawn || offerStatus(offer, now) !== 'ACTIVE')
        return false;
      const stored = (offer as OfferRecord & { inquiries?: unknown[] })
        .inquiries;
      const inquiries = stored ?? [];
      if (
        inquiries.some(
          (item) =>
            typeof item === 'object' &&
            item !== null &&
            'senderBreederId' in item &&
            item.senderBreederId === senderBreederId &&
            'status' in item &&
            item.status === 'PENDING',
        )
      )
        return false;
      (offer as OfferRecord & { inquiries: unknown[] }).inquiries = [
        ...inquiries,
        {
          id: inquiry.id,
          senderBreederId,
          message: inquiry.message,
          status: inquiry.status,
          submittedAt: inquiry.submittedAt,
          decidedAt: inquiry.decidedAt,
        },
      ];
      return true;
    }),
    decideInquiry: vi.fn(),
  };
  return { repository, animals, detailAnimals, photoRecords, storedInquiries };
}

/** Zvíře v detailu nabídky s prázdnými volitelnými údaji; `overrides` přepisují jednotlivá pole. */
function detailAnimal(
  overrides: Partial<OfferDetailAnimal> = {},
): OfferDetailAnimal {
  return {
    name: 'Luna',
    species: 'dog',
    breedId: 'aljassky-malamut',
    sex: 'female',
    birthDate: null,
    coatColor: null,
    weightKg: null,
    city: null,
    pedigreeNumber: null,
    microchipNumber: null,
    description: null,
    photos: [],
    documents: [],
    ...overrides,
  };
}

/** Fotografie zvířete s originálem a oběma zmenšeninami (soubory jsou jen reference ve fake úložišti). */
function storedPhoto(
  id: string,
  overrides: Partial<AnimalPhoto> = {},
): AnimalPhoto {
  return {
    id,
    file: {
      fileName: 'puvodni-nazev.png',
      fileReference: `original-${id}`,
      contentType: 'image/png',
      size: 100,
    },
    variants: {
      thumbnail: { fileReference: `thumbnail-${id}`, size: 10 },
      preview: { fileReference: `preview-${id}`, size: 20 },
    },
    isPrimary: true,
    ...overrides,
  };
}

/** Fake úložiště: `open` vrací proud s obsahem rovným referenci, takže je vidět, odkud se četlo. */
function fakeStorage() {
  const storage: FileStorage = {
    save: vi.fn(async () => {
      throw new Error('save is not expected');
    }),
    open: vi.fn(async (fileReference: string) => ({
      stream: Readable.from([Buffer.from(fileReference)]),
      size: fileReference.length,
    })),
    delete: vi.fn(async () => undefined),
  };
  return storage;
}

async function readAll(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks).toString();
}

function useCases(
  repository: OfferRepository,
  options: {
    isVerified?: (userId: string) => Promise<boolean>;
    findContact?: BreederContacts['find'];
    now?: () => Date;
  } = {},
) {
  let id = 0;
  const verification = {
    isVerified: vi.fn(options.isVerified ?? (async () => true)),
  };
  const photos = fakeStorage();
  const photoVariants = fakeStorage();
  /** Fake zmenšování: obsah zmenšeniny prozradí velikost i zdroj (`<size>-of-<originál>`). */
  const resizer = {
    variants: vi.fn(async (content: Buffer) => ({
      thumbnail: Buffer.from(`thumbnail-of-${content.toString()}`),
      preview: Buffer.from(`preview-of-${content.toString()}`),
    })),
  };
  const contacts = {
    find: vi.fn(options.findContact ?? (async () => null)),
  };
  return {
    verification,
    photos,
    photoVariants,
    resizer,
    contacts,
    offers: offerUseCases({
      repository,
      verification,
      photos,
      photoVariants,
      resizer,
      contacts,
      newId: () => `f${String(++id).padStart(23, '0')}`,
      now: options.now ?? (() => NOW),
    }),
  };
}

const input = (
  overrides: Partial<CreateOfferInput> = {},
): CreateOfferInput => ({
  animalId: ANIMAL_ID,
  regionId: 'praha',
  ...overrides,
});
const body = (value: CreateOfferInput) => async () => value;
const myAnimal = (offers: OfferRecord[] = []): AnimalOffers => ({
  animalId: ANIMAL_ID,
  ownerUserId: owner.userId,
  offers,
  active: true,
});

/** Pole nabídky, která v `NOW` dávají daný stav (ověřeno v testu `STATUS_FIELDS`). */
const STATUS_FIELDS: Record<OfferStatus, Partial<OfferRecord>> = {
  SCHEDULED: { validFrom: at(HOUR) },
  ACTIVE: {},
  WITHDRAWN: { withdrawn: true },
  EXPIRED: { validFrom: at(-2 * HOUR), validTo: at(-1) },
};
const STATUSES = Object.keys(STATUS_FIELDS) as OfferStatus[];
const OFFER_ID = 'd'.repeat(24);
const third = testIdentity({ roles: ['breeder'] });

export {
  NOW,
  at,
  HOUR,
  owner,
  stranger,
  ANIMAL_ID,
  animal,
  record,
  memoryRepository,
  detailAnimal,
  storedPhoto,
  readAll,
  fakeStorage,
  useCases,
  input,
  body,
  myAnimal,
  STATUS_FIELDS,
  STATUSES,
  OFFER_ID,
  third,
};
