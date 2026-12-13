export type InquiryStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface InquiryDecisionResult {
  inquiryId: string;
  status: Exclude<InquiryStatus, 'PENDING'>;
  decidedAt: string;
  /** Zda chovatel potvrdil souhlas se zpřístupněním kontaktů (u schválení). */
  contactConsentConfirmed?: boolean;
}

export interface ReceivedInquiryDetail {
  inquiryId: string;
  offerId: string;
  offerTitle: string;
  animalName: string;
  offerRegion: string;
  offerIsActive: boolean;
  submittedAt: string;
  decidedAt: string | null;
  status: InquiryStatus;
  message: string;
  applicant: {
    userId: string;
    displayName: string;
    isVerified: boolean;
    contactConsentGivenAtSubmission: boolean;
  };
}

export interface ReceivedInquiryListItem {
  inquiryId: string;
  offerId: string;
  offerTitle: string;
  animalName: string;
  offerRegion: string;
  submittedAt: string;
  decidedAt: string | null;
  status: InquiryStatus;
  applicantVerified: boolean;
}

export interface ReceivedInquiryListResponse {
  items: ReceivedInquiryListItem[];
}
