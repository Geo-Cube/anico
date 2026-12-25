/** Soubory jednoho zvířete a revize, ke kterým seznam patří. */
export interface OwnedAnimalFiles {
  id: string;
  profileRevision: number | null;
  documentsRevision: number | null;
  documentFiles: string[];
  photoFiles: string[];
  photoVariantFiles: string[];
}

/** Data uživatele mimo projekci ověření; všechny operace jsou idempotentní. */
export interface UserAnimalData {
  /** Libovolné zbývající zvíře vlastníka, nebo `null`. */
  nextOwnedAnimal(userId: string): Promise<OwnedAnimalFiles | null>;
  /**
   * Smaže zvíře včetně dokladů, nabídek a přijatých poptávek, jen pokud se seznam souborů od
   * načtení nezměnil. Jinak nic neudělá a zvíře vrátí další `nextOwnedAnimal`.
   */
  removeAnimal(animal: OwnedAnimalFiles): Promise<void>;
  /** Odebere poptávky uživatele z cizích nabídek a uložená pořadí jejich seznamu. */
  removeSentInquiries(userId: string): Promise<void>;
  /** Zaznamená dokončení do náhrobku (doklad o provedení). */
  complete(userId: string, now: Date): Promise<void>;
}

export interface DeletedUserRegistry {
  /** Náhrobek + smazání projekce ověření; vrací čas prvního zpracování. */
  forget(userId: string, now: Date): Promise<Date>;
}
