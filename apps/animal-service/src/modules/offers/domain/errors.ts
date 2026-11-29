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
