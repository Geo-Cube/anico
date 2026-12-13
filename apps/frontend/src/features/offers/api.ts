import {
  AnimalListSchema,
  MAX_OFFER_MESSAGE_LENGTH,
  MyOfferListSchema,
  OfferDetailSchema,
  OfferListSchema,
  OfferSchema,
  OfferStatusSchema,
  RegionIdSchema,
  regions,
  type Animal,
  type AnimalList,
  type CreateOfferInput,
  type Offer,
  type OfferStatus,
  type RegionId,
} from '@anico/shared-schemas';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import {
  ANIMAL_API_BASE,
  ANIMAL_ARCHIVED_CODE,
  ANIMAL_ARCHIVED_TEXT,
  animalKey,
  isUnverifiedBreeder,
  parseAnimalFilter,
  type AnimalFilter,
} from '@/features/animals/api';
import { apiErrorText } from '@/shared/lib/error-text';
import { formatDateTime } from '@/shared/lib/format';
import { apiRequest, conflictCurrent, isApiError } from '@/shared/lib/http';

export const OFFERS_PATH = '/nabidky';
export const offerPath = (offerId: string) => `${OFFERS_PATH}/${offerId}`;
export const MY_OFFERS_PATH = '/moje-nabidky';
/** Formulář nové nabídky s výběrem vlastního zvířete (US-04). */
export const NEW_OFFER_PATH = `${MY_OFFERS_PATH}/nova`;
/** Formulář nové nabídky s předvybraným zvířetem (vstup z detailu zvířete). */
export const newOfferPath = (animalId: string) =>
  `${NEW_OFFER_PATH}?${new URLSearchParams({ animalId })}`;

/** Cizí nabídka skončila (410 `OFFER_NOT_ACTIVE`): server nevrátil žádná její data. */
export const isOfferNotActive = (error: unknown) =>
  isApiError(error) && error.status === 410;

const OWN_ANIMALS_PAGE = '100';

/**
 * Všechna vlastní zvířata pro výběr v nové nabídce: stránky seznamu zvířat po sobě, dokud
 * server vrací kurzor. Pod `animalKey`, takže změna zvířete výběr zneplatní.
 */
export const ownAnimalsQuery = {
  queryKey: [...animalKey, 'all'] as const,
  queryFn: async ({ signal }: { signal: AbortSignal }) => {
    const items: Animal[] = [];
    let before: string | null = null;
    do {
      const page: AnimalList = await apiRequest(
        `${ANIMAL_API_BASE}/animals?${new URLSearchParams({ limit: OWN_ANIMALS_PAGE, ...(before ? { before } : {}) })}`,
        { signal, schema: AnimalListSchema },
      );
      items.push(...page.items);
      before = page.nextCursor;
    } while (before);
    return items;
  },
};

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
  EXPIRED: 'Platnost skončila',
};

/** Naplánovaná nebo aktivní nabídka brání další nabídce téhož zvířete a lze ji stáhnout. */
export const isBlockingOffer = (status: OfferStatus) =>
  status === 'SCHEDULED' || status === 'ACTIVE';

/** Moje nabídky ve všech stavech; aktivní a naplánované první (US-04). */
export const myOffersQuery = {
  queryKey: [...offerKey, 'mine'] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    apiRequest(`${ANIMAL_API_BASE}/offers/mine`, {
      signal,
      schema: MyOfferListSchema,
    }),
};

/** History state po zveřejnění: jen ID nabídky, obsah potvrzení je v `createdOfferQuery`. */
export type CreatedOfferState = { createdOfferId: string };

export const createdOfferIdOf = (state: unknown) =>
  state &&
  typeof state === 'object' &&
  'createdOfferId' in state &&
  typeof state.createdOfferId === 'string'
    ? state.createdOfferId
    : null;

export type CreatedOffer = { animalName: string; offer: Offer };

/**
 * Potvrzení zveřejnění (US-04) jako u odeslané poptávky (`sentInquiryQuery`): data jen
 * v cache pod ID přihlášeného uživatele, kterou `discardUserData` při změně relace smaže.
 * Jiný účet ve stejném prohlížeči potvrzení nenajde, ani když se vrátí v historii.
 * Mimo `offerKey`, aby ho invalidace nabídek nepřepsala na `null`.
 */
export const createdOfferQuery = (userId: string, offerId: string) =>
  queryOptions({
    queryKey: ['offer-confirmations', userId, offerId] as const,
    // Nic se nenačítá: bez odpovědi uložené při zveřejnění potvrzení není.
    queryFn: (): CreatedOffer | null => null,
    staleTime: Infinity,
    gcTime: Infinity,
  });

export const createdOfferText = ({ animalName, offer }: CreatedOffer) =>
  offer.status === 'SCHEDULED'
    ? `Nabídka zvířete ${animalName} je naplánovaná od ${formatDateTime(offer.validFrom)}.`
    : `Nabídka zvířete ${animalName} byla zveřejněna.`;

/** Vytvoření nabídky; vlastníka určuje server ze session a zvířete, nikdy tělo. */
export const createOffer = (input: CreateOfferInput, csrfToken: string) =>
  apiRequest(`${ANIMAL_API_BASE}/offers`, {
    method: 'POST',
    csrfToken,
    body: input,
    schema: OfferSchema,
  });

export const withdrawOffer = (offerId: string, csrfToken: string) =>
  apiRequest(
    `${ANIMAL_API_BASE}/offers/${encodeURIComponent(offerId)}/withdraw`,
    { method: 'POST', csrfToken, schema: OfferSchema },
  );

/** Stav uložené nabídky v těle 409 (`current`). */
const CurrentOfferSchema = z.object({
  id: z.string(),
  status: OfferStatusSchema,
});

export type OfferFormField =
  'animalId' | 'regionId' | 'validFrom' | 'validTo' | 'message';

export const OFFER_FIELD_TEXT: Record<OfferFormField, string> = {
  animalId: 'Vyberte zvíře.',
  regionId: 'Vyberte kraj.',
  validFrom: 'Začátek platnosti nesmí být v minulosti.',
  validTo: 'Konec platnosti musí být po začátku platnosti i po současném čase.',
  message: `Zpráva může mít nejvýše ${MAX_OFFER_MESSAGE_LENGTH} znaků.`,
};

/**
 * Neúspěšné vytvoření: chyby u polí (400 s `issues`), už existující blokující
 * nabídka (409, odkaz na ni), nebo obecná hláška nad formulářem.
 */
export type CreateOfferOutcome =
  | { kind: 'fields'; fields: OfferFormField[] }
  | { kind: 'conflict'; offerId: string | null; status: OfferStatus | null }
  | { kind: 'form'; text: string };

const issueFields = (issues: unknown): OfferFormField[] => {
  if (!Array.isArray(issues)) return [];
  const fields = issues.flatMap((issue: unknown) => {
    if (!issue || typeof issue !== 'object' || !('path' in issue)) return [];
    const [key] = Array.isArray(issue.path) ? issue.path : [];
    return typeof key === 'string' && Object.hasOwn(OFFER_FIELD_TEXT, key)
      ? [key as OfferFormField]
      : [];
  });
  return [...new Set(fields)];
};

export function createOfferOutcome(error: unknown): CreateOfferOutcome {
  if (isApiError(error) && error.code === ANIMAL_ARCHIVED_CODE)
    return { kind: 'form', text: ANIMAL_ARCHIVED_TEXT };
  const conflict = conflictCurrent(error, CurrentOfferSchema);
  if (conflict)
    return {
      kind: 'conflict',
      offerId: conflict.current?.id ?? null,
      status: conflict.current?.status ?? null,
    };
  if (isApiError(error) && error.status === 400) {
    const fields = issueFields(error.issues);
    if (fields.length) return { kind: 'fields', fields };
  }
  return {
    kind: 'form',
    text: apiErrorText(error, {
      codes: {
        'Breeder verification unavailable':
          'Ověření chovatelského účtu je dočasně nedostupné. Zkuste to později.',
      },
      statuses: {
        400: 'Údaje nabídky nejsou platné. Zkontrolujte formulář.',
        403: isUnverifiedBreeder(error)
          ? 'Nejdřív musí být ověřen váš chovatelský účet. Nabídku zatím nelze zveřejnit.'
          : 'K této operaci nemáte oprávnění.',
        404: 'Zvíře nebylo nalezeno, nebo k němu nemáte přístup.',
      },
      fallback:
        'Nabídku se nepodařilo zveřejnit. Služba je dočasně nedostupná, zkuste to znovu.',
    }),
  };
}

export const withdrawErrorText = (error: unknown) => {
  const conflict = conflictCurrent(error, CurrentOfferSchema);
  if (conflict)
    return conflict.current
      ? `Nabídku už nelze stáhnout. Stav: ${OFFER_STATUS_LABEL[conflict.current.status]}.`
      : 'Nabídku už nelze stáhnout.';
  return apiErrorText(error, {
    statuses: {
      403: 'K této operaci nemáte oprávnění.',
      404: 'Nabídka nebyla nalezena, nebo k ní nemáte přístup.',
    },
    fallback:
      'Nabídku se nepodařilo stáhnout. Služba je dočasně nedostupná, zkuste to znovu.',
  });
};
