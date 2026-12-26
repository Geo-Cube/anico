import type {
  Breeder,
  NewBreeder,
  ProfileUpdate,
  Resubmission,
  Submission,
} from './breeder.js';
import type {
  CertificateContentType,
  DecisionRecord,
  VerificationStatus,
} from './internal-types.js';

export interface BreederRepository {
  /** `null` i pro chovatele, jehož účet byl smazán. */
  findByBreederId(breederId: string): Promise<Breeder | null>;
  /** U smazaného účtu profil znovu nezaloží a vyhodí `BreederNotFoundError`. */
  provision(input: NewBreeder): Promise<Breeder>;
  /** Úprava pouze před prvním podáním; podmíněný atomický zápis. */
  updateProfile(
    breederId: string,
    update: ProfileUpdate,
  ): Promise<Breeder | null>;
  findByVerificationRequestId(requestId: string): Promise<Breeder | null>;
  /** První podání; `null`, pokud chovatel neexistuje nebo už žádost má. */
  submitVerification(
    breederId: string,
    submission: Submission,
  ): Promise<Breeder | null>;
  /**
   * Oprava vrácené žádosti; `null`, pokud daná žádost už není RETURNED nebo
   * už nemá certifikát `currentCertificateReference`.
   */
  resubmitVerification(
    breederId: string,
    requestId: string,
    resubmission: Resubmission,
  ): Promise<Breeder | null>;
  /**
   * Rozhodnutí o žádosti; `null`, pokud žádost neexistuje, není PENDING nebo
   * má jinou revizi než `decision.revision`.
   */
  decideVerification(
    requestId: string,
    decision: DecisionRecord,
  ): Promise<Breeder | null>;
  /** Řazeno podle `lastSubmittedAt` vzestupně, nejvýše 500 položek. */
  listByVerificationStatus(status: VerificationStatus): Promise<Breeder[]>;
  countByVerificationStatus(): Promise<Record<VerificationStatus, number>>;
}

/** Smazání údajů zaniklého účtu; obě operace jsou idempotentní. */
export interface BreederDataEraser {
  /**
   * Jedním zápisem nahradí profil, žádost i historii náhrobkem bez osobních údajů a vrátí
   * soubory, které ještě zbývá smazat (i ty z předchozího přerušeného pokusu).
   */
  erase(breederId: string, now: Date): Promise<string[]>;
  /** Potvrdí, že soubory z `erase` už neexistují. */
  filesErased(breederId: string): Promise<void>;
}

export interface FileStorage {
  save(file: {
    content: Buffer;
    fileName: string;
    contentType: CertificateContentType;
  }): Promise<string>;
  open(fileReference: string): Promise<{
    stream: NodeJS.ReadableStream;
    size: number;
    contentType: CertificateContentType;
  } | null>;
  /** Idempotentní: chybějící soubor není chyba a dočistí i zbytky přerušeného smazání. */
  delete(fileReference: string): Promise<void>;
  getMetadata(
    fileReference: string,
  ): Promise<{ contentType: CertificateContentType } | null>;
}

export interface DecisionNotifier {
  notifyDecision(breeder: Breeder): Promise<void>;
}

/** Minimální logovací port pro use-cases (nezávislý na pino). */
export interface WarnLogger {
  warn(context: object, message: string): void;
}
