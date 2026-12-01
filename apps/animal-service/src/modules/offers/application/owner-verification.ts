import { OfferError } from '../domain/errors.js';
import type { OfferContext } from './offers.js';

/**
 * Je vlastník nabídky ověřený chovatel? Ostatním se nabídka neověřeného vlastníka nezobrazí
 * (obrana do hloubky, UC-05/UC-06) a nelze na ni poslat poptávku (UC-07). Výpadek projekce
 * ověření je 503, ne „neověřený“.
 */
export async function ownerVerified(
  { verification }: Pick<OfferContext, 'verification'>,
  ownerUserId: string,
): Promise<boolean> {
  try {
    return await verification.isVerified(ownerUserId);
  } catch {
    throw new OfferError(
      'VERIFICATION_UNAVAILABLE',
      'Breeder verification unavailable',
    );
  }
}
