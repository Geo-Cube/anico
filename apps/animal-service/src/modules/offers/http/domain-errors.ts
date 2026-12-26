import type { Response } from 'express';
import { OfferError, type OfferErrorCode } from '../domain/errors.js';

const status = {
  INVALID_VALIDITY: 400,
  INVALID_ID: 400,
  NOT_VERIFIED: 403,
  NOT_FOUND: 404,
  NOT_ACTIVE: 410,
  CONFLICT: 409,
  HISTORY_FULL: 507,
  VERIFICATION_UNAVAILABLE: 503,
  CONTACT_UNAVAILABLE: 503,
} satisfies Record<OfferErrorCode, number>;

export function respondToOfferError(error: unknown, res: Response): boolean {
  if (!(error instanceof OfferError)) return false;
  res.status(status[error.code]).json({
    error: error.message,
    // ukončená cizí nabídka: strojový kód pro klienta, žádná data nabídky
    ...(error.code === 'NOT_ACTIVE' && { code: 'OFFER_NOT_ACTIVE' }),
    ...error.details,
  });
  return true;
}
