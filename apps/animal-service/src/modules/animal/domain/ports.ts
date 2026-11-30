import type { AnimalPhotoSize, ListAnimalsQuery } from '@anico/shared-schemas';
import type { AnimalPhoto, AnimalRecord, ProfileValues } from './entity.js';

/**
 * Vytváří zmenšeniny nahrané fotografie (otočené podle EXIF, bez metadat). Obsah, který
 * nejde dekódovat jako obrázek, vrací `null`.
 */
export interface PhotoResizer {
  variants(content: Buffer): Promise<Record<AnimalPhotoSize, Buffer> | null>;
}

export interface AnimalRepository {
  create(
    record: ProfileValues & {
      id: string;
      ownerUserId: string;
      photos: AnimalPhoto[];
    },
  ): Promise<AnimalRecord>;
  find(id: string): Promise<AnimalRecord | null>;
  list(
    ownerUserId: string,
    query: ListAnimalsQuery,
  ): Promise<{ items: AnimalRecord[]; nextCursor: string | null }>;
  /**
   * Zapíše profil i fotografie jedním podmíněným zápisem, jen když se `revision` mezitím
   * nezměnila; jinak `null`. Doklady zvířete se nemění (UC-02/4).
   */
  update(
    id: string,
    ownerUserId: string,
    expectedRevision: number,
    next: ProfileValues & { photos: AnimalPhoto[] },
  ): Promise<AnimalRecord | null>;
  /**
   * Smaže zvíře včetně fotografií a všech verzí dokladů jedním zápisem (UC-02/6).
   * Aktivní nabídka smazání zablokuje; `null` znamená cizí nebo neexistující zvíře.
   */
  deleteOwned(
    id: string,
    ownerUserId: string,
  ): Promise<DeleteOwnedResult | null>;
}

export type DeleteOwnedResult =
  | {
      kind: 'deleted';
      documentFiles: string[];
      photoFiles: string[];
      photoVariantFiles: string[];
    }
  | { kind: 'active-offer' };

/** Místní projekce ověřených chovatelů. Chyba čtení vyhazuje výjimku. */
export interface BreederVerification {
  isVerified(breederId: string): Promise<boolean>;
}
