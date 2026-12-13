import type { OfferStatus } from '@anico/shared-schemas';

export interface OfferIssue {
  code: 'custom';
  path: (string | number)[];
  message: string;
}

export type OfferErrorCode =
  | 'INVALID_VALIDITY'
  | 'NOT_VERIFIED'
  | 'NOT_FOUND'
  | 'NOT_ACTIVE'
  | 'CONFLICT'
  | 'VERIFICATION_UNAVAILABLE';

export class OfferError extends Error {
  constructor(
    public readonly code: OfferErrorCode,
    message: string,
    public readonly details?: {
      issues?: OfferIssue[];
      current?: { id: string; status: OfferStatus };
    },
  ) {
    super(message);
  }
}

export const offerNotFound = () =>
  new OfferError('NOT_FOUND', 'Offer not found');

/** Cizí nabídka skončila (UC-06); chyba nenese žádná data nabídky ani zvířete. */
export const offerNotActive = () =>
  new OfferError('NOT_ACTIVE', 'Offer is no longer active');

export const inquiryNotFound = () =>
  new OfferError('NOT_FOUND', 'Inquiry not found');

/** Uložené pořadí seznamu odeslaných vypršelo; klient načte seznam znovu od začátku. */
export const inquiryListExpired = () =>
  new OfferError(
    'CONFLICT',
    'Inquiry list cursor expired; reload the first page',
  );
