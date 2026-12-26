import type { Identity } from '@anico/auth';
import type { CreateInquiryInput } from '@anico/shared-schemas';
import {
  animalHistoryFull,
  OfferError,
  offerNotFound,
} from '../domain/errors.js';
import { offerStatus, type InquiryRecord } from '../domain/offer.js';
import { breederVerified } from './breeder-verification.js';
import type { SentInquiryView } from './views.js';
import type { OfferContext } from './offers.js';

/** Odeslání poptávky ověřeným chovatelem k aktivní cizí nabídce (UC-07). */
export async function submitInquiry(
  context: OfferContext,
  actor: Identity | undefined,
  offerId: string,
  readInput: () => Promise<CreateInquiryInput>,
): Promise<SentInquiryView> {
  const { repository, breeder, clock, newId } = context;
  const identity = await breeder(actor);
  const input = await readInput();
  const now = clock();
  const target = await repository.findForInquiry(offerId);
  if (!target || target.ownerUserId === identity.userId) throw offerNotFound();

  // Neaktivní nabídka (A4) má přednost: na ni poptávku nepošle nikdo, ověření vlastníka je zbytečné.
  const status = offerStatus(target.offer, now);
  if (status !== 'ACTIVE')
    throw new OfferError('CONFLICT', 'Offer is no longer active', {
      current: { id: target.offer.id, status },
    });

  if (!(await breederVerified(context, target.ownerUserId)))
    throw new OfferError('NOT_VERIFIED', 'Offer owner is not verified');

  const inquiry: InquiryRecord = {
    id: newId(),
    offerId: target.offer.id,
    senderBreederId: identity.userId,
    message: input.message,
    status: 'PENDING',
    submittedAt: now,
    decidedAt: null,
  };
  if (await repository.appendInquiry(target, inquiry, identity.userId, now)) {
    return {
      inquiry,
      status: 'PENDING',
      animalName: target.animalName,
      regionId: target.offer.regionId,
    };
  }

  const after = await repository.findForInquiry(offerId);
  if (!after || after.ownerUserId === identity.userId) throw offerNotFound();
  if (after.ownerUserId !== target.ownerUserId) throw offerNotFound();
  const afterStatus = offerStatus(after.offer, clock());
  if (afterStatus !== 'ACTIVE')
    throw new OfferError('CONFLICT', 'Offer is no longer active', {
      current: { id: after.offer.id, status: afterStatus },
    });
  if (await repository.historyFull(after.animalId)) throw animalHistoryFull();
  throw new OfferError('CONFLICT', 'Inquiry is already pending');
}
