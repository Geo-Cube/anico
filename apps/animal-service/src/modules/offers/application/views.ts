import type {
  AnimalDocumentType,
  InquiryExpiryReason,
  InquiryRecordStatus,
  InquiryStatus,
  InquiryUnavailableReason,
  OfferStatus,
} from '@anico/shared-schemas';
import {
  canWithdraw,
  offerStatus,
  type InquiryRecord,
  type OfferRecord,
} from '../domain/offer.js';
import type {
  ActiveOfferSource,
  InquirySource,
  OfferAnimal,
  OfferDetailAnimal,
  ReceivedInquirySource,
} from '../domain/ports.js';

/** Nabídka s odvozeným stavem k jednomu okamžiku `now` operace. */
export interface OfferView {
  offer: OfferRecord;
  status: OfferStatus;
  canWithdraw: boolean;
}

export interface MyOfferView extends OfferView {
  animal: OfferAnimal;
}

/** Odeslaná poptávka pro odesílatele (UC-07); `status` je odvozený k okamžiku operace. */
export interface SentInquiryView {
  inquiry: InquiryRecord;
  status: InquiryStatus;
  animalName: string;
  regionId: OfferRecord['regionId'];
}

/** Poptávka ve čtení US-08 s aktuálním stavem nabídky a odvozenou expirací. */
export interface InquiryView {
  source: InquirySource;
  status: InquiryRecordStatus;
  offerStatus: OfferStatus;
  expiredReason: InquiryExpiryReason | null;
}

export interface ReceivedInquiryView extends InquiryView {
  source: ReceivedInquirySource;
}

export interface ReceivedInquiryListView {
  items: ReceivedInquiryView[];
  pendingCount: number;
}

/** Detail cizí nebo vlastní nabídky (UC-06); bez dokladů, poptávek a údajů o vlastníkovi mimo `offer`. */
export interface OfferDetailView {
  offer: OfferRecord;
  status: OfferStatus;
  animal: Omit<OfferDetailAnimal, 'documents'>;
  verification: { verified: boolean; documentTypes: AnimalDocumentType[] };
  canSendInquiry: boolean;
  inquiryUnavailableReason: InquiryUnavailableReason | null;
}

/** Položka aktivní nabídky ve výsledcích vyhledávání (US-05). */
export interface ActiveOfferView {
  offer: OfferRecord;
  animal: Omit<ActiveOfferSource['animal'], 'documents'>;
  verification: { verified: boolean; documentTypes: AnimalDocumentType[] };
}

export function viewOf(offer: OfferRecord, now: Date): OfferView {
  const status = offerStatus(offer, now);
  return { offer, status, canWithdraw: canWithdraw(status) };
}
