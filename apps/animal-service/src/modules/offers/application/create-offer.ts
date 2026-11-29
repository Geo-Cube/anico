import type { Identity } from '@anico/auth';
import type { CreateOfferInput } from '@anico/shared-schemas';
import {
  canWithdraw,
  offerStatus,
  planValidity,
  type OfferRecord,
} from '../domain/offer.js';
import { OfferError } from '../domain/errors.js';
import { viewOf, type OfferView } from './views.js';
import type { OfferContext } from './offers.js';

const APPEND_ATTEMPTS = 3;

/** Nabídka vlastního zvířete; zvíře smí mít nejvýše jednu blokující (SCHEDULED/ACTIVE) nabídku. */
export async function createOffer(
  context: OfferContext,
  actor: Identity | undefined,
  /** Tělo se čte až po ověření chovatele (stejně jako u zvířat). */
  readInput: () => Promise<CreateOfferInput>,
): Promise<OfferView> {
  const { repository, breeder, clock, newId } = context;
  const identity = await breeder(actor);
  const input = await readInput();
  const now = clock();
  const animalId = input.animalId.toLowerCase();

  const animal = await repository.load(animalId);
  if (!animal || animal.ownerUserId !== identity.userId)
    throw new OfferError('NOT_FOUND', 'Animal not found');

  const validity = planValidity(
    {
      ...(input.validFrom && { validFrom: new Date(input.validFrom) }),
      validTo: input.validTo ? new Date(input.validTo) : null,
    },
    now,
  );
  const offer: OfferRecord = {
    id: newId(),
    animalId,
    ownerUserId: identity.userId,
    regionId: input.regionId,
    ...validity,
    message: input.message ?? null,
    createdAt: now,
    createdBy: identity.userId,
    withdrawnAt: null,
    withdrawnBy: null,
  };

  // Po neúspěšném zápisu se stav posuzuje k čerstvému času: konkurent mohl hodiny přečíst
  // později a zapsat dřív. Záznam nabídky (`createdAt`, `validFrom`) zůstává.
  let checkedAt = now;
  for (let attempt = 0; attempt < APPEND_ATTEMPTS; attempt += 1) {
    if (await repository.append(offer, checkedAt))
      return viewOf(offer, checkedAt);
    // podmíněný zápis neprošel: zvíře zmizelo, změnilo vlastníka, nebo má blokující nabídku
    checkedAt = clock();
    const current = await repository.load(animalId);
    if (!current || current.ownerUserId !== identity.userId)
      throw new OfferError('NOT_FOUND', 'Animal not found');
    const blocking = current.offers.find((existing) =>
      canWithdraw(offerStatus(existing, checkedAt)),
    );
    if (blocking)
      throw new OfferError('CONFLICT', 'Animal already has an active offer', {
        current: {
          id: blocking.id,
          status: offerStatus(blocking, checkedAt),
        },
      });
    // blokující nabídka mezitím zanikla (stažení nebo vypršení): zápis zopakovat
  }
  throw new OfferError('CONFLICT', 'Animal already has an active offer');
}
