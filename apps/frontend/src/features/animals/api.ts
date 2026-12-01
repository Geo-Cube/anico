import {
  AnimalDocumentsStateSchema,
  AnimalListSchema,
  AnimalSchema,
  AnimalSexSchema,
  AnimalSpeciesSchema,
  type Animal,
  type AnimalPhotoSize,
  type AnimalDocumentsState,
  type AnimalSex,
  type AnimalSpecies,
  type CreateAnimalInput,
  type UpdateAnimalInput,
  animalBreeds,
  animalSpecies,
  animalSpeciesName,
  todayInCzechia,
} from '@anico/shared-schemas';
import { z } from 'zod';
import { plural } from '@/shared/lib/format';
import { apiRequest, isApiError } from '@/shared/lib/http';

export const ANIMAL_API_BASE = '/api/animal';
const base = ANIMAL_API_BASE;
/** Prefix všech dotazů na zvířata: seznamy `[…, 'list', filtr]` i detaily `[…, id]`. */
export const animalKey = ['animals'] as const;
export const breedsQuery = (species: AnimalSpecies) => ({
  queryKey: ['animal-breeds', species],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    apiRequest(`${base}/breeds/${species}`, {
      signal,
      schema: z.object({
        species: AnimalSpeciesSchema,
        breeds: z.array(z.object({ id: z.string(), name: z.string() })),
      }),
    }),
  staleTime: Infinity,
});
export const animalQuery = (id: string) => ({
  queryKey: [...animalKey, id],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    apiRequest(`${base}/animals/${encodeURIComponent(id)}`, {
      signal,
      schema: AnimalSchema,
    }),
});

/** Filtr seznamu (WF 01); plemeno platí jen spolu se svým druhem. */
export type AnimalFilter = {
  species?: AnimalSpecies;
  breedId?: string;
  sex?: AnimalSex;
  documentsState?: AnimalDocumentsState;
  /** Přepínač Aktivní/Archivovaná: `'true'` = jen archivovaná, jinak jen aktivní. */
  archived?: 'true';
};

/** Filtr z adresy; neplatné nebo neúplné hodnoty se ignorují. */
export function parseAnimalFilter(params: URLSearchParams): AnimalFilter {
  const species = AnimalSpeciesSchema.safeParse(params.get('species')).data;
  const sex = AnimalSexSchema.safeParse(params.get('sex')).data;
  const documentsState = AnimalDocumentsStateSchema.safeParse(
    params.get('documentsState'),
  ).data;
  const breedId = params.get('breedId');
  return {
    ...(species ? { species } : {}),
    ...(species &&
    breedId &&
    animalBreeds(species).some((breed) => breed.id === breedId)
      ? { breedId }
      : {}),
    ...(sex ? { sex } : {}),
    ...(documentsState ? { documentsState } : {}),
    ...(params.get('archived') === 'true' ? { archived: 'true' as const } : {}),
  };
}

export const animalListKey = (filter: AnimalFilter) =>
  [...animalKey, 'list', filter] as const;
export const listAnimals = (
  filter: AnimalFilter,
  before: string | null,
  signal: AbortSignal,
) =>
  apiRequest(
    `${base}/animals?${new URLSearchParams({ ...filter, limit: '20', ...(before ? { before } : {}) })}`,
    { signal, schema: AnimalListSchema },
  );
export function saveAnimal(
  input: CreateAnimalInput | UpdateAnimalInput,
  files: File[],
  csrfToken: string,
  id?: string,
) {
  let body: unknown = input;
  if (files.length) {
    const data = new FormData();
    data.append('animal', JSON.stringify(input));
    for (const file of files) data.append('photos', file);
    body = data;
  }
  return apiRequest(
    `${base}/animals${id ? `/${encodeURIComponent(id)}` : ''}`,
    { method: id ? 'PATCH' : 'POST', csrfToken, body, schema: AnimalSchema },
  );
}
export const deleteAnimal = (id: string, csrfToken: string) =>
  apiRequest(`${base}/animals/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    csrfToken,
  });
/** Archivace: zvíře bude jen pro čtení, aktivní či naplánovaná nabídka se stáhne. */
export const archiveAnimal = (id: string, csrfToken: string) =>
  apiRequest(`${base}/animals/${encodeURIComponent(id)}/archive`, {
    method: 'POST',
    csrfToken,
    schema: AnimalSchema,
  });
/** Obnovení archivovaného zvířete; stažené nabídky zůstávají stažené. */
export const restoreAnimal = (id: string, csrfToken: string) =>
  apiRequest(`${base}/animals/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
    csrfToken,
    schema: AnimalSchema,
  });
const fileUrl = (path: string, photoId: string, size?: AnimalPhotoSize) =>
  `${base}/${path}/photos/${encodeURIComponent(photoId)}/file${size ? `?size=${size}` : ''}`;
/** Bez `size` originál (otevření v plné velikosti); karty a galerie berou zmenšeniny. */
export const photoUrl = (
  animalId: string,
  photoId: string,
  size?: AnimalPhotoSize,
) => fileUrl(`animals/${encodeURIComponent(animalId)}`, photoId, size);
/** Fotografie zvířete z pohledu nabídky; čte ji každý ověřený chovatel (US-06). */
export const offerPhotoUrl = (
  offerId: string,
  photoId: string,
  size: AnimalPhotoSize,
) => fileUrl(`offers/${encodeURIComponent(offerId)}`, photoId, size);
/** Český název druhu z JSON katalogu (`speciesName`). */
export const speciesLabel = (species: AnimalSpecies) =>
  animalSpeciesName(species);
export const sexLabel = (sex: AnimalSex) =>
  sex === 'male' ? 'Samec' : 'Samice';
/** Volby výběru v pořadí katalogů: `[hodnota, popisek]`. */
export const SPECIES_OPTIONS = animalSpecies().map(
  ({ id, name }) => [id, name] as const,
);
export const SEX_OPTIONS = AnimalSexSchema.options.map(
  (sex) => [sex, sexLabel(sex)] as const,
);
export const breedLabel = (animal: Pick<Animal, 'species' | 'breedId'>) =>
  animalBreeds(animal.species).find((breed) => breed.id === animal.breedId)
    ?.name ?? animal.breedId;
/** Štítek i filtr stavu dokladů (WF 01) používají stejné popisky. */
export const DOCUMENTS_STATE_LABEL: Record<AnimalDocumentsState, string> = {
  APPROVED: 'Ověřená',
  PENDING: 'K posouzení',
  REJECTED: 'Zamítnutá',
  NOT_SUBMITTED: 'Nedoložená',
};
/** Volby filtru dokladů v pořadí analýzy: `[hodnota, popisek]`. */
export const DOCUMENTS_STATE_OPTIONS = (
  ['APPROVED', 'PENDING', 'REJECTED', 'NOT_SUBMITTED'] as const
).map((state) => [state, DOCUMENTS_STATE_LABEL[state]] as const);

export const ANIMAL_HAS_OFFERS_TEXT =
  'Zvíře s existující nabídkou nelze odstranit.';

/** 409 `Animal is archived` z úprav, nabídek i dokladů. */
export const ANIMAL_ARCHIVED_CODE = 'Animal is archived';
export const ANIMAL_ARCHIVED_TEXT =
  'Zvíře je archivované a nelze ho měnit. Nejdřív ho obnovte v detailu zvířete.';

/** 403 animal-service pro chovatele, jehož účet ještě není ověřený. */
export const isUnverifiedBreeder = (error: unknown) =>
  isApiError(error) &&
  error.status === 403 &&
  error.code === 'Breeder is not verified';

/** Věk z data narození podle českého kalendáře: „8 měsíců“, „3 roky“, „5 let“. */
export function ageLabel(birthDate: string, today = todayInCzechia()) {
  const [birthYear, birthMonth, birthDay] = birthDate.split('-').map(Number);
  const [year, month, day] = today.split('-').map(Number);
  const months =
    (year! - birthYear!) * 12 +
    (month! - birthMonth!) -
    (day! < birthDay! ? 1 : 0);
  if (months < 1) return 'méně než měsíc';
  if (months < 12)
    return `${months} ${plural(months, 'měsíc', 'měsíce', 'měsíců')}`;
  const years = Math.floor(months / 12);
  return `${years} ${plural(years, 'rok', 'roky', 'let')}`;
}
