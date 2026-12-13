import { Schema, Types, type Connection, type Model } from 'mongoose';
import {
  AnimalDocumentTypeSchema,
  AnimalSexSchema,
  AnimalSpeciesSchema,
  AssessmentStatusSchema,
  MAX_INQUIRY_MESSAGE_LENGTH,
  MAX_OFFER_MESSAGE_LENGTH,
  InquiryRecordStatusSchema,
  RegionIdSchema,
  type Animal,
  type AnimalDocumentType,
  type AnimalPhotoSize,
  type AssessmentStatus,
  type InquiryRecordStatus,
  type RegionId,
} from '@anico/shared-schemas';
import type {
  AnimalPhoto,
  PhotoContentType,
} from '../modules/animal/domain/entity.js';

/** Verze dokladu vnořená ve zvířeti (UC-03, ADR-0005). */
export interface StoredDocumentVersion {
  _id: Types.ObjectId;
  documentType: AnimalDocumentType;
  versionNumber: number;
  previousDocumentId: Types.ObjectId | null;
  isCurrent: boolean;
  file: {
    fileName: string;
    fileReference: string;
    contentType: 'application/pdf' | 'image/jpeg' | 'image/png';
    size: number;
  };
  assessmentStatus: AssessmentStatus;
  submittedAt: Date;
  submittedBy: string;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  rejectionReason: string | null;
}

/**
 * Fotografie vnořená ve zvířeti (UC-02/3); originál je v GridFS bucketu `animalPhotos`,
 * zmenšeniny v `animalPhotoVariants`. Fotografie z doby před zmenšeninami mají `variants: null`.
 */
export interface StoredPhoto {
  _id: Types.ObjectId;
  file: {
    fileName: string;
    fileReference: string;
    contentType: PhotoContentType;
    size: number;
  };
  variants?: Record<AnimalPhotoSize, StoredPhotoVariant> | null;
  isPrimary: boolean;
}
export function toAnimalPhoto(photo: StoredPhoto): AnimalPhoto {
  return {
    id: photo._id.toString(),
    file: {
      fileName: photo.file.fileName,
      fileReference: photo.file.fileReference,
      contentType: photo.file.contentType,
      size: photo.file.size,
    },
    variants: photo.variants
      ? {
          thumbnail: { ...photo.variants.thumbnail },
          preview: { ...photo.variants.preview },
        }
      : null,
    isPrimary: photo.isPrimary,
  };
}
export interface StoredPhotoVariant {
  fileReference: string;
  size: number;
}

/**
 * Nabídka vnořená ve zvířeti (US-04); stav se z uložených údajů odvozuje, neukládá se.
 * `withdrawnAt` zůstává po dobu přechodu pro předchozí image.
 */
export interface StoredOffer {
  _id: Types.ObjectId;
  regionId: RegionId;
  validFrom: Date;
  validTo: Date | null;
  message: string | null;
  createdAt: Date;
  createdBy: string;
  withdrawn: boolean;
  withdrawnAt?: Date | null;
  inquiries?: StoredInquiry[];
}

export interface StoredInquiry {
  _id: Types.ObjectId;
  senderBreederId: string;
  message: string;
  status: InquiryRecordStatus;
  submittedAt: Date;
  /** Čas vyřízení (US-08); poptávky z doby před UC-10 pole nemají. */
  decidedAt?: Date | null;
}

export interface StoredAnimal {
  ownerUserId: string;
  name: string;
  species: Animal['species'];
  breedId: string;
  sex: Animal['sex'];
  birthDate: string | null;
  coatColor: string | null;
  weightKg: number | null;
  city: string | null;
  pedigreeNumber: string | null;
  microchipNumber: string | null;
  description: string | null;
  photos: StoredPhoto[];
  /** Optimistická kontrola společného zápisu profilu a fotografií (UC-02/4). */
  profileRevision: number;
  documents: StoredDocumentVersion[];
  /** Optimistická kontrola zápisů do `documents`; mění ji každé podání i rozhodnutí. */
  documentsRevision: number;
  /**
   * Nabídky zvířete (US-04); CRUD zvířat a doklady je nečtou, smazání zvířete jen ve filtru
   * ověřuje, že žádná není (UC-02/6).
   */
  offers: StoredOffer[];
  /**
   * `false` = archivované zvíře (jen pro čtení). Zápisy profilu, nabídek a dokladů mají ve
   * filtru `active: { $ne: false }`, takže se s archivací nepřekrývají.
   */
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Filtr zápisů nad zvířetem: jen nearchivované. Záznamy před zavedením archivace pole
 * nemají, chybějící `active` proto znamená aktivní zvíře.
 */
export const WRITABLE_ANIMAL = { active: { $ne: false } } as const;

/**
 * Projekce pro CRUD zvířat: z dokladů jen `isCurrent` a `assessmentStatus` pro odvozený
 * stav dokladů (UC-03/7); soubory, důvody ani posouzení se nečtou.
 */
export const PROFILE_WITH_DOCUMENT_STATUSES = {
  'documents._id': 0,
  'documents.documentType': 0,
  'documents.versionNumber': 0,
  'documents.previousDocumentId': 0,
  'documents.file': 0,
  'documents.submittedAt': 0,
  'documents.submittedBy': 0,
  'documents.reviewedBy': 0,
  'documents.reviewedAt': 0,
  'documents.rejectionReason': 0,
  documentsRevision: 0,
  offers: 0,
};

const variantSchema = {
  _id: false,
  fileReference: { type: String, required: true },
  size: { type: Number, required: true, min: 1 },
};

const photoSchema = new Schema<StoredPhoto>(
  {
    file: {
      _id: false,
      fileName: { type: String, required: true, maxlength: 150 },
      fileReference: { type: String, required: true },
      contentType: {
        type: String,
        required: true,
        enum: ['image/jpeg', 'image/png'],
      },
      size: { type: Number, required: true, min: 1 },
    },
    variants: {
      type: new Schema(
        { thumbnail: variantSchema, preview: variantSchema },
        { _id: false, strict: 'throw' },
      ),
      default: null,
    },
    isPrimary: { type: Boolean, required: true },
  },
  { strict: 'throw' },
);

const optionalText = (maxlength: number) => ({
  type: String,
  default: null,
  trim: true,
  maxlength,
});

const documentVersionSchema = new Schema<StoredDocumentVersion>(
  {
    documentType: {
      type: String,
      required: true,
      enum: AnimalDocumentTypeSchema.options,
    },
    versionNumber: { type: Number, required: true, min: 1 },
    previousDocumentId: { type: Schema.Types.ObjectId, default: null },
    isCurrent: { type: Boolean, required: true },
    file: {
      _id: false,
      fileName: { type: String, required: true, maxlength: 150 },
      fileReference: { type: String, required: true },
      contentType: {
        type: String,
        required: true,
        enum: ['application/pdf', 'image/jpeg', 'image/png'],
      },
      size: { type: Number, required: true, min: 1 },
    },
    assessmentStatus: {
      type: String,
      required: true,
      enum: AssessmentStatusSchema.options,
    },
    submittedAt: { type: Date, required: true },
    submittedBy: { type: String, required: true, maxlength: 36 },
    reviewedBy: { type: String, default: null },
    reviewedAt: { type: Date, default: null },
    rejectionReason: { type: String, default: null, maxlength: 500 },
  },
  { strict: 'throw' },
);

const offerSchema = new Schema<StoredOffer>(
  {
    regionId: { type: String, required: true, enum: RegionIdSchema.options },
    validFrom: { type: Date, required: true },
    validTo: { type: Date, default: null },
    message: {
      type: String,
      default: null,
      maxlength: MAX_OFFER_MESSAGE_LENGTH,
    },
    createdAt: { type: Date, required: true },
    createdBy: { type: String, required: true, maxlength: 36 },
    withdrawn: { type: Boolean, required: true, default: false },
    withdrawnAt: { type: Date },
    inquiries: {
      type: [
        new Schema<StoredInquiry>(
          {
            senderBreederId: { type: String, required: true, maxlength: 36 },
            message: {
              type: String,
              required: true,
              trim: true,
              minlength: 1,
              maxlength: MAX_INQUIRY_MESSAGE_LENGTH,
            },
            status: {
              type: String,
              required: true,
              enum: InquiryRecordStatusSchema.options,
            },
            submittedAt: { type: Date, required: true },
            decidedAt: { type: Date, default: null },
          },
          { strict: 'throw' },
        ),
      ],
      default: [],
    },
  },
  { strict: 'throw' },
);

export function animalModel(connection: Connection): Model<StoredAnimal> {
  const existing = connection.models.Animal as Model<StoredAnimal> | undefined;
  if (existing) return existing;
  const schema = new Schema<StoredAnimal>(
    {
      ownerUserId: { type: String, required: true, maxlength: 36 },
      name: {
        type: String,
        required: true,
        trim: true,
        minlength: 1,
        maxlength: 120,
      },
      species: {
        type: String,
        required: true,
        enum: AnimalSpeciesSchema.options,
      },
      breedId: { type: String, required: true, maxlength: 160 },
      sex: { type: String, required: true, enum: AnimalSexSchema.options },
      birthDate: { type: String, default: null },
      coatColor: optionalText(60),
      weightKg: {
        type: Number,
        default: null,
        validate: (value: number | null) => value === null || value > 0,
        max: 2000,
      },
      city: optionalText(120),
      pedigreeNumber: optionalText(60),
      // celý zápis bez ořezávání (anico-domain §4)
      microchipNumber: { type: String, default: null, maxlength: 64 },
      description: optionalText(2000),
      photos: { type: [photoSchema], default: [] },
      profileRevision: { type: Number, default: 0 },
      documents: { type: [documentVersionSchema], default: [] },
      documentsRevision: { type: Number, default: 0 },
      offers: { type: [offerSchema], default: [] },
      active: { type: Boolean, required: true, default: true },
    },
    {
      timestamps: true,
      versionKey: false,
      autoIndex: false,
      autoCreate: false,
      strict: 'throw',
    },
  );
  return connection.model<StoredAnimal>('Animal', schema, 'animals');
}
