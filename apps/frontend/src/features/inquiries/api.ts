import {
  DecideInquiryResponseSchema,
  MAX_INQUIRY_MESSAGE_LENGTH,
  ReceivedInquiryDetailSchema,
  ReceivedInquiryListSchema,
  SentInquiryDetailSchema,
  SentInquiryListSchema,
  SentInquirySchema,
  type CreateInquiryInput,
  type DecideInquiryInput,
  type InquiryExpiryReason,
  type InquiryRecordStatus,
  type ReceivedInquiryDetail,
  type SentInquiryDetail,
} from '@anico/shared-schemas';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { ANIMAL_API_BASE, isUnverifiedBreeder } from '@/features/animals/api';
import { offerPath } from '@/features/offers/api';
import { apiRequest, isApiError } from '@/shared/lib/http';

export const inquiryPath = (offerId: string) =>
  `${offerPath(offerId)}/poptavka`;
/** Odeslaná poptávka: adresa nese její ID, potvrzení se tak načte i po reloadu. */
export const sentInquiryPath = (offerId: string, inquiryId: string) =>
  `${inquiryPath(offerId)}/${encodeURIComponent(inquiryId)}`;

export const MY_INQUIRIES_PATH = '/moje-poptavky';

/** Směr poptávky v adrese: záložka seznamu i segment detailu (US-08). */
export type InquiryDirection = 'prijate' | 'odeslane';

export const myInquiriesPath = (direction: InquiryDirection = 'prijate') =>
  direction === 'prijate'
    ? MY_INQUIRIES_PATH
    : `${MY_INQUIRIES_PATH}?${new URLSearchParams({ tab: direction })}`;

export const inquiryDetailPath = (
  direction: InquiryDirection,
  inquiryId: string,
) => `${MY_INQUIRIES_PATH}/${direction}/${encodeURIComponent(inquiryId)}`;

/** Kontakt protistrany schválené poptávky (UC-10); směr určí až odpověď serveru. */
export const inquiryContactPath = (inquiryId: string) =>
  `${MY_INQUIRIES_PATH}/${encodeURIComponent(inquiryId)}/kontakt`;

export const INQUIRY_STATUS_LABEL: Record<InquiryRecordStatus, string> = {
  PENDING: 'Čeká na vyřízení',
  APPROVED: 'Schválená',
  REJECTED: 'Zamítnutá',
  EXPIRED: 'Vypršela',
};

/** Důvod vypršení odvozuje server ze stavu nabídky (`expiredReason`, US-08). */
export const INQUIRY_EXPIRY_REASON_LABEL: Record<InquiryExpiryReason, string> =
  {
    OFFER_WITHDRAWN: 'Nabídka byla stažena',
    OFFER_EXPIRED: 'Platnost nabídky skončila',
  };

const sentInquiryUrl = (offerId: string, inquiryId?: string) =>
  `${ANIMAL_API_BASE}/offers/${encodeURIComponent(offerId)}/inquiries${inquiryId ? `/${encodeURIComponent(inquiryId)}` : ''}`;

const inquiriesUrl = (direction: InquiryDirection) =>
  `${ANIMAL_API_BASE}/inquiries/${direction === 'prijate' ? 'received' : 'sent'}`;

const listUrl = (direction: InquiryDirection, before: string | null) =>
  `${inquiriesUrl(direction)}?${new URLSearchParams({ limit: '20', ...(before ? { before } : {}) })}`;

export const receivedInquiriesQuery = (userId: string) =>
  infiniteQueryOptions({
    queryKey: ['inquiries', 'received-list', userId] as const,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      apiRequest(listUrl('prijate', pageParam), {
        signal,
        schema: ReceivedInquiryListSchema,
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });

export const sentInquiriesQuery = (userId: string) =>
  infiniteQueryOptions({
    queryKey: ['inquiries', 'sent-list', userId] as const,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      apiRequest(listUrl('odeslane', pageParam), {
        signal,
        schema: SentInquiryListSchema,
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });

/** 409 další stránky odeslaných: uložené pořadí vypršelo, seznam se načte znovu. */
export const isInquiryCursorExpired = (error: unknown) =>
  isApiError(error) && error.status === 409;

/** Detail přijaté (WF 02, majitel nabídky) nebo odeslané poptávky; cizí i neexistující je 404. */
export const inquiryDetailQuery = (
  userId: string,
  direction: InquiryDirection,
  inquiryId: string,
) =>
  queryOptions({
    queryKey: ['inquiries', 'detail', direction, userId, inquiryId] as const,
    queryFn: ({
      signal,
    }): Promise<ReceivedInquiryDetail | SentInquiryDetail> => {
      const url = `${inquiriesUrl(direction)}/${encodeURIComponent(inquiryId)}`;
      return direction === 'prijate'
        ? apiRequest(url, { signal, schema: ReceivedInquiryDetailSchema })
        : apiRequest(url, { signal, schema: SentInquiryDetailSchema });
    },
  });

export const sentInquiryQuery = (
  userId: string,
  offerId: string,
  inquiryId: string,
) =>
  queryOptions({
    queryKey: ['inquiries', 'sent', userId, offerId, inquiryId] as const,
    queryFn: ({ signal }) =>
      apiRequest(sentInquiryUrl(offerId, inquiryId), {
        signal,
        schema: SentInquirySchema,
      }),
  });

/** Odeslání poptávky (UC-07); identitu odesílatele bere server ze session. */
export const submitInquiry = (
  offerId: string,
  input: CreateInquiryInput,
  csrfToken: string,
) =>
  apiRequest(sentInquiryUrl(offerId), {
    method: 'POST',
    csrfToken,
    body: input,
    schema: SentInquirySchema,
  });

/** Rozhodnutí vlastníka nabídky o čekající poptávce (US-09); schválení nese povinný souhlas. */
export const decideInquiry = (
  offerId: string,
  inquiryId: string,
  input: DecideInquiryInput,
  csrfToken: string,
) =>
  apiRequest(`${sentInquiryUrl(offerId, inquiryId)}/decision`, {
    method: 'PATCH',
    csrfToken,
    body: input,
    schema: DecideInquiryResponseSchema,
  });

/**
 * Rozhodnutí předběhl jiný stav: poptávka už je vyřízená (409) nebo nabídka mezitím
 * skončila (410). Server aktuální stav nevrací, detail se musí načíst znovu.
 */
export const isInquiryDecisionStale = (error: unknown) =>
  isApiError(error) && (error.status === 409 || error.status === 410);

const MESSAGE_REQUIRED = 'Napište zprávu pro majitele nabídky.';
const MESSAGE_TOO_LONG = `Zpráva může mít nejvýše ${MAX_INQUIRY_MESSAGE_LENGTH} znaků.`;

/** Klientská kontrola zprávy, stejná jako `CreateInquirySchema` na serveru. */
export function inquiryProblem(message: string): string | null {
  const trimmed = message.trim();
  if (!trimmed) return MESSAGE_REQUIRED;
  if (trimmed.length > MAX_INQUIRY_MESSAGE_LENGTH) return MESSAGE_TOO_LONG;
  return null;
}

/** Stav, který místo formuláře nahradí celou obrazovku. */
export type InquiryBlockedState = 'not-found' | 'inactive' | 'own' | 'pending';

export type InquiryOutcome =
  | { kind: 'field'; text: string }
  | { kind: 'form'; text: string }
  | { kind: 'blocked'; state: InquiryBlockedState };

const UNAVAILABLE =
  'Poptávku se nepodařilo odeslat. Služba je dočasně nedostupná, zkuste to znovu.';

function messageIssue(issues: unknown) {
  if (!Array.isArray(issues)) return null;
  const issue: unknown = issues.find(
    (item: unknown) =>
      !!item &&
      typeof item === 'object' &&
      'path' in item &&
      Array.isArray(item.path) &&
      item.path[0] === 'message',
  );
  if (!issue) return null;
  return typeof issue === 'object' &&
    'code' in issue &&
    issue.code === 'too_big'
    ? MESSAGE_TOO_LONG
    : MESSAGE_REQUIRED;
}

export function inquiryOutcome(error: unknown): InquiryOutcome {
  if (!isApiError(error) || error.kind === 'unavailable')
    return { kind: 'form', text: UNAVAILABLE };
  switch (error.status) {
    case 400: {
      const text =
        error.code === 'Validation failed' ? messageIssue(error.issues) : null;
      return text
        ? { kind: 'field', text }
        : {
            kind: 'form',
            text: 'Poptávku se nepodařilo odeslat. Zkontrolujte zprávu a zkuste to znovu.',
          };
    }
    case 403:
      if (isUnverifiedBreeder(error))
        return {
          kind: 'form',
          text: 'Nejdřív musí být ověřen váš chovatelský účet. Poptávku zatím nelze odeslat.',
        };
      if (error.code === 'Offer owner is not verified')
        return {
          kind: 'form',
          text: 'Majitel této nabídky zatím nemá ověřený účet. Poptávku teď nelze odeslat.',
        };
      return { kind: 'form', text: 'K této operaci nemáte oprávnění.' };
    case 404:
      return { kind: 'blocked', state: 'not-found' };
    case 409:
      if (error.code === 'Offer is no longer active')
        return { kind: 'blocked', state: 'inactive' };
      if (error.code === 'Inquiry is already pending')
        return { kind: 'blocked', state: 'pending' };
      return {
        kind: 'form',
        text: 'Nabídka se mezitím změnila. Zkuste to prosím znovu.',
      };
    case 413:
      return { kind: 'field', text: 'Zpráva je příliš dlouhá.' };
    default:
      return { kind: 'form', text: UNAVAILABLE };
  }
}
