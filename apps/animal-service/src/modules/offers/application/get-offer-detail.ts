import type { Identity } from '@anico/auth';
import { approvedDocumentTypes } from '../../documents/domain/animal-documents.js';
import { offerNotActive, offerNotFound } from '../domain/errors.js';
import {
  offerStatus,
  offerVisibility,
  hasPendingInquiry,
  inquiryAvailability,
} from '../domain/offer.js';
import { breederVerified } from './breeder-verification.js';
import type { OfferDetailView } from './views.js';
import type { OfferContext } from './offers.js';

/**
 * Detail nabídky pro ověřeného chovatele: vlastník vidí svou nabídku v každém stavu,
 * ostatní jen `ACTIVE` nabídku ověřeného vlastníka. Cizí ukončená nabídka je `NOT_ACTIVE`
 * bez dat; cizí naplánovaná a nabídka neověřeného vlastníka 404 jako neexistující.
 */
export async function getOfferDetail(
  context: OfferContext,
  actor: Identity | undefined,
  offerId: string,
): Promise<OfferDetailView> {
  const { repository, breeder, clock } = context;
  const identity = await breeder(actor);
  const now = clock();
  const source = await repository.findDetail(offerId, identity.userId);
  if (!source) throw offerNotFound();
  const status = offerStatus(source.offer, now);
  const isOwner = source.offer.ownerUserId === identity.userId;
  const visibility = offerVisibility({
    status,
    isOwner,
    ownerVerified:
      isOwner || (await breederVerified(context, source.offer.ownerUserId)),
  });
  if (visibility === 'NOT_ACTIVE') throw offerNotActive();
  if (visibility === 'HIDDEN') throw offerNotFound();

  const { documents, ...animal } = source.animal;
  const documentTypes = approvedDocumentTypes(documents);
  const availability = inquiryAvailability({
    isOwner,
    pendingInquiry: hasPendingInquiry(source.viewerInquiries, status),
  });
  return {
    offer: source.offer,
    status,
    animal,
    verification: { verified: documentTypes.length > 0, documentTypes },
    canSendInquiry: availability.canSendInquiry,
    inquiryUnavailableReason: availability.reason,
  };
}
