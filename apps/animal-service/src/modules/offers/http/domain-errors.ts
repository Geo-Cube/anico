import type { Response } from 'express';
import { OfferError, type OfferErrorCode } from '../domain/errors.js';

const status = {
  INVALID_VALIDITY: 400,
  NOT_VERIFIED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VERIFICATION_UNAVAILABLE: 503,
} satisfies Record<OfferErrorCode, number>;

export function respondToOfferError(error: unknown, res: Response): boolean {
  if (!(error instanceof OfferError)) return false;
  res
    .status(status[error.code])
    .json({ error: error.message, ...error.details });
  return true;
}
