import type { Identity } from '@anico/auth';
import type {
  ReceivedInquiryListQuery,
  SentInquiryListQuery,
} from '@anico/shared-schemas';
import { inquiryListExpired, inquiryNotFound } from '../domain/errors.js';
import {
  inquiryExpiryReason,
  inquiryStatus,
  offerStatus,
} from '../domain/offer.js';
import type {
  InquiryListCursor,
  SentInquiryListCursor,
} from '../domain/ports.js';
import type { OfferContext } from './offers.js';
import type {
  InquiryView,
  InquiryDetailView,
  ReceivedInquiryListView,
  ReceivedInquiryDetailView,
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

/** Kurzor `{submittedAt}.{inquiryId}`; formát ověřuje `ReceivedInquiryListQuerySchema`. */
function cursorFrom(
  token: ReceivedInquiryListQuery['before'],
): InquiryListCursor | undefined {
  if (!token) return undefined;
  const [submittedAtToken, inquiryId] = token.split('.');
  return {
    inquiryId: inquiryId!,
    submittedAt: new Date(Number.parseInt(submittedAtToken!, 36)),
  };
}

/** Kurzor `{orderId}.{0|1}.{submittedAt}.{inquiryId}`; viz `SentInquiryListQuerySchema`. */
function sentCursorFrom(
  token: SentInquiryListQuery['before'],
): SentInquiryListCursor | undefined {
  if (!token) return undefined;
  const [orderId, pendingToken, submittedAtToken, inquiryId] = token.split('.');
  return {
    orderId: orderId!,
    pending: pendingToken === '1',
    inquiryId: inquiryId!,
    submittedAt: new Date(Number.parseInt(submittedAtToken!, 36)),
  };
}

function cursorFor(inquiry: { id: string; submittedAt: Date }): string {
  return `${inquiry.submittedAt.getTime().toString(36)}.${inquiry.id}`;
}

/** Přijaté poptávky patřící nabídkám ověřeného přihlášeného chovatele. */
export async function listReceivedInquiries(
  context: OfferContext,
  actor: Identity | undefined,
  query: ReceivedInquiryListQuery,
): Promise<ReceivedInquiryListView> {
  const { repository, breeder, clock } = context;
  const identity = await breeder(actor);
  const now = clock();
  const page = await repository.listReceivedInquiries(
    identity.userId,
    { limit: query.limit, before: cursorFrom(query.before) },
    now,
  );
  const items = page.items.map((source): ReceivedInquiryView => ({
    ...inquiryView(source, now),
    source,
  }));
  return {
    items,
    pendingCount: page.pendingCount,
    nextCursor:
      page.hasMore && items.length > 0
        ? cursorFor(items[items.length - 1]!.source.inquiry)
        : null,
  };
}

/**
 * Odeslané poptávky: čekající první, pak ostatní, uvnitř skupin od nejnovějších. Skupiny
 * určuje první stránka (uložené pořadí v kurzoru), zobrazený stav čas požadavku.
 */
export async function listSentInquiries(
  context: OfferContext,
  actor: Identity | undefined,
  query: SentInquiryListQuery,
): Promise<{ items: InquiryView[]; nextCursor: string | null }> {
  const { repository, breeder, clock } = context;
  const identity = await breeder(actor);
  const now = clock();
  const page = await repository.listSentInquiries(
    identity.userId,
    { limit: query.limit, before: sentCursorFrom(query.before) },
    now,
  );
  if (!page) throw inquiryListExpired();
  const last = page.items.at(-1);
  return {
    items: page.items.map((source) => inquiryView(source, now)),
    nextCursor:
      page.hasMore && page.orderId && last
        ? `${page.orderId}.${last.pending ? 1 : 0}.${cursorFor(last.inquiry)}`
        : null,
  };
}

/** Detail odeslané poptávky; cizí záznamy se nerozlišují od neexistujících. */
export async function getSentInquiryDetail(
  context: OfferContext,
  actor: Identity | undefined,
  inquiryId: string,
): Promise<InquiryDetailView> {
  const { repository, breeder, clock } = context;
  const identity = await breeder(actor);
  const source = await repository.findSentInquiryById(
    inquiryId,
    identity.userId,
  );
  if (!source) throw inquiryNotFound();
  return { ...inquiryView(source, clock()), source };
}

/** Detail přijaté poptávky bez osobních údajů odesílatele. */
export async function getReceivedInquiryDetail(
  context: OfferContext,
  actor: Identity | undefined,
  inquiryId: string,
): Promise<ReceivedInquiryDetailView> {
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
