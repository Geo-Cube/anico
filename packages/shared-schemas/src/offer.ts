import { z } from 'zod';
import regionCatalog from '@anico/shared-schemas/catalogs/regions.json' with { type: 'json' };
import {
  AnimalIdSchema,
  AnimalPhotoIdSchema,
  AnimalSchema,
  AnimalSexSchema,
  AnimalSpeciesSchema,
  animalBreeds,
} from './animal.js';
import { AnimalDocumentTypeSchema } from './animal-document.js';
import { BreederContactSchema } from './breeder-contact.js';

const regionIds = regionCatalog.regions.map((region) => region.id) as [
  string,
  ...string[],
];

/** Kraj z číselníku `catalogs/regions.json`; ukládá se stabilní `id`, zobrazuje `name`. */
export const RegionIdSchema = z.enum(regionIds);
export type RegionId = z.infer<typeof RegionIdSchema>;

/** Kraje v pořadí číselníku pro výběr v UI (bez kopírování JSONu). */
export function regions(): readonly { id: RegionId; name: string }[] {
  return regionCatalog.regions as { id: RegionId; name: string }[];
}

export const OfferIdSchema = z.string().regex(/^[a-f0-9]{24}$/i);

export const InquiryIdSchema = z.string().regex(/^[a-f0-9]{24}$/i);

/** Stavy použité existujícím UC-07 potvrzovacím UI. */
export const InquiryStatusSchema = z.enum(['PENDING', 'EXPIRED']);
export type InquiryStatus = z.infer<typeof InquiryStatusSchema>;

/** Všechny výsledky poptávky pro backend a čtecí kontrakty US-08. */
export const InquiryRecordStatusSchema = z.enum([
  'PENDING',
  'APPROVED',
  'REJECTED',
  'EXPIRED',
]);
export type InquiryRecordStatus = z.infer<typeof InquiryRecordStatusSchema>;

export const InquiryExpiryReasonSchema = z.enum([
  'OFFER_WITHDRAWN',
  'OFFER_EXPIRED',
]);
export type InquiryExpiryReason = z.infer<typeof InquiryExpiryReasonSchema>;

export const MAX_INQUIRY_MESSAGE_LENGTH = 1000;

export const CreateInquirySchema = z.strictObject({
  message: z
    .string()
    .trim()
    .min(1, 'Message is required')
    .max(MAX_INQUIRY_MESSAGE_LENGTH),
});
export type CreateInquiryInput = z.infer<typeof CreateInquirySchema>;

export const InquirySchema = z.strictObject({
  id: InquiryIdSchema,
  offerId: OfferIdSchema,
  senderBreederId: z.string(),
  message: z.string(),
  status: InquiryRecordStatusSchema,
  submittedAt: z.iso.datetime(),
});
export type Inquiry = z.infer<typeof InquirySchema>;

/**
 * Odeslaná poptávka pro jejího odesílatele (UC-07): odpověď na odeslání i potvrzení načtené
 * později (`GET /offers/{offerId}/inquiries/{inquiryId}`). `status` je odvozený: `PENDING`
 * poptávka ukončené nabídky je `EXPIRED`. Odesílatele ani kontakty nenese.
 */
export const SentInquirySchema = z.strictObject({
  id: InquiryIdSchema,
  offerId: OfferIdSchema,
  animalName: z.string(),
  regionId: RegionIdSchema,
  message: z.string(),
  status: InquiryStatusSchema,
  submittedAt: z.iso.datetime(),
});
export type SentInquiry = z.infer<typeof SentInquirySchema>;

/** Role protistrany v kontaktu (UC-10): vlastník nabídky, nebo odesílatel poptávky. */
export const InquiryCounterpartyRoleSchema = z.enum([
  'OFFER_OWNER',
  'REQUESTER',
]);
export type InquiryCounterpartyRole = z.infer<
  typeof InquiryCounterpartyRoleSchema
>;

/**
 * Kontakt protistrany schválené poptávky (UC-10, `GET /inquiries/{inquiryId}/contact`).
 * Jen pro účastníky a jen ve stavu `APPROVED`. Kontakt je aktuální profil z breeder-service,
 * nic se nekopíruje do poptávky ani necachuje. Whitelist: žádné ID protistrany, číslo stanice,
 * telefon ani adresa. `decidedAt` zapisuje vyřízení poptávky (UC-09).
 */
export const InquiryContactSchema = z.strictObject({
  inquiry: z.strictObject({
    id: InquiryIdSchema,
    status: z.literal('APPROVED'),
    submittedAt: z.iso.datetime(),
    decidedAt: z.iso.datetime().nullable(),
  }),
  offer: z.strictObject({ id: OfferIdSchema, regionId: RegionIdSchema }),
  animal: z.strictObject({ name: z.string() }),
  counterparty: z.strictObject({
    role: InquiryCounterpartyRoleSchema,
    ...BreederContactSchema.shape,
  }),
});
export type InquiryContact = z.infer<typeof InquiryContactSchema>;

const InquiryAnimalSummarySchema = z.strictObject({
  name: z.string(),
  species: AnimalSpeciesSchema,
  breedId: z.string(),
});

const InquiryOfferSummarySchema = z.strictObject({
  id: OfferIdSchema,
  animalId: AnimalIdSchema,
  regionId: RegionIdSchema,
  validFrom: z.iso.datetime(),
  validTo: z.iso.datetime().nullable(),
  status: z.enum(['SCHEDULED', 'ACTIVE', 'WITHDRAWN', 'EXPIRED']),
});

const InquiryListFields = {
  id: InquiryIdSchema,
  offerId: OfferIdSchema,
  status: InquiryRecordStatusSchema,
  submittedAt: z.iso.datetime(),
  expiredReason: InquiryExpiryReasonSchema.nullable(),
};

/** Přijaté poptávky majitele nabídky; jméno a kontakty odesílatele se nevydávají. */
export const ReceivedInquiryListItemSchema = z.strictObject({
  ...InquiryListFields,
  animalName: z.string(),
  regionId: RegionIdSchema,
  senderVerified: z.boolean(),
});
export type ReceivedInquiryListItem = z.infer<
  typeof ReceivedInquiryListItemSchema
>;

export const ReceivedInquiryListSchema = z.strictObject({
  items: z.array(ReceivedInquiryListItemSchema),
  pendingCount: z.number().int().nonnegative(),
  nextCursor: z.string().nullable(),
});
export type ReceivedInquiryList = z.infer<typeof ReceivedInquiryListSchema>;

/** Odeslané poptávky; řazení PENDING před ostatními zajišťuje API. */
export const SentInquiryListItemSchema = z.strictObject({
  ...InquiryListFields,
  animal: InquiryAnimalSummarySchema,
  regionId: RegionIdSchema,
});
export type SentInquiryListItem = z.infer<typeof SentInquiryListItemSchema>;

export const SentInquiryListSchema = z.strictObject({
  items: z.array(SentInquiryListItemSchema),
  nextCursor: z.string().nullable(),
});
export type SentInquiryList = z.infer<typeof SentInquiryListSchema>;

/** Kurzor končí `{submittedAt base36}.{inquiryId}`; čas musí být platné datum. */
const inquiryCursor = (pattern: RegExp) =>
  z
    .string()
    .regex(pattern)
    .refine((value) => {
      const timestamp = Number.parseInt(value.split('.').at(-2) ?? '', 36);
      return (
        Number.isSafeInteger(timestamp) &&
        timestamp >= 0 &&
        timestamp <= 8_640_000_000_000_000
      );
    });

const inquiryPageLimit = z.coerce.number().int().min(1).max(100).default(20);

/** Kurzorové stránkování přijatých poptávek; `before` se vrací jako `nextCursor`. */
export const ReceivedInquiryListQuerySchema = z.strictObject({
  limit: inquiryPageLimit,
  before: inquiryCursor(/^[0-9a-z]{1,11}\.[a-f0-9]{24}$/i).optional(),
});
export type ReceivedInquiryListQuery = z.infer<
  typeof ReceivedInquiryListQuerySchema
>;

/**
 * Kurzorové stránkování odeslaných poptávek; kurzor navíc odkazuje na pořadí uložené první
 * stránkou (`{orderId}.{0|1}.…`).
 */
export const SentInquiryListQuerySchema = z.strictObject({
  limit: inquiryPageLimit,
  before: inquiryCursor(
    /^[a-f0-9]{24}\.[01]\.[0-9a-z]{1,11}\.[a-f0-9]{24}$/i,
  ).optional(),
});
export type SentInquiryListQuery = z.infer<typeof SentInquiryListQuerySchema>;

const InquiryDetailFields = {
  ...InquiryListFields,
  message: z.string(),
  decidedAt: z.iso.datetime().nullable(),
  animal: InquiryAnimalSummarySchema,
  offer: InquiryOfferSummarySchema,
};

/** Detail poptávky dostupný jejímu odesílateli; kontakty nejsou součástí US-08. */
export const SentInquiryDetailSchema = z.strictObject(InquiryDetailFields);
export type SentInquiryDetail = z.infer<typeof SentInquiryDetailSchema>;

/** Detail přijaté poptávky majiteli nabídky, bez osobních údajů odesílatele. */
export const ReceivedInquiryDetailSchema = z.strictObject({
  ...InquiryDetailFields,
  senderVerified: z.boolean(),
});
export type ReceivedInquiryDetail = z.infer<typeof ReceivedInquiryDetailSchema>;

/** Stav nabídky se odvozuje z časů a stažení; neukládá se (US-04). */
export const OfferStatusSchema = z.enum([
  'SCHEDULED',
  'ACTIVE',
  'WITHDRAWN',
  'EXPIRED',
]);
export type OfferStatus = z.infer<typeof OfferStatusSchema>;

export const MAX_OFFER_MESSAGE_LENGTH = 1000;

/** Prázdná zpráva (i jen z mezer) znamená „bez zprávy“ a ukládá se jako `null`. */
const OfferMessageSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
  z.string().trim().max(MAX_OFFER_MESSAGE_LENGTH).nullable(),
);

/** Poslední okamžik, který jde v UTC zapsat ve formátu ISO 8601 se čtyřmístným rokem. */
const LATEST_INSTANT_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

/** Okamžik s časovou zónou; po převodu do UTC nejvýše v roce 9999 (jinak ho nejde vrátit v odpovědi). */
const OfferInstantSchema = z.iso
  .datetime({ offset: true })
  .refine((value) => Date.parse(value) <= LATEST_INSTANT_MS, {
    message: 'Date must not be after year 9999 UTC',
  });

/** Vytvoření nabídky; chybějící `validFrom` = ihned, chybějící nebo `null` `validTo` = bez omezení. */
export const CreateOfferSchema = z.strictObject({
  animalId: AnimalIdSchema,
  regionId: RegionIdSchema,
  validFrom: OfferInstantSchema.optional(),
  validTo: OfferInstantSchema.nullable().optional(),
  message: OfferMessageSchema.optional(),
});
export type CreateOfferInput = z.infer<typeof CreateOfferSchema>;

/** Nabídka v odpovědi; `createdBy` se nevrací, čas ručního stažení se neeviduje. */
export const OfferSchema = z.strictObject({
  id: OfferIdSchema,
  animalId: AnimalIdSchema,
  regionId: RegionIdSchema,
  validFrom: z.iso.datetime(),
  validTo: z.iso.datetime().nullable(),
  message: z.string().nullable(),
  status: OfferStatusSchema,
  canWithdraw: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type Offer = z.infer<typeof OfferSchema>;

/** Nabídka v seznamu „moje nabídky“ se základními údaji zvířete. */
export const MyOfferSchema = OfferSchema.extend({
  animal: z.strictObject({
    id: AnimalIdSchema,
    name: z.string(),
    species: AnimalSpeciesSchema,
    breedId: z.string(),
  }),
});
export type MyOffer = z.infer<typeof MyOfferSchema>;

/** `nextCursor` je připravený pro budoucí stránkování; zatím je vždy `null`. */
export const MyOfferListSchema = z.strictObject({
  items: z.array(MyOfferSchema),
  nextCursor: z.null(),
});
export type MyOfferList = z.infer<typeof MyOfferListSchema>;

/**
 * Proč čtenář nemůže poslat poptávku; priorita `OWN_OFFER` > `INQUIRY_PENDING` (UC-06).
 * Cizí nabídku vidí čtenář jen `ACTIVE`, ukončená vrací `410 OFFER_NOT_ACTIVE` bez detailu.
 */
export const InquiryUnavailableReasonSchema = z.enum([
  'OWN_OFFER',
  'INQUIRY_PENDING',
]);
export type InquiryUnavailableReason = z.infer<
  typeof InquiryUnavailableReasonSchema
>;

/**
 * Detail nabídky pro ověřeného chovatele (US-06). Údaje zvířete jsou aktuální (žádný snapshot);
 * typy a omezení jednotlivých polí se přebírají z `AnimalSchema` (pravidla celého profilu, např.
 * plemeno podle druhu nebo právě jedna hlavní fotka, hlídá zápis zvířete). Fotky nesou jen `id`
 * a `isPrimary` v pořadí zvířete, URL souboru skládá klient z `/offers/{id}/photos/{photoId}/file`.
 * Nevrací vlastníka, poptávky ani kontakty.
 */
export const OfferDetailSchema = z
  .strictObject({
    id: OfferIdSchema,
    animalId: AnimalIdSchema,
    regionId: RegionIdSchema,
    validFrom: z.iso.datetime(),
    validTo: z.iso.datetime().nullable(),
    message: z.string().nullable(),
    status: OfferStatusSchema,
    animal: z.strictObject({
      name: AnimalSchema.shape.name,
      species: AnimalSpeciesSchema,
      breedId: AnimalSchema.shape.breedId,
      sex: AnimalSchema.shape.sex,
      birthDate: AnimalSchema.shape.birthDate,
      coatColor: AnimalSchema.shape.coatColor,
      weightKg: AnimalSchema.shape.weightKg,
      city: AnimalSchema.shape.city,
      pedigreeNumber: AnimalSchema.shape.pedigreeNumber,
      microchipNumber: AnimalSchema.shape.microchipNumber,
      description: AnimalSchema.shape.description,
      photos: z.array(
        z.strictObject({ id: AnimalPhotoIdSchema, isPrimary: z.boolean() }),
      ),
    }),
    verification: z.strictObject({
      verified: z.boolean(),
      documentTypes: z.array(AnimalDocumentTypeSchema),
    }),
    canSendInquiry: z.boolean(),
    inquiryUnavailableReason: InquiryUnavailableReasonSchema.nullable(),
  })
  .refine(
    (value) =>
      value.canSendInquiry === (value.inquiryUnavailableReason === null),
    'Inquiry can be sent exactly when there is no unavailable reason',
  )
  .refine(
    (value) =>
      value.verification.verified ===
      value.verification.documentTypes.length > 0,
    'Verified exactly when at least one approved document type exists',
  );
export type OfferDetail = z.infer<typeof OfferDetailSchema>;

export const ListOffersQuerySchema = z
  .strictObject({
    species: AnimalSpeciesSchema.optional(),
    breedId: AnimalSchema.shape.breedId.optional(),
    regionId: RegionIdSchema.optional(),
    sex: AnimalSexSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    before: OfferIdSchema.optional(),
  })
  .refine(
    (value) =>
      !value.breedId ||
      (!!value.species &&
        animalBreeds(value.species).some(
          (breed) => breed.id === value.breedId,
        )),
    {
      path: ['breedId'],
      message: 'A breed filter requires its matching species',
    },
  );
export type ListOffersQuery = z.infer<typeof ListOffersQuerySchema>;

export const OfferListItemSchema = z
  .strictObject({
    id: OfferIdSchema,
    animalId: AnimalIdSchema,
    regionId: RegionIdSchema,
    validFrom: z.iso.datetime(),
    validTo: z.iso.datetime().nullable(),
    message: z.string().nullable(),
    animal: z.strictObject({
      name: AnimalSchema.shape.name,
      species: AnimalSpeciesSchema,
      breedId: AnimalSchema.shape.breedId,
      sex: AnimalSexSchema,
      birthDate: AnimalSchema.shape.birthDate,
      city: AnimalSchema.shape.city,
      primaryPhotoId: AnimalPhotoIdSchema.nullable(),
    }),
    verification: z.strictObject({
      verified: z.boolean(),
      documentTypes: z.array(AnimalDocumentTypeSchema),
    }),
  })
  .refine(
    (value) =>
      value.verification.verified ===
      value.verification.documentTypes.length > 0,
    'Verified exactly when at least one approved document type exists',
  );
export type OfferListItem = z.infer<typeof OfferListItemSchema>;

export const OfferListSchema = z.strictObject({
  items: z.array(OfferListItemSchema),
  nextCursor: OfferIdSchema.nullable(),
});
export type OfferList = z.infer<typeof OfferListSchema>;

/** Vstup pro rozhodnutí inzerenta o doručené poptávce (US-09). */
export const DecideInquirySchema = z.discriminatedUnion('decision', [
  z.strictObject({
    decision: z.literal('APPROVED'),
    consent: z.literal(true),
  }),
  z.strictObject({
    decision: z.literal('REJECTED'),
  }),
]);
export type DecideInquiryInput = z.infer<typeof DecideInquirySchema>;

/** Výsledek rozhodnutí o poptávce vrácený endpointem (US-09). */
export const DecideInquiryResponseSchema = z.strictObject({
  id: InquiryIdSchema,
  offerId: OfferIdSchema,
  status: z.enum(['APPROVED', 'REJECTED']),
  decidedAt: z.iso.datetime(),
});
export type DecideInquiryResponse = z.infer<typeof DecideInquiryResponseSchema>;
