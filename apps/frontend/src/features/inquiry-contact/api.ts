import {
  InquiryContactSchema,
  InquiryRecordStatusSchema,
  type InquiryCounterpartyRole,
  type InquiryRecordStatus,
} from '@anico/shared-schemas';
import { queryOptions } from '@tanstack/react-query';
import { ANIMAL_API_BASE } from '@/features/animals/api';
import type { InquiryDirection } from '@/features/inquiries/api';
import { apiRequest, isApiError, type ApiError } from '@/shared/lib/http';

/** Protistrana `OFFER_OWNER` = čtenář poptávku odeslal; `REQUESTER` = čtenář ji přijal. */
export const directionForRole = (
  role: InquiryCounterpartyRole,
): InquiryDirection => (role === 'OFFER_OWNER' ? 'odeslane' : 'prijate');

/**
 * Kontakt protistrany schválené poptávky (UC-10). O účasti a stavu rozhoduje server.
 * Klíč nese ID přihlášeného uživatele, aby jiná identita v prohlížeči nedostala cizí
 * kontakt z cache; `staleTime: 0` načte při každém zobrazení aktuální profil a stránka
 * do jeho dokončení údaje z cache nezobrazí (`isFetchedAfterMount`).
 */
export const inquiryContactQuery = (userId: string, inquiryId: string) =>
  queryOptions({
    queryKey: ['inquiries', 'contact', userId, inquiryId] as const,
    queryFn: ({ signal }) =>
      apiRequest(
        `${ANIMAL_API_BASE}/inquiries/${encodeURIComponent(inquiryId)}/contact`,
        { signal, schema: InquiryContactSchema },
      ),
    staleTime: 0,
  });

/** 409 = poptávka není schválená (A1). */
export const isNotApproved = (error: unknown): error is ApiError =>
  isApiError(error) && error.status === 409;

/** 409 INQUIRY_NOT_APPROVED → aktuální stav poptávky, jinak null. */
export function notApprovedStatus(error: unknown): InquiryRecordStatus | null {
  if (!isNotApproved(error)) return null;
  const body = error.body;
  if (!body || typeof body !== 'object' || !('status' in body)) return null;
  const parsed = InquiryRecordStatusSchema.safeParse(body.status);
  return parsed.success ? parsed.data : null;
}
