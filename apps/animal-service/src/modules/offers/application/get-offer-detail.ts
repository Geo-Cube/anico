import type { Identity } from '@anico/auth';
import { approvedDocumentTypes } from '../../documents/domain/animal-documents.js';
import { offerNotFound } from '../domain/errors.js';
import {
  offerStatus,
  offerVisibleTo,
  hasPendingInquiry,
  inquiryAvailability,
} from '../domain/offer.js';
import type { OfferDetailView } from './views.js';
import type { OfferContext } from './offers.js';

/**
 * Detail nabídky pro ověřeného chovatele: vlastník vidí svou nabídku v každém stavu,
 * ostatní jen `ACTIVE`; jinak 404 jako u neexistující nabídky.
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
  if (!offerVisibleTo(status, isOwner)) throw offerNotFound();

  const { documents, ...animal } = source.animal;
  const documentTypes = approvedDocumentTypes(documents);
  const availability = inquiryAvailability({
    isOwner,
    status,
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
