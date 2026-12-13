import type {
  AnimalDocumentsState,
  AnimalPhotoSize,
  AnimalProfile,
} from '@anico/shared-schemas';
import type { FileContentType } from '../../../files/file-content.js';

export type PhotoContentType = Extract<FileContentType, `image/${string}`>;

/** Zmenšená kopie fotografie (vždy JPEG); soubor je v úložišti zmenšenin. */
export interface PhotoVariant {
  fileReference: string;
  size: number;
}

/**
 * Uložená fotografie; `fileReference` nikdy neopouští službu. `variants` jsou zmenšeniny
 * pro karty a galerii; fotografie nahrané před jejich zavedením je nemají (`null`).
 */
export interface AnimalPhoto {
  id: string;
  file: {
    fileName: string;
    fileReference: string;
    contentType: PhotoContentType;
    size: number;
  };
  variants: Record<AnimalPhotoSize, PhotoVariant> | null;
  isPrimary: boolean;
}

/** Všechny údaje profilu; nevyplněné volitelné údaje jsou `null` (UC-02/1). */
export type ProfileValues = {
  [Key in keyof AnimalProfile]-?: Exclude<AnimalProfile[Key], undefined>;
};

/**
 * Zvíře bez dokladů, jen s jejich odvozeným stavem (UC-03/7) pro kartu a detail.
 * `revision` chrání společný zápis profilu a fotografií před souběhem.
 */
export interface AnimalRecord extends ProfileValues {
  id: string;
  ownerUserId: string;
  photos: AnimalPhoto[];
  revision: number;
  createdAt: Date;
  updatedAt: Date;
  documentsState: AnimalDocumentsState;
  /** `false` = archivované zvíře, jen pro čtení. */
  active: boolean;
}

export class AnimalError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 409 | 415 | 503,
    message: string,
  ) {
    super(message);
  }
}

/** Cizí i neexistující zvíře vypadá stejně (anico-domain §6/6, ADR-0005 R4). */
export const animalNotFound = () => new AnimalError(404, 'Animal not found');

/** Zvíře s jakoukoli nabídkou (i staženou či prošlou) nelze odstranit (UC-02/6). */
export const animalHasOffers = () => new AnimalError(409, 'Animal has offers');

/**
 * Archivované zvíře je jen pro čtení: úprava profilu a fotografií, nová nabídka ani doklady
 * nejsou možné, dokud ho vlastník neobnoví.
 */
export const ANIMAL_ARCHIVED = 'Animal is archived';
export const animalArchived = () => new AnimalError(409, ANIMAL_ARCHIVED);
