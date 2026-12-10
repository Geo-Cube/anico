import type { OfferStatus } from '@anico/shared-schemas';
import { queryOptions } from '@tanstack/react-query';

export const MY_INQUIRIES_PATH = '/moje-poptavky';

export type InquiryTab = 'prijate' | 'odeslane';

export const myInquiriesPath = (tab?: InquiryTab) =>
  tab && tab !== 'prijate'
    ? `${MY_INQUIRIES_PATH}?${new URLSearchParams({ tab })}`
    : MY_INQUIRIES_PATH;

export const inquiryDetailPath = (inquiryId: string, tab?: InquiryTab) =>
  `${MY_INQUIRIES_PATH}/${encodeURIComponent(inquiryId)}${
    tab ? `?${new URLSearchParams({ tab })}` : ''
  }`;

/**
 * Kompletní stavy poptávky pro US-08 až US-10.
 * TODO(US-08 BE): Po rozšíření `InquiryStatus` v `@anico/shared-schemas`
 * o `APPROVED` a `REJECTED` nahradit lokální typ sdíleným schématem.
 */
export type FullInquiryStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';

export const FULL_INQUIRY_STATUS_LABEL: Record<FullInquiryStatus, string> = {
  PENDING: 'Čeká na vyřízení',
  APPROVED: 'Schválená',
  REJECTED: 'Zamítnutá',
  EXPIRED: 'Vypršela',
};

/** Důvod vypršení se podle pravidel odvozuje ze stavu navázané nabídky. */
export function expiredReasonLabel(
  status: FullInquiryStatus,
  offerStatus: OfferStatus,
): string | null {
  if (status !== 'EXPIRED') return null;
  if (offerStatus === 'WITHDRAWN') return 'Nabídka byla stažena';
  if (offerStatus === 'EXPIRED') return 'Platnost nabídky skončila';
  return null;
}

export type ReceivedInquiryItem = {
  id: string;
  offerId: string;
  animalName: string;
  regionName: string;
  senderVerified: boolean;
  submittedAt: string;
  status: FullInquiryStatus;
  offerStatus: OfferStatus;
};

export type SentInquiryItem = {
  id: string;
  offerId: string;
  animalName: string;
  speciesLabel: string;
  breedLabel: string;
  regionName: string;
  submittedAt: string;
  status: FullInquiryStatus;
  offerStatus: OfferStatus;
};

export type InquiryDirection = 'RECEIVED' | 'SENT';

export type InquiryDetail = {
  id: string;
  direction: InquiryDirection;
  offerId: string;
  animalName: string;
  speciesLabel: string;
  breedLabel: string;
  regionName: string;
  offerStatus: OfferStatus;
  offerValidFrom: string;
  offerValidTo: string | null;
  senderVerified: boolean;
  message: string;
  submittedAt: string;
  decidedAt: string | null;
  status: FullInquiryStatus;
};

/**
 * Mock data přesně dle WF 01, WF 02 a WF 03.
 * Záměrně neobsahují jméno, název stanice ani kontakty protistrany.
 */
const MOCK_INQUIRIES: InquiryDetail[] = [
  {
    id: 'inq-rec-1',
    direction: 'RECEIVED',
    offerId: 'offer-rex-1',
    animalName: 'Rex z Modrého údolí',
    speciesLabel: 'Pes',
    breedLabel: 'Labradorský retrívr',
    regionName: 'Jihomoravský kraj',
    offerStatus: 'ACTIVE',
    offerValidFrom: '2026-11-18T16:30:00+01:00',
    offerValidTo: null,
    senderVerified: true,
    message:
      'Dobrý den, mám zájem o krytí Vaším psem.\nRáda bych se domluvila na podmínkách a možném termínu.',
    submittedAt: '2026-11-18T17:10:00+01:00',
    decidedAt: null,
    status: 'PENDING',
  },
  {
    id: 'inq-rec-2',
    direction: 'RECEIVED',
    offerId: 'offer-rex-1',
    animalName: 'Rex z Modrého údolí',
    speciesLabel: 'Pes',
    breedLabel: 'Labradorský retrívr',
    regionName: 'Jihomoravský kraj',
    offerStatus: 'ACTIVE',
    offerValidFrom: '2026-11-18T16:30:00+01:00',
    offerValidTo: null,
    senderVerified: true,
    message:
      'Dobrý den, hledáme krycího psa pro naši chovnou fenu s PP. Prosím o zvážení poptávky.',
    submittedAt: '2026-11-12T09:45:00+01:00',
    decidedAt: '2026-11-12T14:20:00+01:00',
    status: 'APPROVED',
  },
  {
    id: 'inq-rec-3',
    direction: 'RECEIVED',
    offerId: 'offer-rex-1',
    animalName: 'Rex z Modrého údolí',
    speciesLabel: 'Pes',
    breedLabel: 'Labradorský retrívr',
    regionName: 'Jihomoravský kraj',
    offerStatus: 'ACTIVE',
    offerValidFrom: '2026-11-18T16:30:00+01:00',
    offerValidTo: null,
    senderVerified: true,
    message: 'Dobrý den, měli bychom zájem o krytí v průběhu listopadu.',
    submittedAt: '2026-11-05T14:20:00+01:00',
    decidedAt: '2026-11-06T08:15:00+01:00',
    status: 'REJECTED',
  },
  {
    id: 'inq-rec-4',
    direction: 'RECEIVED',
    offerId: 'offer-mia-1',
    animalName: 'Mia od Rybníka',
    speciesLabel: 'Pes',
    breedLabel: 'Zlatý retrívr',
    regionName: 'Jihočeský kraj',
    offerStatus: 'EXPIRED',
    offerValidFrom: '2026-09-01T10:00:00+02:00',
    offerValidTo: '2026-09-30T23:59:00+02:00',
    senderVerified: true,
    message:
      'Dobrý den, zaujala mě Vaše nabídka, rád bych se domluvil na detailu.',
    submittedAt: '2026-09-20T11:05:00+02:00',
    decidedAt: null,
    status: 'EXPIRED',
  },
  {
    id: 'inq-sent-1',
    direction: 'SENT',
    offerId: 'offer-rex-2',
    animalName: 'Rex z Modrého údolí',
    speciesLabel: 'Pes',
    breedLabel: 'Labradorský retrívr',
    regionName: 'Jihomoravský kraj',
    offerStatus: 'ACTIVE',
    offerValidFrom: '2026-11-18T16:30:00+01:00',
    offerValidTo: null,
    senderVerified: true,
    message:
      'Dobrý den, mám zájem o krytí Vaším psem.\nRáda bych se domluvila na podmínkách a možném termínu.',
    submittedAt: '2026-11-18T17:10:00+01:00',
    decidedAt: null,
    status: 'PENDING',
  },
  {
    id: 'inq-sent-2',
    direction: 'SENT',
    offerId: 'offer-aron-1',
    animalName: 'Aron ze Skalky',
    speciesLabel: 'Pes',
    breedLabel: 'Labradorský retrívr',
    regionName: 'Olomoucký kraj',
    offerStatus: 'ACTIVE',
    offerValidFrom: '2026-10-20T09:00:00+02:00',
    offerValidTo: null,
    senderVerified: true,
    message:
      'Dobrý den, zaujaly mě výsledky zdravotních testů Vašeho psa. Měli bychom zájem o krytí.',
    submittedAt: '2026-11-02T10:15:00+01:00',
    decidedAt: '2026-11-03T11:00:00+01:00',
    status: 'APPROVED',
  },
  {
    id: 'inq-sent-3',
    direction: 'SENT',
    offerId: 'offer-max-1',
    animalName: 'Max od Potoka',
    speciesLabel: 'Pes',
    breedLabel: 'Labradorský retrívr',
    regionName: 'Zlínský kraj',
    offerStatus: 'WITHDRAWN',
    offerValidFrom: '2026-10-01T08:00:00+02:00',
    offerValidTo: null,
    senderVerified: true,
    message: 'Dobrý den, prosím o bližší informace k možnostem krytí.',
    submittedAt: '2026-10-15T19:40:00+02:00',
    decidedAt: null,
    status: 'EXPIRED',
  },
];

/** UC-08 (Přijaté): řadí se od nejnověji odeslaných. */
export function sortReceivedInquiries(
  items: ReceivedInquiryItem[],
): ReceivedInquiryItem[] {
  return [...items].sort(
    (a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt),
  );
}

/** UC-08 (Odeslané): čekající poptávky nahoru, ostatní pod nimi od nejnověji odeslaných. */
export function sortSentInquiries(items: SentInquiryItem[]): SentInquiryItem[] {
  return [...items].sort((a, b) => {
    const aPriority = a.status === 'PENDING' ? 0 : 1;
    const bPriority = b.status === 'PENDING' ? 0 : 1;
    if (aPriority !== bPriority) return aPriority - bPriority;
    return Date.parse(b.submittedAt) - Date.parse(a.submittedAt);
  });
}

export const inquiriesKey = ['inquiries'] as const;

/**
 * Seznam přijatých poptávek k vlastním nabídkám (WF 01, UC-08).
 * TODO(US-08 BE): Nahradit `queryFn` za `apiRequest` proti endpointu z Application Modelu.
 */
export const receivedInquiriesQuery = (userId: string) =>
  queryOptions({
    queryKey: [...inquiriesKey, 'received', userId] as const,
    queryFn: async (): Promise<ReceivedInquiryItem[]> => {
      const received = MOCK_INQUIRIES.filter(
        (item) => item.direction === 'RECEIVED',
      ).map(
        ({
          id,
          offerId,
          animalName,
          regionName,
          senderVerified,
          submittedAt,
          status,
          offerStatus,
        }) => ({
          id,
          offerId,
          animalName,
          regionName,
          senderVerified,
          submittedAt,
          status,
          offerStatus,
        }),
      );
      return sortReceivedInquiries(received);
    },
  });

/**
 * Seznam odeslaných poptávek přihlášeného chovatele (WF 03, UC-08).
 * TODO(US-08 BE): Nahradit `queryFn` za `apiRequest` proti endpointu z Application Modelu.
 */
export const sentInquiriesQuery = (userId: string) =>
  queryOptions({
    queryKey: [...inquiriesKey, 'sent-list', userId] as const,
    queryFn: async (): Promise<SentInquiryItem[]> => {
      const sent = MOCK_INQUIRIES.filter(
        (item) => item.direction === 'SENT',
      ).map(
        ({
          id,
          offerId,
          animalName,
          speciesLabel,
          breedLabel,
          regionName,
          submittedAt,
          status,
          offerStatus,
        }) => ({
          id,
          offerId,
          animalName,
          speciesLabel,
          breedLabel,
          regionName,
          submittedAt,
          status,
          offerStatus,
        }),
      );
      return sortSentInquiries(sent);
    },
  });

/**
 * Detail přijaté nebo odeslané poptávky (WF 02, UC-08).
 * Vrací `null`, pokud poptávka neexistuje nebo nepatří přihlášenému chovateli (A2).
 * TODO(US-08 BE): Nahradit `queryFn` za `apiRequest` proti endpointu z Application Modelu.
 */
export const inquiryDetailQuery = (userId: string, inquiryId: string) =>
  queryOptions({
    queryKey: [...inquiriesKey, 'detail', userId, inquiryId] as const,
    queryFn: async (): Promise<InquiryDetail | null> => {
      return MOCK_INQUIRIES.find((item) => item.id === inquiryId) ?? null;
    },
  });
