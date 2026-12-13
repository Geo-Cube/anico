import type {
  InquiryCounterpartyRole,
  InquiryExpiryReason,
  InquiryRecordStatus,
  InquiryStatus,
  InquiryUnavailableReason,
  OfferStatus,
  RegionId,
} from '@anico/shared-schemas';
import { OfferError, type OfferIssue } from './errors.js';

/**
 * Uložená nabídka zvířete (US-04); `createdBy` neopouští službu. Stažení je jen příznak:
 * přesný čas ručního stažení se neeviduje (analýza UC-04).
 */
export interface OfferRecord {
  id: string;
  animalId: string;
  ownerUserId: string;
  regionId: RegionId;
  validFrom: Date;
  validTo: Date | null;
  message: string | null;
  createdAt: Date;
  createdBy: string;
  withdrawn: boolean;
}

/** Poptávka odeslaná ověřeným chovatelem k jedné nabídce. */
export interface InquiryRecord {
  id: string;
  offerId: string;
  senderBreederId: string;
  message: string;
  status: InquiryRecordStatus;
  submittedAt: Date;
  /** Čas vyřízení (`APPROVED`/`REJECTED`, UC-09); jinak `null`. */
  decidedAt: Date | null;
}

/** Konečné rozhodnutí vlastníka nabídky o přijaté poptávce (UC-09). */
export type InquiryDecision = 'APPROVED' | 'REJECTED';

/** Kontext nabídky potřebný k odeslání poptávky; příjemce se odvozuje z vlastnictví zvířete. */
export interface OfferInquiryTarget {
  animalId: string;
  animalName: string;
  ownerUserId: string;
  offer: OfferRecord;
}

/** Pořadí: stažená → WITHDRAWN; validTo <= now → EXPIRED; validFrom > now → SCHEDULED; jinak ACTIVE. */
export function offerStatus(
  offer: Pick<OfferRecord, 'validFrom' | 'validTo' | 'withdrawn'>,
  now: Date,
): OfferStatus {
  if (offer.withdrawn) return 'WITHDRAWN';
  if (offer.validTo && offer.validTo.getTime() <= now.getTime())
    return 'EXPIRED';
  if (offer.validFrom.getTime() > now.getTime()) return 'SCHEDULED';
  return 'ACTIVE';
}

/** SCHEDULED | ACTIVE – „blokující“ nabídka i možnost stažení. */
export function canWithdraw(status: OfferStatus): boolean {
  return status === 'SCHEDULED' || status === 'ACTIVE';
}

/** Jak nabídku vidí čtenář (UC-06). */
export type OfferVisibility = 'VISIBLE' | 'NOT_ACTIVE' | 'HIDDEN';

/**
 * Viditelnost nabídky (UC-06): vlastník vidí svou nabídku v každém stavu, ostatní `ACTIVE`.
 * Nabídka neověřeného vlastníka je pro ostatní `HIDDEN` v každém stavu (obrana do hloubky:
 * nabízet smí jen ověřený chovatel). Cizí ukončená (`EXPIRED`/`WITHDRAWN`) nabídka je
 * `NOT_ACTIVE`: čtenář se dozví jen to, že už není aktivní, bez jejích dat a fotografií.
 * Cizí `SCHEDULED` je `HIDDEN` – před začátkem platnosti ji nikdo jiný neviděl. `HIDDEN`
 * se navenek tváří jako neexistující nabídka (404).
 */
export function offerVisibility(input: {
  status: OfferStatus;
  isOwner: boolean;
  ownerVerified: boolean;
}): OfferVisibility {
  if (input.isOwner) return 'VISIBLE';
  if (!input.ownerVerified || input.status === 'SCHEDULED') return 'HIDDEN';
  return input.status === 'ACTIVE' ? 'VISIBLE' : 'NOT_ACTIVE';
}

/**
 * Platný stav poptávky: `PENDING` u stažené nebo vypršelé nabídky je `EXPIRED` (UC-04, Vypršela).
 * Vyřízená poptávka (`APPROVED`/`REJECTED`) si stav drží i po ukončení nabídky. Odvozuje se ze
 * stavu nabídky při čtení, nic se nepřepisuje.
 */
export function inquiryStatus(
  stored: InquiryStatus,
  offer: OfferStatus,
): InquiryStatus;
export function inquiryStatus(
  stored: InquiryRecordStatus,
  offer: OfferStatus,
): InquiryRecordStatus;
export function inquiryStatus(
  stored: InquiryRecordStatus,
  offer: OfferStatus,
): InquiryRecordStatus {
  return inquiryExpiryReason(stored, offer) ? 'EXPIRED' : stored;
}

/** Důvod vypršení čekající poptávky se odvozuje ze stavu nabídky; do DB se nezapisuje. */
export function inquiryExpiryReason(
  stored: InquiryRecordStatus,
  offer: OfferStatus,
): InquiryExpiryReason | null {
  if (stored !== 'PENDING') return null;
  if (offer === 'WITHDRAWN') return 'OFFER_WITHDRAWN';
  if (offer === 'EXPIRED') return 'OFFER_EXPIRED';
  return null;
}

/**
 * Protistrana poptávky z pohledu čtenáře (UC-10). Odesílatel vidí vlastníka nabídky
 * (`OFFER_OWNER`), vlastník odesílatele (`REQUESTER`); `null` = čtenář není účastník.
 * Jediné místo, které rozhoduje, komu se kontakt zpřístupní a čí.
 */
export function inquiryCounterparty(
  participants: { senderBreederId: string; ownerUserId: string },
  readerUserId: string,
): { role: InquiryCounterpartyRole; userId: string } | null {
  if (readerUserId === participants.senderBreederId)
    return { role: 'OFFER_OWNER', userId: participants.ownerUserId };
  if (readerUserId === participants.ownerUserId)
    return { role: 'REQUESTER', userId: participants.senderBreederId };
  return null;
}

/** Má čtenář k nabídce neodpovězenou (`PENDING`) poptávku? Vstupem jsou jen jeho vlastní poptávky. */
export function hasPendingInquiry(
  inquiries: readonly Pick<InquiryRecord, 'status'>[],
  offer: OfferStatus,
): boolean {
  return inquiries.some(
    (inquiry) => inquiryStatus(inquiry.status, offer) === 'PENDING',
  );
}

/**
 * Může čtenář viditelné nabídky poslat poptávku (UC-06, products.md): cizí nabídka je pro něj
 * viditelná jen `ACTIVE` (`offerVisibility`), poptávku tedy brání jen vlastnictví a jeho
 * `PENDING` poptávka. Priorita `OWN_OFFER` > `INQUIRY_PENDING`; lze-li poslat, je `null`.
 */
export function inquiryAvailability(input: {
  isOwner: boolean;
  pendingInquiry: boolean;
}): { canSendInquiry: boolean; reason: InquiryUnavailableReason | null } {
  const reason: InquiryUnavailableReason | null = input.isOwner
    ? 'OWN_OFFER'
    : input.pendingInquiry
      ? 'INQUIRY_PENDING'
      : null;
  return { canSendInquiry: reason === null, reason };
}

/** Tolerance pro začátek platnosti v minulosti (hodiny klienta a prodlevy požadavku). */
export const OFFER_START_TOLERANCE_MS = 60_000;

/**
 * Plánovaná platnost nové nabídky: chybějící `validFrom` znamená „ihned“, `validFrom` starší
 * než `now` − tolerance a `validTo` nejpozději v `validFrom` nebo v `now` jsou neplatné.
 * Nabídka nesmí vzniknout už skončená; chyby se hlásí všechny najednou.
 */
export function planValidity(
  input: { validFrom?: Date; validTo?: Date | null },
  now: Date,
): { validFrom: Date; validTo: Date | null } {
  const validFrom = input.validFrom ?? now;
  const validTo = input.validTo ?? null;
  const issues: OfferIssue[] = [];
  if (validFrom.getTime() < now.getTime() - OFFER_START_TOLERANCE_MS)
    issues.push({
      code: 'custom',
      path: ['validFrom'],
      message: 'Start of validity cannot be in the past',
    });
  if (
    validTo &&
    validTo.getTime() <= Math.max(validFrom.getTime(), now.getTime())
  )
    issues.push({
      code: 'custom',
      path: ['validTo'],
      message: 'End of validity must be after its start',
    });
  if (issues.length)
    throw new OfferError('INVALID_VALIDITY', 'Validation failed', { issues });
  return { validFrom, validTo };
}
