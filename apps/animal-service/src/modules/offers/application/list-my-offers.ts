import type { Identity } from '@anico/auth';
import { viewOf, type MyOfferView } from './views.js';
import type { OfferContext } from './offers.js';

/** Všechny nabídky vlastníka: aktivní a naplánované nahoře, uvnitř skupin nejnovější první. */
export async function listMyOffers(
  context: OfferContext,
  actor: Identity | undefined,
): Promise<MyOfferView[]> {
  const { repository, breeder, clock } = context;
  const identity = await breeder(actor);
  const now = clock();
  const rows = await repository.listByOwner(identity.userId);
  return rows
    .map(({ offer, animal }) => ({ ...viewOf(offer, now), animal }))
    .sort(
      (a, b) =>
        Number(b.canWithdraw) - Number(a.canWithdraw) ||
        b.offer.createdAt.getTime() - a.offer.createdAt.getTime(),
    );
}
