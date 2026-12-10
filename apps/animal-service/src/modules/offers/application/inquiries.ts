import type { Identity } from '@anico/auth';
import { inquiryNotFound } from '../domain/errors.js';
import {
  inquiryExpiryReason,
  inquiryStatus,
  offerStatus,
} from '../domain/offer.js';
import type { OfferContext } from './offers.js';
import type {
  InquiryView,
  ReceivedInquiryListView,
  ReceivedInquiryView,
} from './views.js';

function inquiryView(source: InquiryView['source'], now: Date): InquiryView {
  const currentOfferStatus = offerStatus(source.offer, now);
  return {
    source,
    status: inquiryStatus(source.inquiry.status, currentOfferStatus),
    offerStatus: currentOfferStatus,
    expiredReason: inquiryExpiryReason(
      source.inquiry.status,
      currentOfferStatus,
    ),
  };
}

/** Přijaté poptávky patřící nabídkám ověřeného přihlášeného chovatele. */
export async function listReceivedInquiries(
  context: OfferContext,
  actor: Identity | undefined,
): Promise<ReceivedInquiryListView> {
  const { repository, breeder, clock } = context;
  const identity = await breeder(actor);
  const now = clock();
  const items = (await repository.listReceivedInquiries(identity.userId))
    .map((source): ReceivedInquiryView => ({
      ...inquiryView(source, now),
      source,
    }))
    .sort(
      (left, right) =>
        right.source.inquiry.submittedAt.getTime() -
        left.source.inquiry.submittedAt.getTime(),
    );
  return {
    items,
    pendingCount: items.filter((item) => item.status === 'PENDING').length,
  };
}

/** Odeslané poptávky; nevyřízené jsou první, následované novějšími vyřízenými. */
export async function listSentInquiries(
  context: OfferContext,
  actor: Identity | undefined,
): Promise<InquiryView[]> {
  const { repository, breeder, clock } = context;
  const identity = await breeder(actor);
  const now = clock();
  return (await repository.listSentInquiries(identity.userId))
    .map((source) => inquiryView(source, now))
    .sort(
      (left, right) =>
        Number(right.status === 'PENDING') -
          Number(left.status === 'PENDING') ||
        right.source.inquiry.submittedAt.getTime() -
          left.source.inquiry.submittedAt.getTime(),
    );
}

/** Detail odeslané poptávky; cizí záznamy se nerozlišují od neexistujících. */
export async function getSentInquiryDetail(
  context: OfferContext,
  actor: Identity | undefined,
  inquiryId: string,
): Promise<InquiryView> {
  const { repository, breeder, clock } = context;
  const identity = await breeder(actor);
  const source = await repository.findSentInquiryById(
    inquiryId,
    identity.userId,
  );
  if (!source) throw inquiryNotFound();
  return inquiryView(source, clock());
}

/** Detail přijaté poptávky bez osobních údajů odesílatele. */
export async function getReceivedInquiryDetail(
  context: OfferContext,
  actor: Identity | undefined,
  inquiryId: string,
): Promise<ReceivedInquiryView> {
  const { repository, breeder, clock } = context;
  const identity = await breeder(actor);
  const source = await repository.findReceivedInquiry(
    inquiryId,
    identity.userId,
  );
  if (!source) throw inquiryNotFound();
  return {
    ...inquiryView(source, clock()),
    source,
  };
}
