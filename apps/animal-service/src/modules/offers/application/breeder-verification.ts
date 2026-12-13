import { OfferError } from '../domain/errors.js';
import type { OfferContext } from './offers.js';

/**
 * Je uživatel ověřený chovatel? Ostatním se nabídka neověřeného vlastníka nezobrazí
 * (obrana do hloubky, UC-05/UC-06), nelze na ni poslat poptávku (UC-07) a neověřený čtenář
 * nedostane kontakt (UC-10). Výpadek projekce ověření je 503, ne „neověřený“.
 */
export async function breederVerified(
  { verification }: Pick<OfferContext, 'verification'>,
  userId: string,
): Promise<boolean> {
  try {
    return await verification.isVerified(userId);
  } catch {
    throw new OfferError(
      'VERIFICATION_UNAVAILABLE',
      'Breeder verification unavailable',
    );
  }
}
