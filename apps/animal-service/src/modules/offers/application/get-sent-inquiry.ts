import type { Identity } from '@anico/auth';
import { OfferError, inquiryNotFound } from '../domain/errors.js';
import { inquiryStatus, offerStatus } from '../domain/offer.js';
import type { SentInquiryView } from './views.js';
import type { OfferContext } from './offers.js';

/**
 * Potvrzení odeslané poptávky pro jejího odesílatele (UC-07): přístupné i po ukončení nabídky
 * (stav se odvodí jako `EXPIRED`). Cizí i neexistující poptávka je 404; obrazovky majitele
 * nabídky (US-08) sem nepatří a kontakty se nevracejí.
 */
export async function getSentInquiry(
  context: OfferContext,
  actor: Identity | undefined,
  offerId: string,
  inquiryId: string,
): Promise<SentInquiryView> {
  const { repository, breeder, clock } = context;
  const identity = await breeder(actor);
  const now = clock();
  const source = await repository.findSentInquiry(
    offerId,
    inquiryId,
    identity.userId,
  );
  if (!source) throw inquiryNotFound();
  if (
    source.inquiry.status === 'APPROVED' ||
    source.inquiry.status === 'REJECTED'
  )
    throw new OfferError(
      'CONFLICT',
      'Inquiry has been decided; use the sent inquiry detail',
    );
  return {
    inquiry: source.inquiry,
    status: inquiryStatus(
      source.inquiry.status,
      offerStatus(source.offer, now),
    ),
    animalName: source.animalName,
    regionId: source.offer.regionId,
  };
}
