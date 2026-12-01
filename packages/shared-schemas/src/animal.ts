import { z } from 'zod';
import dogs from '@anico/shared-schemas/catalogs/dog-breeds.json' with { type: 'json' };
import horses from '@anico/shared-schemas/catalogs/horse-breeds.json' with { type: 'json' };

/**
 * Katalogy plemen v pořadí výběru druhu v UI. Jsou jediným zdrojem povolených druhů
 * (`species`, ukládá se), jejich českých názvů (`speciesName`) i plemen. Nový druh =
 * nový JSON katalog a jeho import zde.
 */
const speciesCatalogs = [dogs, horses];
const speciesIds = speciesCatalogs.map((catalog) => catalog.species) as [
  string,
  ...string[],
];
const catalogOf = new Map(
  speciesCatalogs.map((catalog) => [catalog.species, catalog]),
);
const breedIdsOf = new Map(
  speciesCatalogs.map((catalog) => [
    catalog.species,
    new Set(catalog.breeds.map((breed) => breed.id)),
  ]),
);

/** Druh zvířete z katalogů `catalogs/*-breeds.json` (pole `species`). */
export const AnimalSpeciesSchema = z.enum(speciesIds);
/** Pohlaví je podle Products povinné: samec, nebo samice (UC-02/1). */
export const AnimalSexSchema = z.enum(['male', 'female']);
export const AnimalIdSchema = z.string().regex(/^[a-f0-9]{24}$/i);
export const AnimalPhotoIdSchema = z.string().regex(/^[a-f0-9]{24}$/i);
/** Nejvýše tolik fotografií smí mít jedno zvíře (limit určuje implementace, anico-domain §6/7). */
export const MAX_PHOTOS_PER_ANIMAL = 10;
/**
 * Zmenšeniny fotografie (JPEG): `thumbnail` pro karty a náhledy (delší strana nejvýše
 * 800 px), `preview` pro hlavní zobrazení v detailu (nejvýše 1920 px). Bez velikosti originál.
 */
export const AnimalPhotoSizeSchema = z.enum(['thumbnail', 'preview']);
export type AnimalPhotoSize = z.infer<typeof AnimalPhotoSizeSchema>;
export const ANIMAL_PHOTO_MAX_EDGE: Record<AnimalPhotoSize, number> = {
  thumbnail: 800,
  preview: 1920,
};
export type AnimalSpecies = z.infer<typeof AnimalSpeciesSchema>;

/** Druhy v pořadí katalogů s českým názvem (`speciesName`) pro výběr a popisky v UI. */
export function animalSpecies(): readonly {
  id: AnimalSpecies;
  name: string;
}[] {
  return speciesCatalogs.map(({ species, speciesName }) => ({
    id: species,
    name: speciesName,
  }));
}

/** Český název druhu z katalogu; neznámá hodnota se zobrazí beze změny. */
export function animalSpeciesName(species: AnimalSpecies): string {
  return catalogOf.get(species)?.speciesName ?? species;
}
export type AnimalSex = z.infer<typeof AnimalSexSchema>;

/** Odvozený „stav dokladů“ zvířete (UC-03/7); neukládá se. Je i na kartě zvířete (WF 01). */
export const AnimalDocumentsStateSchema = z.enum([
  'NOT_SUBMITTED',
  'PENDING',
  'APPROVED',
  'REJECTED',
]);
export type AnimalDocumentsState = z.infer<typeof AnimalDocumentsStateSchema>;
export function animalBreeds(
  species: AnimalSpecies,
): readonly { id: string; name: string }[] {
  return catalogOf.get(species)?.breeds ?? [];
}
function matchingBreed(value: { species: AnimalSpecies; breedId: string }) {
  return breedIdsOf.get(value.species)?.has(value.breedId) ?? false;
}
const breedOfSpecies = {
  path: ['breedId'],
  message: 'Breed does not belong to the selected species',
};

const BreedIdSchema = z.string().min(1).max(160);
const text = (max: number) => z.string().trim().min(1).max(max);
const czechDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Prague',
});
/**
 * Dnešní kalendářní den v Česku (`YYYY-MM-DD`). „Datum narození ≤ dnes“ se posuzuje podle
 * českého data, ne UTC, aby se po půlnoci neodmítalo dnešní datum; prohlížeč i server
 * tak rozhodnou stejně bez ohledu na své časové pásmo.
 */
export const todayInCzechia = () => czechDate.format(new Date());
/** Hodnoty volitelných údajů profilu; prázdné se neukládají jako text, ale jako `null`. */
const optionalValues = {
  birthDate: z.iso
    .date()
    .refine(
      (value) => value <= todayInCzechia(),
      'Birth date cannot be in the future',
    ),
  coatColor: text(60),
  weightKg: z.number().positive().max(2000),
  city: text(120),
  pedigreeNumber: text(60),
  // celý zápis včetně mezer a úvodních nul (anico-domain §4), proto bez trim
  microchipNumber: z.string().min(1).max(64),
  description: text(2000),
};

/** Prázdný nebo jen z mezer složený údaj znamená „nevyplněno“ a ukládá se jako `null` (UC-02/1). */
function blankAsNull<T extends z.ZodType>(schema: T) {
  return z
    .preprocess(
      (value) =>
        typeof value === 'string' && value.trim() === '' ? null : value,
      schema.nullable(),
    )
    .optional();
}
const optionalInput = {
  birthDate: blankAsNull(optionalValues.birthDate),
  coatColor: blankAsNull(optionalValues.coatColor),
  weightKg: blankAsNull(optionalValues.weightKg),
  city: blankAsNull(optionalValues.city),
  pedigreeNumber: blankAsNull(optionalValues.pedigreeNumber),
  microchipNumber: blankAsNull(optionalValues.microchipNumber),
  description: blankAsNull(optionalValues.description),
};
const requiredInput = {
  name: text(120),
  species: AnimalSpeciesSchema,
  breedId: BreedIdSchema,
  sex: AnimalSexSchema,
};
/** Index hlavní fotografie v pořadí nahraných souborů `photos`. */
const PrimaryUploadIndexSchema = z
  .number()
  .int()
  .min(0)
  .max(MAX_PHOTOS_PER_ANIMAL - 1);

/** Celý profil zvířete (bez fotografií); validuje se i výsledný stav po úpravě. */
export const AnimalProfileSchema = z
  .strictObject({ ...optionalInput, ...requiredInput })
  .refine(matchingBreed, breedOfSpecies);

/** Nové zvíře; bez `primaryUploadIndex` je hlavní první nahraná fotografie (UC-02/3). */
export const CreateAnimalSchema = z
  .strictObject({
    ...optionalInput,
    ...requiredInput,
    primaryUploadIndex: PrimaryUploadIndexSchema.optional(),
  })
  .refine(matchingBreed, breedOfSpecies);

/**
 * Úprava profilu a fotografií v jednom zápisu. Vynechané pole zůstává, `null` nebo prázdný
 * text vymaže pouze volitelný údaj; jméno je vždy povinné. Nové fotografie se přidávají za zachované v pořadí nahrání.
 */
export const UpdateAnimalSchema = z
  .strictObject({
    ...optionalInput,
    name: text(120).optional(),
    species: AnimalSpeciesSchema.optional(),
    breedId: BreedIdSchema.optional(),
    sex: AnimalSexSchema.optional(),
    removePhotoIds: z
      .array(AnimalPhotoIdSchema)
      .max(MAX_PHOTOS_PER_ANIMAL)
      .refine(
        (photoIds) =>
          new Set(photoIds.map((id) => id.toLowerCase())).size ===
          photoIds.length,
        'Each photo may be removed only once',
      )
      .optional(),
    primaryPhotoId: AnimalPhotoIdSchema.optional(),
    primaryUploadIndex: PrimaryUploadIndexSchema.optional(),
  })
  .refine(
    (value) =>
      value.primaryPhotoId === undefined ||
      value.primaryUploadIndex === undefined,
    {
      path: ['primaryPhotoId'],
      message: 'Choose either an existing or an uploaded primary photo',
    },
  )
  .refine(
    (value) =>
      !value.species ||
      !value.breedId ||
      matchingBreed({ species: value.species, breedId: value.breedId }),
    breedOfSpecies,
  );

export const AnimalPhotoSchema = z.strictObject({
  id: AnimalPhotoIdSchema,
  fileName: z.string().min(1).max(150),
  contentType: z.enum(['image/jpeg', 'image/png']),
  size: z.number().int().min(1),
  isPrimary: z.boolean(),
});
const animalPhotos = z
  .array(AnimalPhotoSchema)
  .max(MAX_PHOTOS_PER_ANIMAL)
  .refine(
    (photos) =>
      photos.length === 0 ||
      photos.filter((photo) => photo.isPrimary).length === 1,
    'A non-empty photo list has exactly one primary photo',
  );

export const AnimalSchema = z
  .strictObject({
    id: AnimalIdSchema,
    ownerUserId: z.uuid(),
    name: text(120),
    species: AnimalSpeciesSchema,
    breedId: BreedIdSchema,
    sex: AnimalSexSchema,
    birthDate: optionalValues.birthDate.nullable(),
    coatColor: optionalValues.coatColor.nullable(),
    weightKg: optionalValues.weightKg.nullable(),
    city: optionalValues.city.nullable(),
    pedigreeNumber: optionalValues.pedigreeNumber.nullable(),
    microchipNumber: optionalValues.microchipNumber.nullable(),
    description: optionalValues.description.nullable(),
    photos: animalPhotos,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    documentsState: AnimalDocumentsStateSchema,
    /** `false` = archivované zvíře, jen pro čtení (žádné úpravy, nabídky ani doklady). */
    active: z.boolean(),
  })
  .refine(matchingBreed, breedOfSpecies);
export const ListAnimalsQuerySchema = z
  .strictObject({
    species: AnimalSpeciesSchema.optional(),
    breedId: BreedIdSchema.optional(),
    sex: AnimalSexSchema.optional(),
    /** Stejný odvozený údaj jako štítek `documentsState` (UC-03/7). */
    documentsState: AnimalDocumentsStateSchema.optional(),
    /** `true` vrátí jen archivovaná zvířata; bez parametru (nebo `false`) jen aktivní. */
    archived: z.enum(['true', 'false']).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    before: AnimalIdSchema.optional(),
  })
  .refine(
    (value) =>
      !value.breedId ||
      (!!value.species &&
        matchingBreed({ species: value.species, breedId: value.breedId })),
    {
      path: ['breedId'],
      message: 'A breed filter requires its matching species',
    },
  );
export const AnimalListSchema = z.strictObject({
  items: z.array(AnimalSchema),
  nextCursor: AnimalIdSchema.nullable(),
});
/** Fotografie zvířete v pořadí galerie (vlastník, nebo posuzovatel dokladů). */
export const AnimalPhotoListSchema = z.strictObject({ items: animalPhotos });
export type AnimalProfile = z.infer<typeof AnimalProfileSchema>;
export type CreateAnimalInput = z.infer<typeof CreateAnimalSchema>;
export type UpdateAnimalInput = z.infer<typeof UpdateAnimalSchema>;
export type AnimalPhoto = z.infer<typeof AnimalPhotoSchema>;
export type AnimalPhotoList = z.infer<typeof AnimalPhotoListSchema>;
export type Animal = z.infer<typeof AnimalSchema>;
export type ListAnimalsQuery = z.infer<typeof ListAnimalsQuerySchema>;
export type AnimalList = z.infer<typeof AnimalListSchema>;
