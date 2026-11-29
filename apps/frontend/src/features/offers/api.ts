import {
  OfferDetailSchema,
  OfferListSchema,
  RegionIdSchema,
  regions,
  type OfferStatus,
  type RegionId,
} from '@anico/shared-schemas';
import {
  ANIMAL_API_BASE,
  parseAnimalFilter,
  type AnimalFilter,
} from '@/features/animals/api';
import { apiRequest } from '@/shared/lib/http';

export const OFFERS_PATH = '/nabidky';
export const offerPath = (offerId: string) => `${OFFERS_PATH}/${offerId}`;

/**
 * Nabídky mají vlastní klíč, ne pod `animalKey`: změna zvířete nemá bez důvodu
 * zneplatnit detail cizí nabídky (UC-06 čte aktuální data při každém otevření).
 */
export const offerKey = ['offers'] as const;

export const offerQuery = (offerId: string) => ({
  queryKey: [...offerKey, offerId] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    apiRequest(`${ANIMAL_API_BASE}/offers/${encodeURIComponent(offerId)}`, {
      signal,
      schema: OfferDetailSchema,
    }),
});

/** Filtr vyhledávání (UC-05): druh, plemeno a pohlaví zvířete, kraj nabídky. */
export type OfferFilter = AnimalFilter & { regionId?: RegionId };

/**
 * Filtr z adresy; neplatné nebo neúplné hodnoty se ignorují. Adresa nese filtr
 * i do detailu nabídky a zpět, proto „Zpět na nabídky“ vrátí stejné výsledky.
 */
export function parseOfferFilter(params: URLSearchParams): OfferFilter {
  const regionId = RegionIdSchema.safeParse(params.get('regionId')).data;
  return { ...parseAnimalFilter(params), ...(regionId ? { regionId } : {}) };
}

export const offerListKey = (filter: OfferFilter) =>
  [...offerKey, 'list', filter] as const;

/** Aktivní nabídky od nejnovějších; `before` je kurzor z `nextCursor` (US-05). */
export const listOffers = (
  filter: OfferFilter,
  before: string | null,
  signal: AbortSignal,
) =>
  apiRequest(
    `${ANIMAL_API_BASE}/offers?${new URLSearchParams({ ...filter, limit: '20', ...(before ? { before } : {}) })}`,
    { signal, schema: OfferListSchema },
  );

export const regionName = (regionId: RegionId) =>
  regions().find((region) => region.id === regionId)?.name ?? regionId;

export const OFFER_STATUS_LABEL: Record<OfferStatus, string> = {
  SCHEDULED: 'Naplánovaná',
  ACTIVE: 'Aktivní',
  WITHDRAWN: 'Stažená',
  EXPIRED: 'Vypršelá',
};
