import { AuthorizationError, type Identity } from '@anico/auth';
import type { BreederContact } from '@anico/shared-schemas';
import {
  OfferError,
  accountNotVerified,
  contactUnavailable,
  inquiryContactNotFound,
  inquiryNotApproved,
} from '../domain/errors.js';
import {
  inquiryCounterparty,
  inquiryStatus,
  offerStatus,
} from '../domain/offer.js';
import type { InquiryContactView } from './views.js';
import type { OfferContext } from './offers.js';

/**
 * Kontakt protistrany schválené poptávky (UC-10); jediné místo autorizace kontaktu.
 * Pořadí kontrol je součástí kontraktu API: 401 → 403 neověřený účet → 400 ID → 404
 * (poptávka neexistuje, nebo čtenář není odesílatel ani vlastník zvířete; stejná odpověď)
 * → 409 jen se stavem → kontakt. Kontakt se čte až po autorizaci, vždy aktuální
 * z breeder-service; stav nabídky se nefiltruje. Operace nic nezapisuje.
 */
export async function getInquiryContact(
  context: OfferContext,
  actor: Identity | undefined,
  readInquiryId: () => string,
): Promise<InquiryContactView> {
  const { repository, verification, contacts, clock } = context;
  if (!actor) throw new AuthorizationError(401);
  let verified: boolean;
  try {
    verified = await verification.isVerified(actor.userId);
  } catch {
    throw new OfferError(
      'VERIFICATION_UNAVAILABLE',
      'Breeder verification unavailable',
    );
  }
  if (!verified) throw accountNotVerified();

  const source = await repository.findInquiry(readInquiryId());
  const counterparty =
    source &&
    inquiryCounterparty(
      {
        senderBreederId: source.inquiry.senderBreederId,
        ownerUserId: source.offer.ownerUserId,
      },
      actor.userId,
    );
  if (!source || !counterparty) throw inquiryContactNotFound();

  const status = inquiryStatus(
    source.inquiry.status,
    offerStatus(source.offer, clock()),
  );
  if (status !== 'APPROVED') throw inquiryNotApproved(status);

  let contact: BreederContact | null;
  try {
    contact = await contacts.find(counterparty.userId);
  } catch {
    throw contactUnavailable();
  }
  // protistrana schválené poptávky je ověřená (schválení je konečné); jinak nesoulad služeb
  if (!contact) throw contactUnavailable();
  return {
    inquiry: source.inquiry,
    status,
    offer: source.offer,
    animalName: source.animalName,
    counterparty: { role: counterparty.role, contact },
  };
}
