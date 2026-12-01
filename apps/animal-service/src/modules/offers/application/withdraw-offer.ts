import type { Identity } from '@anico/auth';
import { offerStatus } from '../domain/offer.js';
import { OfferError, offerNotFound } from '../domain/errors.js';
import { viewOf, type OfferView } from './views.js';
import type { OfferContext } from './offers.js';

/**
 * Stažení vlastní blokující nabídky; nevratné, znovu aktivovat nelze. Ukládá se jen příznak
 * stažení (čas se neeviduje); nevyřízené poptávky nabídky tím vyprší (`inquiryStatus`).
 */
export async function withdrawOffer(
  context: OfferContext,
  actor: Identity | undefined,
  offerId: string,
): Promise<OfferView> {
  const { repository, breeder, clock } = context;
  const identity = await breeder(actor);
  const now = clock();
  const withdrawn = await repository.withdraw(offerId, identity.userId, now);
  if (withdrawn) return viewOf(withdrawn, now);
  const existing = await repository.findOwned(offerId, identity.userId);
  if (!existing) throw offerNotFound();
  throw new OfferError('CONFLICT', 'Offer cannot be withdrawn', {
    current: { id: existing.id, status: offerStatus(existing, now) },
  });
}
