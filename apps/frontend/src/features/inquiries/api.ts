import { z } from 'zod';
import { apiRequest, conflictCurrent, isApiError } from '@/shared/lib/http';
import type {
  InquiryDecisionResult,
  InquiryStatus,
  ReceivedInquiryDetail,
  ReceivedInquiryListResponse,
} from './types';

export const INQUIRY_API_BASE = '/api/inquiry';
const base = `${INQUIRY_API_BASE}/inquiries`;

export const inquiryKey = ['inquiries'] as const;
export const receivedInquiriesKey = [...inquiryKey, 'received'] as const;
export const inquiryDetailKey = (inquiryId: string) =>
  [...inquiryKey, 'detail', inquiryId] as const;

export const INQUIRY_STATUS_LABEL: Record<InquiryStatus, string> = {
  PENDING: 'Čekající',
  APPROVED: 'Schválená',
  REJECTED: 'Zamítnutá',
};

const InquiryStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED']);

const ReceivedInquiryDetailSchema: z.ZodType<ReceivedInquiryDetail> = z.object({
  inquiryId: z.string(),
  offerId: z.string(),
  offerTitle: z.string(),
  animalName: z.string(),
  offerRegion: z.string(),
  offerIsActive: z.boolean(),
  submittedAt: z.string(),
  decidedAt: z.string().nullable(),
  status: InquiryStatusSchema,
  message: z.string(),
  applicant: z.object({
    userId: z.string(),
    displayName: z.string(),
    isVerified: z.boolean(),
    contactConsentGivenAtSubmission: z.boolean(),
  }),
});

export const receivedInquiriesQuery = (status?: InquiryStatus) => ({
  queryKey: [...receivedInquiriesKey, status ?? 'ALL'] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) => {
    const query = status ? `?${new URLSearchParams({ status })}` : '';
    return apiRequest<ReceivedInquiryListResponse>(`${base}/received${query}`, {
      signal,
    });
  },
});

export const inquiryDetailQuery = (inquiryId: string) => ({
  queryKey: inquiryDetailKey(inquiryId),
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    apiRequest(`${base}/${encodeURIComponent(inquiryId)}`, {
      signal,
      schema: ReceivedInquiryDetailSchema,
    }),
});

export function approveInquiry(
  inquiryId: string,
  consentConfirmed: boolean,
  csrfToken: string,
) {
  return apiRequest<InquiryDecisionResult>(
    `${base}/${encodeURIComponent(inquiryId)}/approve`,
    {
      method: 'POST',
      csrfToken,
      body: { contactConsentConfirmed: consentConfirmed },
    },
  );
}

export function rejectInquiry(inquiryId: string, csrfToken: string) {
  return apiRequest<InquiryDecisionResult>(
    `${base}/${encodeURIComponent(inquiryId)}/reject`,
    {
      method: 'POST',
      csrfToken,
      body: {},
    },
  );
}

export function inquiryConflictDetail(
  error: unknown,
): ReceivedInquiryDetail | null {
  if (!isApiError(error) || error.status !== 409) return null;
  const parsed = conflictCurrent(error, ReceivedInquiryDetailSchema);
  return parsed?.current ?? null;
}
