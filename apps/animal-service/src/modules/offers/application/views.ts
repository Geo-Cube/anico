import type {
  AnimalDocumentType,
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
  OfferAnimal,
  OfferDetailAnimal,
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

export interface SubmittedInquiryView {
  inquiry: InquiryRecord;
  animalName: string;
  regionId: OfferRecord['regionId'];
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
