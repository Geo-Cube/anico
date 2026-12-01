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
   * Smaže zvíře včetně fotografií a všech verzí dokladů jedním zápisem (UC-02/6), jen když
   * nemá žádnou nabídku (ani staženou či prošlou); podmínka je součástí téhož zápisu, takže
   * souběžně vytvořená nabídka smazání zablokuje. Vrátí reference souborů smazaného zvířete.
   */
  deleteOwned(id: string, ownerUserId: string): Promise<AnimalDeletion>;
  /**
   * Archivace jedním atomickým zápisem: `active: false` a stažení blokující (SCHEDULED/ACTIVE
   * k `now`) nabídky; její čekající poptávky tím odvozeně vyprší. Už archivované zvíře se
   * nemění. Vrátí aktuální zvíře, `null` u cizího či neexistujícího.
   */
  archive(
    id: string,
    ownerUserId: string,
    now: Date,
  ): Promise<AnimalRecord | null>;
  /** Obnoví archivované zvíře (`active: true`); nabídky se neobnovují. `null` jako `archive`. */
  restore(id: string, ownerUserId: string): Promise<AnimalRecord | null>;
}

export type AnimalDeletion =
  | {
      status: 'DELETED';
      documentFiles: string[];
      photoFiles: string[];
      photoVariantFiles: string[];
    }
  /** Zvíře vlastníka existuje, ale má nabídku; nic se nesmazalo. */
  | { status: 'HAS_OFFERS' }
  /** Cizí nebo neexistující zvíře. */
  | { status: 'NOT_FOUND' };

/** Místní projekce ověřených chovatelů. Chyba čtení vyhazuje výjimku. */
export interface BreederVerification {
  isVerified(breederId: string): Promise<boolean>;
}
