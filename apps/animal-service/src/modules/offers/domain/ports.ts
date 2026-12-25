import type {
  AnimalSex,
  AnimalSpecies,
  BreederContact,
  RegionId,
} from '@anico/shared-schemas';
import type { DocumentVersion } from '../../documents/domain/animal-documents.js';
import type { AnimalPhoto, ProfileValues } from '../../animal/domain/entity.js';
import type {
  InquiryRecord,
  OfferInquiryTarget,
  OfferRecord,
} from './offer.js';
import type { DecideInquiryResponse } from '@anico/shared-schemas';
/** Základní údaje zvířete u nabídky v seznamu. */
export interface OfferAnimal {
  id: string;
  name: string;
  species: AnimalSpecies;
  breedId: string;
}

/** Nabídky jednoho zvířete a jeho vlastník. */
export interface AnimalOffers {
  animalId: string;
  ownerUserId: string;
  offers: OfferRecord[];
  /** `false` = archivované zvíře: nabídku k němu nelze vytvořit. */
  active: boolean;
}

/**
 * Zvíře v detailu nabídky (UC-06): profil, fotografie jen s ID a pořadím a minimum z dokladů
 * pro odvození „ověřeno“. Soubory, důvody ani posouzení dokladů repozitář nečte.
 */
export interface OfferDetailAnimal extends ProfileValues {
  photos: { id: string; isPrimary: boolean }[];
  documents: Pick<
    DocumentVersion,
    'documentType' | 'isCurrent' | 'assessmentStatus'
  >[];
}

/** Data detailu nabídky; viditelnost a pohled skládá use case. */
export interface OfferDetailSource {
  offer: OfferRecord;
  animal: OfferDetailAnimal;
  /** Jen poptávky čtenáře (filtr podle odesílatele v repozitáři), jen `status`. */
  viewerInquiries: Pick<InquiryRecord, 'status'>[];
}

/** Vstupní filtry pro vyhledávání aktivních nabídek (US-05). */
export interface ActiveOfferFilter {
  species?: AnimalSpecies | undefined;
  breedId?: string | undefined;
  regionId?: RegionId | undefined;
  sex?: AnimalSex | undefined;
  limit: number;
  before?: string | undefined;
}

/** Data jedné aktivní nabídky se zvířetem a doklady pro odvození ověření (US-05). */
export interface ActiveOfferSource {
  offer: OfferRecord;
  animal: {
    name: string;
    species: AnimalSpecies;
    breedId: string;
    sex: AnimalSex;
    birthDate: string | null;
    city: string | null;
    primaryPhotoId: string | null;
    documents: Pick<
      DocumentVersion,
      'documentType' | 'isCurrent' | 'assessmentStatus'
    >[];
  };
}

/** Odeslaná poptávka s nabídkou a jménem zvířete pro potvrzení odesílateli (UC-07). */
export interface SentInquirySource {
  inquiry: InquiryRecord;
  offer: OfferRecord;
  animalName: string;
}

export type DecideInquiryOutcome =
  | { kind: 'decided'; inquiry: DecideInquiryResponse }
  | { kind: 'offer_not_found' }
  | { kind: 'forbidden' }
  | { kind: 'offer_not_active' }
  | { kind: 'inquiry_not_found' }
  | { kind: 'already_decided' };
/** Poptávka s nabídkou (včetně vlastníka zvířete) a jménem zvířete pro kontakt (UC-10). */
export interface InquiryContactSource {
  inquiry: InquiryRecord;
  offer: OfferRecord;
  animalName: string;
}

/** Aktuální kontakt chovatele z breeder-service (UC-10); adaptér nic neukládá ani necachuje. */
export interface BreederContacts {
  /** `null`, když chovatel neexistuje nebo nemá ověřený účet; nedostupnost je výjimka. */
  find(breederId: string): Promise<BreederContact | null>;
}

/** Poptávka s aktuálními údaji nabídky a zvířete pro seznamy a detail US-08. */
export interface InquirySource {
  inquiry: InquiryRecord;
  offer: OfferRecord;
  animal: OfferAnimal;
}

/** Poptávka přijatá vlastníkem nabídky; `senderVerified` je stav aktuální projekce. */
export interface ReceivedInquirySource extends InquirySource {
  senderVerified: boolean;
}

/** Seznamová projekce poptávky: neobsahuje zprávu ani nepotřebná data nabídky. */
export interface InquiryListSource {
  inquiry: Pick<InquiryRecord, 'id' | 'offerId' | 'status' | 'submittedAt'>;
  offer: Pick<
    OfferRecord,
    | 'id'
    | 'animalId'
    | 'ownerUserId'
    | 'regionId'
    | 'validFrom'
    | 'validTo'
    | 'withdrawn'
  >;
  animal: OfferAnimal;
}

export interface ReceivedInquiryListSource extends InquiryListSource {
  senderVerified: boolean;
}

/** `pending`: skupina položky v pořadí seznamu (čekající se řadí první). */
export interface SentInquiryListSource extends InquiryListSource {
  pending: boolean;
}

/** Pozice za poslední položkou stránky řazené `submittedAt` a ID sestupně. */
export interface InquiryListCursor {
  inquiryId: string;
  submittedAt: Date;
}

export interface InquiryListRequest {
  limit: number;
  before?: InquiryListCursor | undefined;
}

/**
 * Pozice v seznamu odeslaných: `orderId` odkazuje na rozdělení na čekající a ostatní
 * uložené první stránkou, `pending` je skupina poslední vrácené položky.
 */
export interface SentInquiryListCursor extends InquiryListCursor {
  orderId: string;
  pending: boolean;
}

export interface SentInquiryListRequest {
  limit: number;
  before?: SentInquiryListCursor | undefined;
}

export interface InquiryPage<T> {
  items: T[];
  hasMore: boolean;
}

/** `orderId`: uložené pořadí pro další stránky; `null`, když další stránka není. */
export interface SentInquiryPage extends InquiryPage<SentInquiryListSource> {
  orderId: string | null;
}

export interface OfferRepository {
  decideInquiry(params: {
    offerId: string;
    inquiryId: string;
    ownerUserId: string;
    decision: 'APPROVED' | 'REJECTED';
    decidedAt: Date;
  }): Promise<DecideInquiryOutcome>;
  /** Nabídky zvířete a jeho vlastník; `null`, když zvíře neexistuje. */
  load(animalId: string): Promise<AnimalOffers | null>;
  /**
   * Jeden atomický podmíněný zápis: přidá nabídku jen zvířeti `offer.ownerUserId`, které
   * k `now` nemá blokující (SCHEDULED/ACTIVE) nabídku, není archivované a má místo
   * v historii (`historyFull`); jinak `false`.
   */
  append(offer: OfferRecord, now: Date): Promise<boolean>;
  /** Dokument zvířete dosáhl limitu velikosti; nabídky ani poptávky už nepřibývají. */
  historyFull(animalId: string): Promise<boolean>;
  /** Všechny nabídky vlastníka se základními údaji zvířete – jeden dotaz do DB. */
  listByOwner(
    ownerUserId: string,
  ): Promise<{ offer: OfferRecord; animal: OfferAnimal }[]>;
  findOwned(offerId: string, ownerUserId: string): Promise<OfferRecord | null>;
  /**
   * Jeden atomický podmíněný zápis: stáhne nabídku vlastníka (příznak `withdrawn`), jen když
   * je k `now` blokující; jinak `null`.
   */
  withdraw(
    offerId: string,
    ownerUserId: string,
    now: Date,
  ): Promise<OfferRecord | null>;
  /** Nabídka, základní údaje zvířete a vlastník potřební pro UC-07. */
  findForInquiry(offerId: string): Promise<OfferInquiryTarget | null>;
  /**
   * Nabídka, zvíře a poptávky čtenáře k detailu (UC-06) – jeden dotaz do DB; `null`, když
   * nabídka neexistuje. Stav ani viditelnost nerozhoduje.
   */
  findDetail(
    offerId: string,
    viewerUserId: string,
  ): Promise<OfferDetailSource | null>;
  /**
   * Nabídka a jedna její fotografie k souboru (UC-06) – jeden dotaz do DB; `null`, když
   * nabídka neexistuje, `photo: null`, když zvíře takovou fotografii nemá.
   */
  findPhoto(
    offerId: string,
    photoId: string,
  ): Promise<{ offer: OfferRecord; photo: AnimalPhoto | null } | null>;
  /**
   * Poptávka `inquiryId` k nabídce `offerId`, jen když ji odeslal `senderBreederId`; jinak
   * `null`. Jeden dotaz do DB; poptávky ostatních odesílatelů repozitář nevrací.
   */
  findSentInquiry(
    offerId: string,
    inquiryId: string,
    senderBreederId: string,
  ): Promise<SentInquirySource | null>;
  /**
   * Jedna stránka odeslaných poptávek; výběr, řazení a omezení probíhá v MongoDB. První
   * stránka rozdělí poptávky podle stavu k `now` a má-li seznam další stránku, uloží
   * rozdělení na omezenou dobu (`orderId`). Další stránky řadí podle uloženého rozdělení,
   * takže změna stavu během procházení poptávku nezopakuje ani nevynechá. `null`: uložené
   * pořadí neexistuje, vypršelo, nebo patří jinému odesílateli.
   */
  listSentInquiries(
    senderBreederId: string,
    request: SentInquiryListRequest,
    now: Date,
  ): Promise<SentInquiryPage | null>;
  /**
   * Jedna stránka přijatých poptávek; `pendingCount` počítá všechny čekající záznamy,
   * zatímco projekce ověření se načítá pouze pro položky stránky.
   */
  listReceivedInquiries(
    ownerUserId: string,
    request: InquiryListRequest,
    now: Date,
  ): Promise<InquiryPage<ReceivedInquiryListSource> & { pendingCount: number }>;
  /** Detail poptávky jen jejímu odesílateli; `null` zahrnuje cizí záznam. */
  findSentInquiryById(
    inquiryId: string,
    senderBreederId: string,
  ): Promise<InquirySource | null>;
  /** Detail poptávky jen vlastníkovi nabídky; `null` zahrnuje cizí záznam. */
  findReceivedInquiry(
    inquiryId: string,
    ownerUserId: string,
  ): Promise<ReceivedInquirySource | null>;
  /**
   * Poptávka `inquiryId` s nabídkou a jménem zvířete (UC-10) – jeden dotaz do DB; `null`,
   * když neexistuje. Nefiltruje čtenáře, stav nabídky ani archivaci zvířete: účast rozhoduje
   * `inquiryCounterparty` v use case a kontakt platí i po ukončení nabídky.
   */
  findInquiry(inquiryId: string): Promise<InquiryContactSource | null>;
  /**
   * Jeden podmíněný zápis: aktivní cizí nabídka, bez PENDING poptávky stejného odesílatele.
   * `false` znamená duplicitní/inaktivní stav, změnu vlastníka/nabídky nebo plnou historii.
   */
  appendInquiry(
    target: OfferInquiryTarget,
    inquiry: InquiryRecord,
    senderBreederId: string,
    now: Date,
  ): Promise<boolean>;
  /**
   * Vyhledá aktivní nabídky (k `now`) podle volitelných filtrů (druh, plemeno, kraj, pohlaví)
   * s kurzorovým stránkováním (US-05).
   */
  findActive(
    filter: ActiveOfferFilter,
    now: Date,
  ): Promise<ActiveOfferSource[]>;
}
