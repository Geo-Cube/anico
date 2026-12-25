import type { InquiryRecordStatus, OfferStatus } from '@anico/shared-schemas';

export interface OfferIssue {
  code: 'custom';
  path: (string | number)[];
  message: string;
}

export type OfferErrorCode =
  | 'INVALID_VALIDITY'
  | 'INVALID_ID'
  | 'NOT_VERIFIED'
  | 'NOT_FOUND'
  | 'NOT_ACTIVE'
  | 'CONFLICT'
  | 'HISTORY_FULL'
  | 'VERIFICATION_UNAVAILABLE'
  | 'CONTACT_UNAVAILABLE';

/** Strojové kódy odpovědí kontaktu protistrany (UC-10). */
export type ContactErrorCode =
  | 'ACCOUNT_NOT_VERIFIED'
  | 'INVALID_INQUIRY_ID'
  | 'INQUIRY_NOT_FOUND'
  | 'INQUIRY_NOT_APPROVED'
  | 'CONTACT_UNAVAILABLE';

export class OfferError extends Error {
  constructor(
    public readonly code: OfferErrorCode,
    message: string,
    /** Pole, která HTTP vrstva přidá do těla chybové odpovědi vedle `error`. */
    public readonly details?: {
      issues?: OfferIssue[];
      current?: { id: string; status: OfferStatus };
      code?: ContactErrorCode;
      status?: InquiryRecordStatus;
    },
  ) {
    super(message);
  }
}

/** Zvíře dosáhlo limitu velikosti historie nabídek; zásah patří správci. */
export const animalHistoryFull = () =>
  new OfferError('HISTORY_FULL', 'Animal offer history is full');

export const offerNotFound = () =>
  new OfferError('NOT_FOUND', 'Offer not found');

/** Cizí nabídka skončila (UC-06); chyba nenese žádná data nabídky ani zvířete. */
export const offerNotActive = () =>
  new OfferError('NOT_ACTIVE', 'Offer is no longer active');

export const inquiryNotFound = () =>
  new OfferError('NOT_FOUND', 'Inquiry not found');

// UC-10: chyby kontaktu nesou `code`. 404 je stejná pro neexistující i cizí poptávku.
export const accountNotVerified = () =>
  new OfferError('NOT_VERIFIED', 'Breeder is not verified', {
    code: 'ACCOUNT_NOT_VERIFIED',
  });

export const invalidInquiryId = () =>
  new OfferError('INVALID_ID', 'Invalid inquiry id', {
    code: 'INVALID_INQUIRY_ID',
  });

export const inquiryContactNotFound = () =>
  new OfferError('NOT_FOUND', 'Inquiry not found', {
    code: 'INQUIRY_NOT_FOUND',
  });

/** Účastník neschválené poptávky se dozví jen její aktuální stav. */
export const inquiryNotApproved = (status: InquiryRecordStatus) =>
  new OfferError('CONFLICT', 'Inquiry is not approved', {
    code: 'INQUIRY_NOT_APPROVED',
    status,
  });

export const contactUnavailable = () =>
  new OfferError('CONTACT_UNAVAILABLE', 'Contact unavailable', {
    code: 'CONTACT_UNAVAILABLE',
  });

/** Uložené pořadí seznamu odeslaných vypršelo; klient načte seznam znovu od začátku. */
export const inquiryListExpired = () =>
  new OfferError(
    'CONFLICT',
    'Inquiry list cursor expired; reload the first page',
  );
