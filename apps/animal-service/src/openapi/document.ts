import { z } from 'zod';

import {
  DecideInquiryResponseSchema,
  DecideInquirySchema,
  AnimalDocumentFileSchema,
  AnimalDocumentHistorySchema,
  DocumentAnimalSchema,
  AnimalDocumentIdSchema,
  AnimalDocumentListSchema,
  AnimalDocumentSchema,
  AnimalDocumentsStateSchema,
  AnimalDocumentTypeSchema,
  AnimalIdSchema,
  AnimalListSchema,
  AnimalPhotoIdSchema,
  AnimalPhotoListSchema,
  AnimalPhotoSchema,
  AnimalPhotoSizeSchema,
  AnimalSchema,
  AnimalSexSchema,
  AnimalSpeciesSchema,
  AssessmentStatusSchema,
  CreateAnimalSchema,
  CreateInquirySchema,
  CreateOfferSchema,
  DecideAnimalDocumentSchema,
  DocumentReviewListSchema,
  DocumentReviewSchema,
  InquiryContactSchema,
  InquiryCounterpartyRoleSchema,
  InquiryUnavailableReasonSchema,
  InquiryExpiryReasonSchema,
  InquiryRecordStatusSchema,
  ReceivedInquiryDetailSchema,
  ReceivedInquiryListSchema,
  MAX_DOCUMENTS_PER_SUBMISSION,
  MAX_PHOTOS_PER_ANIMAL,
  MyOfferListSchema,
  MyOfferSchema,
  OfferDetailSchema,
  OfferIdSchema,
  OfferSchema,
  OfferListItemSchema,
  OfferListSchema,
  OfferStatusSchema,
  RegionIdSchema,
  SentInquirySchema,
  SentInquiryDetailSchema,
  SentInquiryListSchema,
  InquiryIdSchema,
  ServiceHealthResponseSchema,
  UpdateAnimalSchema,
} from '@anico/shared-schemas';
import { MAX_PHOTO_FILE_BYTES } from '../modules/animal/domain/photos.js';
import { ANIMAL_FIELD, PHOTOS_FIELD } from '../modules/animal/http/router.js';
import { MAX_DOCUMENT_FILE_BYTES } from '../modules/documents/domain/animal-documents.js';
import {
  FILE_FIELD,
  FILES_FIELD,
} from '../modules/documents/http/documents-router.js';

type JsonObject = Record<string, unknown>;

const DOCUMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
const PHOTO_TYPES = ['image/jpeg', 'image/png'];
const MAX_MIB = MAX_DOCUMENT_FILE_BYTES / 1024 / 1024;
const MAX_PHOTO_MIB = MAX_PHOTO_FILE_BYTES / 1024 / 1024;
const fileDescription = `PDF, JPEG nebo PNG (typ se ověřuje podle obsahu, ne podle přípony či hlavičky), nejvýše ${MAX_MIB} MiB.`;
const photoDescription = `JPEG nebo PNG (typ se ověřuje podle obsahu, ne podle přípony či hlavičky), nejvýše ${MAX_PHOTO_MIB} MiB na soubor. Zvíře má nejvýše ${MAX_PHOTOS_PER_ANIMAL} fotografií.`;

const ErrorSchema = z.strictObject({ error: z.string() });
const ValidationErrorSchema = z.strictObject({
  error: z.literal('Validation failed'),
  issues: z.array(
    z.looseObject({
      code: z.string(),
      path: z.array(z.union([z.string(), z.number()])),
      message: z.string(),
    }),
  ),
});
const AnimalDocumentConflictSchema = z.strictObject({
  error: z
    .enum([
      'Only a rejected document can be replaced',
      'Document version was already replaced',
      'Document already decided',
      'Document version is not current',
      'Documents changed concurrently; retry',
    ])
    .describe(
      'Důvod konfliktu. `current` (aktuální verze téže řady) chybí jen u `Documents changed concurrently; retry`.',
    ),
  current: AnimalDocumentSchema.optional(),
});
const OfferConflictSchema = z.strictObject({
  error: z
    .enum(['Animal already has an active offer', 'Offer cannot be withdrawn'])
    .describe(
      'Důvod konfliktu. `current` (blokující nebo stahovaná nabídka) chybí jen při opakovaném souběhu zápisu.',
    ),
  current: z
    .strictObject({ id: OfferIdSchema, status: OfferStatusSchema })
    .optional(),
});
const OfferNotActiveSchema = z.strictObject({
  error: z.literal('Offer is no longer active'),
  code: z.literal('OFFER_NOT_ACTIVE'),
});
/** UC-10: chyby kontaktu nesou strojový `code`. */
const InquiryContactErrorSchema = z.strictObject({
  error: z.enum([
    'Breeder is not verified',
    'Invalid inquiry id',
    'Inquiry not found',
    'Contact unavailable',
  ]),
  code: z.enum([
    'ACCOUNT_NOT_VERIFIED',
    'INVALID_INQUIRY_ID',
    'INQUIRY_NOT_FOUND',
    'CONTACT_UNAVAILABLE',
  ]),
});
const InquiryNotApprovedSchema = z.strictObject({
  error: z.literal('Inquiry is not approved'),
  code: z.literal('INQUIRY_NOT_APPROVED'),
  status: InquiryRecordStatusSchema.exclude(['APPROVED']).describe(
    'Aktuální (odvozený) stav poptávky; jiná data poptávky odpověď nenese.',
  ),
});
const SubmitAnimalDocumentsFormSchema = z.strictObject({
  documentTypes: z
    .array(AnimalDocumentTypeSchema)
    .min(1)
    .max(MAX_DOCUMENTS_PER_SUBMISSION)
    .describe(
      `Typ i-tého souboru v \`${FILES_FIELD}\` (stejné pořadí a počet). Stejný typ lze uvést vícekrát.`,
    ),
  [FILES_FIELD]: z
    .array(z.file())
    .min(1)
    .max(MAX_DOCUMENTS_PER_SUBMISSION)
    .describe(fileDescription),
});
const ReplaceAnimalDocumentFormSchema = z.strictObject({
  [FILE_FIELD]: z.file().describe(fileDescription),
});
const photosField = z
  .array(z.file())
  .max(MAX_PHOTOS_PER_ANIMAL)
  .describe(
    `${photoDescription} Pořadí určuje \`primaryUploadIndex\` i pořadí ve výsledném seznamu.`,
  );
const CreateAnimalFormSchema = z.strictObject({
  [ANIMAL_FIELD]: CreateAnimalSchema,
  [PHOTOS_FIELD]: photosField.optional(),
});
const UpdateAnimalFormSchema = z.strictObject({
  [ANIMAL_FIELD]: UpdateAnimalSchema.optional(),
  [PHOTOS_FIELD]: photosField.optional(),
});
const BreedCatalogSchema = z.strictObject({
  species: AnimalSpeciesSchema,
  breeds: z.array(z.strictObject({ id: z.string(), name: z.string() })),
});

/** Komponenty pojmenované podle exportů `@anico/shared-schemas` (bez přípony `Schema`). */
const components = [
  ['AnimalId', AnimalIdSchema],
  ['AnimalSpecies', AnimalSpeciesSchema],
  ['AnimalSex', AnimalSexSchema],
  ['AnimalPhotoId', AnimalPhotoIdSchema],
  ['AnimalPhoto', AnimalPhotoSchema],
  ['AnimalPhotoList', AnimalPhotoListSchema],
  ['Animal', AnimalSchema],
  ['AnimalList', AnimalListSchema],
  ['CreateAnimal', CreateAnimalSchema],
  ['UpdateAnimal', UpdateAnimalSchema],
  ['CreateAnimalForm', CreateAnimalFormSchema],
  ['UpdateAnimalForm', UpdateAnimalFormSchema],
  ['BreedCatalog', BreedCatalogSchema],
  ['AnimalDocumentId', AnimalDocumentIdSchema],
  ['AnimalDocumentType', AnimalDocumentTypeSchema],
  ['AssessmentStatus', AssessmentStatusSchema],
  ['AnimalDocumentsState', AnimalDocumentsStateSchema],
  ['AnimalDocumentFile', AnimalDocumentFileSchema],
  ['AnimalDocument', AnimalDocumentSchema],
  ['AnimalDocumentList', AnimalDocumentListSchema],
  ['DocumentAnimal', DocumentAnimalSchema],
  ['AnimalDocumentHistory', AnimalDocumentHistorySchema],
  ['DecideAnimalDocument', DecideAnimalDocumentSchema],
  ['DocumentReview', DocumentReviewSchema],
  ['DocumentReviewList', DocumentReviewListSchema],
  ['SubmitAnimalDocumentsForm', SubmitAnimalDocumentsFormSchema],
  ['ReplaceAnimalDocumentForm', ReplaceAnimalDocumentFormSchema],
  ['AnimalDocumentConflict', AnimalDocumentConflictSchema],
  ['RegionId', RegionIdSchema],
  ['OfferId', OfferIdSchema],
  ['OfferStatus', OfferStatusSchema],
  ['CreateOffer', CreateOfferSchema],
  ['Offer', OfferSchema],
  ['MyOffer', MyOfferSchema],
  ['MyOfferList', MyOfferListSchema],
  ['OfferListItem', OfferListItemSchema],
  ['OfferList', OfferListSchema],
  ['InquiryUnavailableReason', InquiryUnavailableReasonSchema],
  ['InquiryRecordStatus', InquiryRecordStatusSchema],
  ['InquiryExpiryReason', InquiryExpiryReasonSchema],
  ['OfferDetail', OfferDetailSchema],
  ['OfferConflict', OfferConflictSchema],
  ['CreateInquiry', CreateInquirySchema],
  ['InquiryId', InquiryIdSchema],
  ['SentInquiry', SentInquirySchema],
  ['InquiryCounterpartyRole', InquiryCounterpartyRoleSchema],
  ['InquiryContact', InquiryContactSchema],
  ['InquiryContactError', InquiryContactErrorSchema],
  ['InquiryNotApproved', InquiryNotApprovedSchema],
  ['ReceivedInquiryList', ReceivedInquiryListSchema],
  ['SentInquiryList', SentInquiryListSchema],
  ['ReceivedInquiryDetail', ReceivedInquiryDetailSchema],
  ['SentInquiryDetail', SentInquiryDetailSchema],
  ['OfferNotActive', OfferNotActiveSchema],
  ['ServiceHealthResponse', ServiceHealthResponseSchema],
  ['Error', ErrorSchema],
  ['ValidationError', ValidationErrorSchema],
  ['DecideInquiry', DecideInquirySchema],
  ['DecideInquiryResponse', DecideInquiryResponseSchema],
] as const;

type ComponentName = (typeof components)[number][0];

function componentSchemas(): Record<string, JsonObject> {
  const registry = z.registry<{ id: string }>();
  for (const [id, schema] of components) registry.add(schema, { id });
  const { schemas } = z.toJSONSchema(registry, {
    target: 'draft-2020-12',
    uri: (id) => `#/components/schemas/${id}`,
    override: ({ jsonSchema }) => {
      // `format: date-time` stačí; regex ze Zodu dokument jen znečitelní
      if (jsonSchema.format === 'date-time') delete jsonSchema.pattern;
      // multipart soubor podle OpenAPI 3.1: binární obsah, typy určuje `encoding`
      if (jsonSchema.format === 'binary') {
        delete jsonSchema.contentEncoding;
        jsonSchema.contentMediaType = 'application/octet-stream';
      }
    },
  });
  return Object.fromEntries(
    Object.entries(schemas).map(([id, schema]) => {
      const { $schema: _schema, $id: _id, ...rest } = schema as JsonObject;
      return [id, rest];
    }),
  );
}

const ref = (name: ComponentName) => ({
  $ref: `#/components/schemas/${name}`,
});
const json = (schema: JsonObject) => ({ 'application/json': { schema } });
const errorResponse = (
  description: string,
  schema: JsonObject = ref('Error'),
) => ({ description, content: json(schema) });

const responses = {
  BadRequest: errorResponse(
    'Neplatné ID, tělo nebo dotaz (`Validation failed`), případně nečitelný multipart (`{"error":"Invalid upload"}`).',
    { oneOf: [ref('ValidationError'), ref('Error')] },
  ),
  Unauthorized: errorResponse(
    'Chybí platná identita (`x-anico-identity`) – `{"error":"Authentication required"}`.',
  ),
  BreederForbidden: errorResponse(
    'Chovatel nemá ověřený účet (UC-01) – `{"error":"Breeder is not verified"}`.',
  ),
  ReviewerForbidden: errorResponse(
    'Identita nemá roli `admin` ani `owner` – `{"error":"Insufficient permissions"}`.',
  ),
  NotFound: errorResponse(
    'Zvíře, fotografie nebo doklad neexistuje, nebo patří jinému chovateli – `{"error":"Animal not found"}` / `{"error":"Photo not found"}` / `{"error":"Document not found"}`.',
  ),
  AnimalNotFound: errorResponse(
    'Zvíře neexistuje, nebo patří jinému chovateli – `{"error":"Animal not found"}`.',
  ),
  OfferNotFound: errorResponse(
    'Nabídka neexistuje, nebo patří jinému chovateli – `{"error":"Offer not found"}`.',
  ),
  OfferVisibilityNotFound: errorResponse(
    'Nabídka neexistuje, nebo ji čtenář nesmí vidět (cizí `SCHEDULED` nabídka nebo nabídka vlastníka, který není ověřený chovatel) – `{"error":"Offer not found"}`.',
  ),
  OfferNotActive: errorResponse(
    'Cizí nabídka ověřeného vlastníka skončila (`EXPIRED` nebo `WITHDRAWN`); odpověď nenese žádná data nabídky ani zvířete a poptávku nelze odeslat – `{"error":"Offer is no longer active","code":"OFFER_NOT_ACTIVE"}`.',
    ref('OfferNotActive'),
  ),
  OfferPhotoNotFound: errorResponse(
    'Nabídka neexistuje, nebo ji čtenář nesmí vidět – cizí nabídka, která není `ACTIVE`, nebo nabídka neověřeného vlastníka (`{"error":"Offer not found"}`), případně nabídnuté zvíře takovou fotografii nemá (`{"error":"Photo not found"}`).',
  ),
  InquiryNotFound: errorResponse(
    'Poptávka neexistuje nebo ji čtenář nesmí zobrazit – `{"error":"Inquiry not found"}`.',
  ),
  PayloadTooLarge: errorResponse(
    `Soubor je větší než ${MAX_MIB} MiB, nebo JSON tělo překračuje limit – \`{"error":"Payload too large"}\`. Nic se neuloží.`,
  ),
  UnsupportedMediaType: errorResponse(
    'Obsah souboru není PDF, JPEG ani PNG – `{"error":"Document must be a PDF, JPEG or PNG file"}`. Nic se neuloží.',
  ),
  PhotoUnsupportedMediaType: errorResponse(
    'Obsah fotografie není JPEG ani PNG – `{"error":"Photo must be a JPEG or PNG file"}`. Nic se neuloží.',
  ),
  VerificationUnavailable: errorResponse(
    'Stav ověření chovatele nelze zjistit (breeder-service nedostupná) – `{"error":"Breeder verification unavailable"}`.',
  ),
  InternalError: errorResponse(
    'Neočekávaná chyba – `{"error":"Internal server error"}`.',
  ),
};
const responseRef = (name: keyof typeof responses) => ({
  $ref: `#/components/responses/${name}`,
});

const animalIdParameter = {
  name: 'animalId',
  in: 'path',
  required: true,
  description: 'ID zvířete.',
  schema: ref('AnimalId'),
};
const photoIdParameter = {
  name: 'photoId',
  in: 'path',
  required: true,
  description: 'ID fotografie.',
  schema: ref('AnimalPhotoId'),
};
const inquiryIdParameter = {
  name: 'inquiryId',
  in: 'path',
  required: true,
  description: 'ID poptávky.',
  schema: ref('InquiryId'),
};
const animalBody = (jsonSchema: ComponentName, formSchema: ComponentName) => ({
  required: true,
  content: {
    ...json(ref(jsonSchema)),
    'multipart/form-data': {
      schema: ref(formSchema),
      encoding: {
        [ANIMAL_FIELD]: { contentType: 'application/json' },
        [PHOTOS_FIELD]: { contentType: PHOTO_TYPES.join(', ') },
      },
    },
  },
});
const queryParameter = (
  name: string,
  description: string,
  schema: JsonObject,
) => ({ name, in: 'query', required: false, description, schema });
const offerIdParameter = {
  name: 'offerId',
  in: 'path',
  required: true,
  description: 'ID nabídky.',
  schema: ref('OfferId'),
};
const documentIdParameter = {
  name: 'documentId',
  in: 'path',
  required: true,
  description: 'ID konkrétní verze dokladu.',
  schema: ref('AnimalDocumentId'),
};
const breederRead = {
  '400': responseRef('BadRequest'),
  '401': responseRef('Unauthorized'),
  '403': responseRef('BreederForbidden'),
  '404': responseRef('NotFound'),
  '500': responseRef('InternalError'),
  '503': responseRef('VerificationUnavailable'),
};
const readAccess =
  'Vlastník zvířete s ověřeným účtem, nebo posuzovatel (role `admin` | `owner`), který ověření ani vlastnictví nepotřebuje.';
const photoReadAccess =
  'Vlastník zvířete s ověřeným účtem, nebo posuzovatel (role `admin` | `owner`) bez ověření a vlastnictví, ale jen u zvířete s aspoň jedním dokladem (jinak 404, ADR-0009).';
const conflict = (description: string) =>
  errorResponse(description, ref('AnimalDocumentConflict'));
const offerConflict = (description: string) =>
  errorResponse(description, ref('OfferConflict'));
const noStore = {
  'Cache-Control': {
    description: 'Vždy `no-store`: odpověď nesmí zůstat v žádné cache.',
    schema: { type: 'string', const: 'no-store' },
  },
};
const contactError = (description: string, schema: JsonObject) => ({
  ...errorResponse(description, schema),
  headers: noStore,
});

/** OpenAPI 3.1 dokument animal-service (UC-02 zvířata a fotografie, UC-03 doklady) ze sdílených Zod schémat. */
export function openApiDocument(): JsonObject {
  return {
    openapi: '3.1.0',
    info: {
      title: 'AniCo animal-service – zvířata, doklady a nabídky',
      version: '0.4.0',
      description: [
        'Profily zvířat s fotografiemi (UC-02) a doklady zvířat (UC-03, ADR-0005). Chovatel spravuje jen svá zvířata; administrátor posuzuje doklady.',
        '',
        'Profil a fotografie se vytvářejí i mění jedním požadavkem a jedním zápisem: buď se uloží vše, nebo nic. Jméno je povinné, oříznuté, 1–120 znaků a nelze je vymazat při PATCH. Nevyplněné volitelné údaje (vynechané, `null`, prázdný nebo jen mezerový text) se ukládají jako `null`. Neprázdný seznam fotografií má právě jednu hlavní: zvolenou, jinak dosavadní, jinak první. Odebrání hlavní udělá hlavní první zbývající.',
        '',
        'Každá příloha zakládá samostatnou řadu verzí: `versionNumber: 1`, `previousDocumentId: null`, `PENDING`. Více řad stejného typu je povoleno i v jednom podání. Nová verze vzniká jen explicitní náhradou aktuální zamítnuté verze; původní soubor a rozhodnutí zůstávají v historii. Rozhodnout lze jen o aktuální verzi ve stavu `PENDING`; rozhodnutí je konečné.',
        '',
        'Operace chovatele vyžadují ověřený účet z breeder-service (`isVerified`), ověřuje se při každém požadavku. Cizí i neexistující zvíře je 404. Identitu doplňuje gateway do hlavičky `x-anico-identity`.',
        '',
        'Nabídky (US-04) jsou zvířecí `offers[]` ve stejném dokumentu. Stav (`SCHEDULED`, `ACTIVE`, `WITHDRAWN`, `EXPIRED`) se odvozuje z časů platnosti a stažení, neukládá se. API čas stažení nevrací. Zvíře má nejvýše jednu blokující nabídku a stažení je nevratné. Detail nabídky (UC-06) čte každý ověřený chovatel: vlastník v každém stavu, ostatní jen `ACTIVE` nabídku ověřeného vlastníka; ukončená cizí nabídka je `410 OFFER_NOT_ACTIVE` bez dat.',
        '',
        'Kontakt protistrany (UC-10) dostane jen účastník schválené (`APPROVED`) poptávky: odesílatel kontakt vlastníka nabídky, vlastník kontakt odesílatele. Kontakt je aktuální profil z breeder-service, nic se nekopíruje ani necachuje.',
      ].join('\n'),
    },
    servers: [
      {
        url: '.',
        description:
          'Relativně k umístění dokumentu (za gateway prefixem /api/animal).',
      },
    ],
    tags: [
      {
        name: 'animals',
        description: 'Profily a fotografie vlastních zvířat.',
      },
      { name: 'documents', description: 'Doklady vlastního zvířete.' },
      {
        name: 'document-review',
        description: 'Posuzování dokladů (role `admin` | `owner`).',
      },
      {
        name: 'offers',
        description:
          'Nabídky vlastních zvířat (US-04), jejich detail (UC-06), poptávky (UC-07) a kontakt po schválení poptávky (UC-10).',
      },
      { name: 'health', description: 'Stav služby (veřejné).' },
    ],
    paths: {
      '/health': {
        get: {
          tags: ['health'],
          operationId: 'getHealth',
          summary: 'Liveness',
          security: [],
          responses: {
            '200': {
              description: 'Služba běží.',
              content: json(ref('ServiceHealthResponse')),
            },
          },
        },
      },
      '/ready': {
        get: {
          tags: ['health'],
          operationId: 'getReadiness',
          summary: 'Readiness (připojení k databázi)',
          security: [],
          responses: {
            '200': {
              description: 'Služba přijímá provoz.',
              content: json(ref('ServiceHealthResponse')),
            },
            '503': errorResponse(
              'Služba není připravena – `{"error":"Service unavailable"}`.',
            ),
          },
        },
      },
      '/breeds/{species}': {
        parameters: [
          {
            name: 'species',
            in: 'path',
            required: true,
            description: 'Druh zvířete.',
            schema: ref('AnimalSpecies'),
          },
        ],
        get: {
          tags: ['animals'],
          operationId: 'listBreeds',
          summary: 'Číselník plemen druhu',
          description:
            'Stabilní ID a české názvy plemen ze sdíleného číselníku. Vyžaduje přihlášení, ne ověřený účet.',
          responses: {
            '200': {
              description: 'Plemena druhu.',
              content: json(ref('BreedCatalog')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
          },
        },
      },
      '/animals': {
        get: {
          tags: ['animals'],
          operationId: 'listAnimals',
          summary: 'Moje zvířata',
          description:
            'Jen zvířata přihlášeného ověřeného chovatele, nejnovější první. Další stránka přes `before=nextCursor`.',
          parameters: [
            queryParameter('species', 'Filtr druhu.', ref('AnimalSpecies')),
            queryParameter(
              'breedId',
              'Filtr plemene; vyžaduje odpovídající `species`.',
              { type: 'string', minLength: 1, maxLength: 160 },
            ),
            queryParameter('sex', 'Filtr pohlaví.', ref('AnimalSex')),
            queryParameter(
              'documentsState',
              'Filtr odvozeného stavu dokladů (stejný údaj jako `documentsState` zvířete).',
              ref('AnimalDocumentsState'),
            ),
            queryParameter(
              'archived',
              '`true` vrátí jen archivovaná zvířata; bez parametru (nebo `false`) jen aktivní.',
              { type: 'string', enum: ['true', 'false'] },
            ),
            queryParameter('limit', 'Velikost stránky.', {
              type: 'integer',
              minimum: 1,
              maximum: 100,
              default: 20,
            }),
            queryParameter(
              'before',
              'Kurzor `nextCursor` z předchozí stránky.',
              ref('AnimalId'),
            ),
          ],
          responses: {
            '200': {
              description: 'Stránka zvířat.',
              content: json(ref('AnimalList')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
          },
        },
        post: {
          tags: ['animals'],
          operationId: 'createAnimal',
          summary: 'Přidat zvíře',
          description: `Jen ověřený chovatel; vlastníkem je přihlášený uživatel. JSON tělo vytvoří profil bez fotografií, \`multipart/form-data\` profil (pole \`${ANIMAL_FIELD}\`, JSON) i fotografie (\`${PHOTOS_FIELD}\`) najednou. Bez \`primaryUploadIndex\` je hlavní první fotografie.`,
          requestBody: animalBody('CreateAnimal', 'CreateAnimalForm'),
          responses: {
            '201': {
              description: 'Vytvořené zvíře.',
              content: json(ref('Animal')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '413': responseRef('PayloadTooLarge'),
            '415': responseRef('PhotoUnsupportedMediaType'),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
          },
        },
      },
      '/animals/{animalId}': {
        parameters: [animalIdParameter],
        get: {
          tags: ['animals'],
          operationId: 'getAnimal',
          summary: 'Detail zvířete',
          description: 'Jen vlastník zvířete s ověřeným účtem.',
          responses: {
            '200': {
              description: 'Zvíře včetně fotografií.',
              content: json(ref('Animal')),
            },
            ...breederRead,
          },
        },
        patch: {
          tags: ['animals'],
          operationId: 'updateAnimal',
          summary: 'Upravit profil a fotografie',
          description: `Jen vlastník zvířete s ověřeným účtem. Vynechaný údaj zůstává, \`null\` nebo prázdný text ho vymaže; validuje se výsledný profil (plemeno musí patřit k druhu). \`removePhotoIds\` odebere fotografie i jejich soubory, nové fotografie (\`${PHOTOS_FIELD}\`) se přidají na konec. Hlavní fotografii zvolí \`primaryPhotoId\` nebo \`primaryUploadIndex\`. ID zvířete, vlastník, ID zachovaných fotografií i doklady se nemění.`,
          requestBody: animalBody('UpdateAnimal', 'UpdateAnimalForm'),
          responses: {
            '200': {
              description: 'Upravené zvíře.',
              content: json(ref('Animal')),
            },
            ...breederRead,
            '409': errorResponse(
              'Zvíře se opakovaně souběžně měnilo – `{"error":"Animal changed concurrently; retry"}`, nebo je archivované – `{"error":"Animal is archived"}`. Nic se neuložilo.',
            ),
            '413': responseRef('PayloadTooLarge'),
            '415': responseRef('PhotoUnsupportedMediaType'),
          },
        },
        delete: {
          tags: ['animals'],
          operationId: 'deleteAnimal',
          summary: 'Odstranit zvíře',
          description:
            'Jen vlastník zvířete s ověřeným účtem. Nevratně odstraní profil, fotografie a všechny verze dokladů včetně souborů; doklady zmizí i z fronty admina. Zvíře s jakoukoli nabídkou (i staženou nebo prošlou) odstranit nelze.',
          responses: {
            '204': { description: 'Zvíře odstraněno.' },
            ...breederRead,
            '409': errorResponse(
              'Zvíře má nabídku (i staženou nebo prošlou) – `{"error":"Animal has offers"}`. Nic se nesmazalo.',
            ),
          },
        },
      },
      '/animals/{animalId}/archive': {
        parameters: [animalIdParameter],
        post: {
          tags: ['animals'],
          operationId: 'archiveAnimal',
          summary: 'Archivovat zvíře',
          description:
            'Jen vlastník zvířete s ověřeným účtem. Jedním zápisem nastaví `active: false` a stáhne aktivní nebo naplánovanou nabídku zvířete; její nevyřízené poptávky tím vyprší. Archivované zvíře je jen pro čtení: úprava profilu a fotografií, nová nabídka, nové doklady ani doplnění zamítnutého dokladu nejsou možné (409 `Animal is archived`). Čekající doklady zůstávají k posouzení. Opakované volání vrátí zvíře beze změny.',
          responses: {
            '200': {
              description: 'Archivované zvíře.',
              content: json(ref('Animal')),
            },
            ...breederRead,
          },
        },
      },
      '/animals/{animalId}/restore': {
        parameters: [animalIdParameter],
        post: {
          tags: ['animals'],
          operationId: 'restoreAnimal',
          summary: 'Obnovit archivované zvíře',
          description:
            'Jen vlastník zvířete s ověřeným účtem. Nastaví `active: true`; stažené nabídky se neobnovují. Opakované volání vrátí zvíře beze změny.',
          responses: {
            '200': {
              description: 'Obnovené (aktivní) zvíře.',
              content: json(ref('Animal')),
            },
            ...breederRead,
          },
        },
      },
      '/animals/{animalId}/photos': {
        parameters: [animalIdParameter],
        get: {
          tags: ['animals'],
          operationId: 'listAnimalPhotos',
          summary: 'Fotografie zvířete',
          description: `${photoReadAccess} Fotografie jsou volitelné, zvíře bez nich vrací prázdný seznam. Profil zvířete posuzovateli zůstává nepřístupný. Pořadí odpovídá galerii; neprázdný seznam má právě jednu hlavní fotografii.`,
          responses: {
            '200': {
              description: 'Fotografie zvířete (může být prázdný seznam).',
              content: json(ref('AnimalPhotoList')),
            },
            ...breederRead,
          },
        },
      },
      '/animals/{animalId}/photos/{photoId}/file': {
        parameters: [animalIdParameter, photoIdParameter],
        get: {
          tags: ['animals'],
          operationId: 'getAnimalPhoto',
          summary: 'Soubor fotografie',
          description:
            'Jen vlastník zvířete s ověřeným účtem. Bez `size` originál; zmenšenina je JPEG (otočená podle EXIF, bez metadat). Fotografie nahrané před zavedením zmenšenin dostanou se `size` zmenšeninu vytvořenou z originálu, nikdy originál.',
          parameters: [
            queryParameter(
              'size',
              '`thumbnail` (delší strana nejvýše 800 px) pro karty a náhledy, `preview` (nejvýše 1920 px) pro detail.',
              { type: 'string', enum: [...AnimalPhotoSizeSchema.options] },
            ),
          ],
          responses: {
            '200': {
              description:
                'Fotografie k zobrazení (`inline`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`).',
              content: Object.fromEntries(
                PHOTO_TYPES.map((type) => [
                  type,
                  { schema: { type: 'string', contentMediaType: type } },
                ]),
              ),
            },
            ...breederRead,
          },
        },
      },
      '/animals/{animalId}/documents': {
        parameters: [animalIdParameter],
        post: {
          tags: ['documents'],
          operationId: 'submitAnimalDocuments',
          summary: 'Podat doklady',
          description: `Jen vlastník zvířete s ověřeným účtem. 1–${MAX_DOCUMENTS_PER_SUBMISSION} souborů; každý zakládá samostatný doklad \`PENDING\`, verzi 1 s \`previousDocumentId: null\`. Typ se může opakovat a existující doklady se nemění. Podání se uloží celé, nebo vůbec.`,
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: ref('SubmitAnimalDocumentsForm'),
                encoding: {
                  [FILES_FIELD]: { contentType: DOCUMENT_TYPES.join(', ') },
                },
              },
            },
          },
          responses: {
            '201': {
              description:
                'Vytvořené verze (`documents` obsahuje jen nově podané doklady).',
              content: json(ref('AnimalDocumentList')),
            },
            ...breederRead,
            '409': conflict(
              'Doklady zvířete se opakovaně souběžně měnily – `Documents changed concurrently; retry`, nebo je zvíře archivované – `Animal is archived`. Nic se neuložilo.',
            ),
            '413': responseRef('PayloadTooLarge'),
            '415': responseRef('UnsupportedMediaType'),
          },
        },
        get: {
          tags: ['documents'],
          operationId: 'listAnimalDocuments',
          summary: 'Aktuální doklady zvířete',
          description: `${readAccess} Vrací aktuální verzi každé řady a odvozený stav: \`PENDING\` > \`APPROVED\` > \`REJECTED\`, bez dokladů \`NOT_SUBMITTED\`.`,
          responses: {
            '200': {
              description: 'Aktuální verze.',
              content: json(ref('AnimalDocumentList')),
            },
            ...breederRead,
          },
        },
      },
      '/animals/{animalId}/documents/{documentId}/history': {
        parameters: [animalIdParameter, documentIdParameter],
        get: {
          tags: ['documents'],
          operationId: 'getAnimalDocumentHistory',
          summary: 'Historie verzí dokladu',
          description: `${readAccess} Všechny verze řady, do které \`documentId\` patří, nejstarší první. Posuzovatel dostane u zvířete i \`owner\` (jméno chovatele z projekce ověřených chovatelů, \`null\`, když ho projekce nezná); vlastníkovi se \`owner\` nevrací.`,
          responses: {
            '200': {
              description: 'Verze řady.',
              content: json(ref('AnimalDocumentHistory')),
            },
            ...breederRead,
          },
        },
      },
      '/animals/{animalId}/documents/{documentId}/file': {
        parameters: [animalIdParameter, documentIdParameter],
        get: {
          tags: ['documents'],
          operationId: 'downloadAnimalDocument',
          summary: 'Stáhnout soubor verze',
          description: `${readAccess} Libovolná verze včetně historické, pod uloženým očištěným názvem.`,
          responses: {
            '200': {
              description:
                'Soubor ke stažení (`attachment`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`).',
              headers: {
                'Content-Disposition': {
                  description:
                    '`attachment; filename="<ASCII>"; filename*=UTF-8\'\'<uložený název>`',
                  schema: { type: 'string' },
                },
                'Content-Length': { schema: { type: 'integer', minimum: 1 } },
              },
              content: Object.fromEntries(
                DOCUMENT_TYPES.map((type) => [
                  type,
                  { schema: { type: 'string', contentMediaType: type } },
                ]),
              ),
            },
            ...breederRead,
          },
        },
      },
      '/animals/{animalId}/documents/{documentId}/versions': {
        parameters: [animalIdParameter, documentIdParameter],
        post: {
          tags: ['documents'],
          operationId: 'replaceRejectedAnimalDocument',
          summary: 'Nová verze zamítnutého dokladu',
          description:
            'Jen vlastník zvířete s ověřeným účtem a jen nad aktuální verzí ve stavu `REJECTED`. Každou verzi lze nahradit jen jednou; druhý pokus vrátí 409 s aktuální verzí. Typ a zvíře se přebírají, původní soubor i rozhodnutí zůstávají.',
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: ref('ReplaceAnimalDocumentForm'),
                encoding: {
                  [FILE_FIELD]: { contentType: DOCUMENT_TYPES.join(', ') },
                },
              },
            },
          },
          responses: {
            '201': {
              description: 'Nová aktuální verze `PENDING`.',
              content: json(ref('AnimalDocument')),
            },
            ...breederRead,
            '409': conflict(
              '`Only a rejected document can be replaced`, `Document version was already replaced`, `Documents changed concurrently; retry`, nebo `Animal is archived` (archivované zvíře).',
            ),
            '413': responseRef('PayloadTooLarge'),
            '415': responseRef('UnsupportedMediaType'),
          },
        },
      },
      '/animals/{animalId}/documents/{documentId}/decision': {
        parameters: [animalIdParameter, documentIdParameter],
        post: {
          tags: ['document-review'],
          operationId: 'decideAnimalDocument',
          summary: 'Posoudit doklad',
          description:
            'Vyžaduje roli `admin` nebo `owner`. Rozhodnout lze jen aktuální verzi `PENDING` (atomicky); `REJECTED` vyžaduje `rejectionReason`. Rozhodnutí je konečné, druhý administrátor dostane 409 s uloženým výsledkem.',
          requestBody: {
            required: true,
            content: json(ref('DecideAnimalDocument')),
          },
          responses: {
            '200': {
              description: 'Rozhodnutá verze.',
              content: json(ref('AnimalDocument')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('ReviewerForbidden'),
            '404': responseRef('NotFound'),
            '409': conflict(
              '`Document already decided`, nebo `Document version is not current` (mezitím podána novější verze).',
            ),
            '413': errorResponse(
              'Tělo přesahuje limit – `{"error":"Payload too large"}`.',
            ),
            '500': responseRef('InternalError'),
          },
        },
      },
      '/document-reviews': {
        get: {
          tags: ['document-review'],
          operationId: 'listDocumentReviews',
          summary: 'Fronta dokladů k posouzení',
          description:
            'Vyžaduje roli `admin` nebo `owner`. Jen aktuální verze `PENDING`, nejdéle čekající první, nejvýše 500 položek, včetně údajů o zvířeti a jména chovatele (`animal.owner`, `null`, když ho projekce ověřených chovatelů nezná).',
          responses: {
            '200': {
              description: 'Doklady k posouzení.',
              content: json(ref('DocumentReviewList')),
            },
            '401': responseRef('Unauthorized'),
            '403': responseRef('ReviewerForbidden'),
            '500': responseRef('InternalError'),
          },
        },
      },
      '/offers': {
        get: {
          tags: ['offers'],
          operationId: 'listActiveOffers',
          summary: 'Vyhledat aktivní nabídky',
          description:
            'Ověřený chovatel (US-05). Vrací pouze aktivní nabídky (`ACTIVE` k okamžiku požadavku) vlastníků, kteří jsou ověření chovatelé (projekce `verifiedBreeders`, filtr v databázi před stránkováním), s volitelným filtrováním podle druhu, plemene (vyžaduje odpovídající `species`), kraje a pohlaví. Stránkování přes kurzor `before=nextCursor`.',
          parameters: [
            queryParameter('species', 'Filtr druhu.', ref('AnimalSpecies')),
            queryParameter(
              'breedId',
              'Filtr plemene; vyžaduje odpovídající `species`.',
              { type: 'string', minLength: 1, maxLength: 160 },
            ),
            queryParameter('regionId', 'Filtr kraje ČR.', ref('RegionId')),
            queryParameter('sex', 'Filtr pohlaví.', ref('AnimalSex')),
            queryParameter('limit', 'Velikost stránky.', {
              type: 'integer',
              minimum: 1,
              maximum: 100,
              default: 20,
            }),
            queryParameter(
              'before',
              'Kurzor `nextCursor` z předchozí stránky.',
              ref('OfferId'),
            ),
          ],
          responses: {
            '200': {
              description: 'Stránka aktivních nabídek.',
              content: json(ref('OfferList')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
          },
        },
        post: {
          tags: ['offers'],
          operationId: 'createOffer',
          summary: 'Vytvořit nabídku',
          description:
            'Vlastník zvířete s ověřeným účtem. Zvíře smí mít nejvýše jednu blokující (`SCHEDULED` nebo `ACTIVE`) nabídku; kontrola a zápis jsou jedna atomická operace. Chybějící `validFrom` znamená „ihned“ (počátek v minulosti je přijat jen s tolerancí 1 minuty), chybějící nebo `null` `validTo` „bez omezení“; `validTo` musí být po `validFrom`. Zpráva se ořízne, prázdná je `null`. Vlastník, stav ani audit se z těla nepřebírají.',
          requestBody: {
            required: true,
            content: json(ref('CreateOffer')),
          },
          responses: {
            '201': {
              description: 'Vytvořená nabídka (bez hlavičky `Location`).',
              content: json(ref('Offer')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '404': responseRef('AnimalNotFound'),
            '409': offerConflict(
              '`Animal already has an active offer` – `current` je blokující nabídka (chybí jen při opakovaném souběhu zápisu); `Animal is archived` – zvíře je archivované (bez `current`).',
            ),
            '413': errorResponse(
              'Tělo přesahuje limit – `{"error":"Payload too large"}`.',
            ),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
            '507': errorResponse(
              'Historie nabídek zvířete dosáhla limitu velikosti – `{"error":"Animal offer history is full"}`.',
            ),
          },
        },
      },
      '/offers/mine': {
        get: {
          tags: ['offers'],
          operationId: 'listMyOffers',
          summary: 'Moje nabídky',
          description:
            'Všechny nabídky přihlášeného chovatele s ověřeným účtem včetně stažených a vypršelých. `SCHEDULED` a `ACTIVE` jsou nahoře, uvnitř skupiny nejnovější první. Stav se odvozuje z časů a stažení k okamžiku požadavku. `nextCursor` je zatím vždy `null`.',
          responses: {
            '200': {
              description: 'Nabídky chovatele.',
              content: json(ref('MyOfferList')),
            },
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
          },
        },
      },
      '/inquiries/received': {
        get: {
          tags: ['offers'],
          operationId: 'listReceivedInquiries',
          summary: 'Přijaté poptávky',
          description:
            'Stránkovaný seznam poptávek k nabídkám přihlášeného ověřeného chovatele; řadí se od nejnovějších. `pendingCount` zahrnuje všechny čekající poptávky bez ohledu na stránku. Odesílatele označuje pouze boolean `senderVerified`; jméno, stanici ani kontakty nevrací. Zpráva není součástí seznamové projekce. Vypršení a jeho důvod se odvozují ze stavu nabídky bez zápisu.',
          parameters: [
            queryParameter('limit', 'Velikost stránky (1–100, výchozí 20).', {
              type: 'integer',
              minimum: 1,
              maximum: 100,
              default: 20,
            }),
            queryParameter(
              'before',
              'Kurzor `nextCursor` z předchozí stránky.',
              { type: 'string' },
            ),
          ],
          responses: {
            '200': {
              description: 'Přijaté poptávky.',
              content: json(ref('ReceivedInquiryList')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
          },
        },
      },
      '/inquiries/sent': {
        get: {
          tags: ['offers'],
          operationId: 'listSentInquiries',
          summary: 'Odeslané poptávky',
          description:
            'Stránkovaný seznam poptávek přihlášeného ověřeného chovatele. PENDING jsou nahoře, ostatní od nejnovějších. Rozdělení na čekající a ostatní určuje první stránka a kurzor na ně odkazuje (platí 1 hodinu), takže vypršení, stažení ani rozhodnutí během procházení poptávku mezi stránkami nepřesune ani nezopakuje; zobrazený stav odpovídá času požadavku. Vypršený kurzor vrací `409`, seznam se pak načte znovu od první stránky. Řazení a omezení stránky probíhá v databázi. Zpráva není součástí seznamové projekce. Vypršení a jeho důvod se odvozují ze stavu nabídky bez zápisu.',
          parameters: [
            queryParameter('limit', 'Velikost stránky (1–100, výchozí 20).', {
              type: 'integer',
              minimum: 1,
              maximum: 100,
              default: 20,
            }),
            queryParameter(
              'before',
              'Kurzor `nextCursor` z předchozí stránky.',
              { type: 'string' },
            ),
          ],
          responses: {
            '200': {
              description: 'Odeslané poptávky.',
              content: json(ref('SentInquiryList')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '409': errorResponse(
              'Kurzor vypršel nebo nepatří přihlášenému chovateli – `{"error":"Inquiry list cursor expired; reload the first page"}`. Seznam se načte znovu bez `before`.',
            ),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
          },
        },
      },
      '/inquiries/received/{inquiryId}': {
        parameters: [inquiryIdParameter],
        get: {
          tags: ['offers'],
          operationId: 'getReceivedInquiry',
          summary: 'Detail přijaté poptávky',
          description:
            'Detail dostupný pouze vlastníkovi nabídky. Odesílatel je popsán jen hodnotou `senderVerified`; osobní údaje ani kontakty se nevrací. Čtení stav nemění.',
          responses: {
            '200': {
              description: 'Detail přijaté poptávky.',
              content: json(ref('ReceivedInquiryDetail')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '404': responseRef('InquiryNotFound'),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
          },
        },
      },
      '/inquiries/sent/{inquiryId}': {
        parameters: [inquiryIdParameter],
        get: {
          tags: ['offers'],
          operationId: 'getSentInquiryDetail',
          summary: 'Detail odeslané poptávky',
          description:
            'Detail dostupný pouze odesílateli. Obsahuje aktuální údaje zvířete a nabídky, nikoli kontakty protistrany. Čtení stav nemění.',
          responses: {
            '200': {
              description: 'Detail odeslané poptávky.',
              content: json(ref('SentInquiryDetail')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '404': responseRef('InquiryNotFound'),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
          },
        },
      },
      '/offers/{offerId}': {
        parameters: [offerIdParameter],
        get: {
          tags: ['offers'],
          operationId: 'getOfferDetail',
          summary: 'Detail nabídky',
          description:
            'Ověřený chovatel (UC-06). Vlastník vidí svou nabídku v každém stavu, ostatní jen `ACTIVE` nabídku ověřeného vlastníka. Cizí ukončená (`EXPIRED`, `WITHDRAWN`) nabídka ověřeného vlastníka vrací `410` s kódem `OFFER_NOT_ACTIVE` bez dat nabídky i zvířete; cizí `SCHEDULED` nabídka a nabídka neověřeného vlastníka jsou `404` stejně jako neexistující nabídka. Údaje zvířete jsou aktuální (ne snapshot) včetně čipu a čísla průkazu původu. `verification` říká, zda má zvíře alespoň jednu aktuální schválenou verzi dokladu, a uvádí jejich typy; soubory dokladů, poptávky, vlastník ani kontakty se nevracejí. Fotografie nesou jen `id` a `isPrimary` v pořadí zvířete; URL skládá klient jako `/offers/{offerId}/photos/{photoId}/file` (s `?size=thumbnail|preview`). `canSendInquiry` je pravda u cizí nabídky, ke které čtenář nemá `PENDING` poptávku; jinak `inquiryUnavailableReason` říká proč (priorita `OWN_OFFER`, `INQUIRY_PENDING`).',
          responses: {
            '200': {
              description: 'Detail nabídky.',
              content: json(ref('OfferDetail')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '404': responseRef('OfferVisibilityNotFound'),
            '410': responseRef('OfferNotActive'),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
          },
        },
      },
      '/offers/{offerId}/photos/{photoId}/file': {
        parameters: [offerIdParameter, photoIdParameter],
        get: {
          tags: ['offers'],
          operationId: 'getOfferPhotoFile',
          summary: 'Soubor fotografie nabídky',
          description:
            'Ověřený chovatel; viditelnost se ověřuje při každém požadavku: vlastník vždy, ostatní jen u `ACTIVE` nabídky ověřeného vlastníka (fotografie ukončené cizí nabídky jsou `404`, ne `410`). Vždy JPEG zmenšenina bez metadat (EXIF, poloha GPS), bez `size` `preview`; originál ani jeho rozlišení se nevrací (vlastník ho čte přes `GET /animals/{animalId}/photos/{photoId}/file`). Název souboru v `Content-Disposition` je neutrální (`{photoId}.jpg`), původní název vlastníka se neprozrazuje.',
          parameters: [
            queryParameter(
              'size',
              '`thumbnail` (delší strana nejvýše 800 px) pro karty a náhledy, `preview` (nejvýše 1920 px, výchozí) pro detail.',
              { type: 'string', enum: [...AnimalPhotoSizeSchema.options] },
            ),
          ],
          responses: {
            '200': {
              description:
                'Fotografie k zobrazení (`inline`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`).',
              content: {
                'image/jpeg': {
                  schema: { type: 'string', contentMediaType: 'image/jpeg' },
                },
              },
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '404': responseRef('OfferPhotoNotFound'),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
          },
        },
      },
      '/offers/{offerId}/withdraw': {
        parameters: [offerIdParameter],
        post: {
          tags: ['offers'],
          operationId: 'withdrawOffer',
          summary: 'Stáhnout nabídku',
          description:
            'Jen vlastník s ověřeným účtem a jen nad blokující (`SCHEDULED` nebo `ACTIVE`) nabídkou; stažení je jeden atomický zápis a je nevratné. Tělo se nečte.',
          responses: {
            '200': {
              description:
                'Stažená nabídka (`WITHDRAWN`, `canWithdraw: false`).',
              content: json(ref('Offer')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '404': responseRef('OfferNotFound'),
            '409': offerConflict(
              '`Offer cannot be withdrawn` – nabídka je už `WITHDRAWN` nebo `EXPIRED`; `current` nese její stav.',
            ),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
          },
        },
      },
      '/offers/{offerId}/inquiries': {
        parameters: [offerIdParameter],
        post: {
          tags: ['offers'],
          operationId: 'submitInquiry',
          summary: 'Odeslat poptávku',
          description:
            'Ověřený chovatel odešle povinnou zprávu k aktivní cizí nabídce. Odesílatel se bere z přihlášení, vlastní nabídku nelze použít a stejný odesílatel nesmí mít k nabídce současně druhou PENDING poptávku. Kontrola a atomický zápis proběhnou společně. Odeslání kontakty nezpřístupní.',
          requestBody: {
            required: true,
            content: json(ref('CreateInquiry')),
          },
          responses: {
            '201': {
              description: 'Poptávka vytvořená ve stavu PENDING.',
              content: json(ref('SentInquiry')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '404': responseRef('OfferNotFound'),
            '409': errorResponse(
              'Nabídka již není aktivní nebo odesílatel už má PENDING poptávku.',
            ),
            '413': errorResponse(
              'Tělo přesahuje limit – `{"error":"Payload too large"}`.',
            ),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
            '507': errorResponse(
              'Historie nabídek zvířete dosáhla limitu velikosti – `{"error":"Animal offer history is full"}`.',
            ),
          },
        },
      },

      '/offers/{offerId}/inquiries/{inquiryId}/decision': {
        parameters: [
          offerIdParameter,
          {
            name: 'inquiryId',
            in: 'path',
            required: true,
            description: 'ID poptávky.',
            schema: { $ref: '#/components/schemas/InquiryId' },
          },
        ],
        patch: {
          tags: ['offers'],
          operationId: 'decideInquiry',
          summary: 'Rozhodnout o poptávce',
          description:
            'Vlastník aktivní nabídky s ověřeným účtem schválí (`APPROVED`, s povinným souhlasem `consent: true`) nebo zamítne (`REJECTED`) doručenou `PENDING` poptávku. Rozhodnutí je nevratné.',
          requestBody: {
            required: true,
            content: json(ref('DecideInquiry')),
          },
          responses: {
            '200': {
              description: 'Poptávka s uloženým rozhodnutím.',
              content: json(ref('DecideInquiryResponse')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '404': responseRef('OfferNotFound'),
            '409': errorResponse('O poptávce již bylo rozhodnuto.'),
            '410': responseRef('OfferNotActive'),
            '413': errorResponse(
              'Tělo přesahuje limit – `{"error":"Payload too large"}`.',
            ),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
          },
        },
      },

      '/offers/{offerId}/inquiries/{inquiryId}': {
        parameters: [offerIdParameter, inquiryIdParameter],
        get: {
          tags: ['offers'],
          operationId: 'getSentInquiry',
          summary: 'Odeslaná poptávka (pro odesílatele)',
          description:
            'Ověřený chovatel načte potvrzení své odeslané poptávky (UC-07), i po ukončení nabídky. Jen odesílatel; cizí i neexistující poptávka je `404`. Stav je odvozený: `PENDING` poptávka stažené nebo vypršelé nabídky je `EXPIRED`. Po rozhodnutí použije odesílatel `GET /inquiries/sent/{inquiryId}`.',
          responses: {
            '200': {
              description:
                'Odeslaná poptávka s nabídkou (jméno zvířete, kraj).',
              content: json(ref('SentInquiry')),
            },
            '400': responseRef('BadRequest'),
            '401': responseRef('Unauthorized'),
            '403': responseRef('BreederForbidden'),
            '404': responseRef('InquiryNotFound'),
            '409': errorResponse(
              'Poptávka již byla rozhodnuta; pro zobrazení výsledku použijte `GET /inquiries/sent/{inquiryId}`.',
            ),
            '500': responseRef('InternalError'),
            '503': responseRef('VerificationUnavailable'),
          },
        },
      },
      '/inquiries/{inquiryId}/contact': {
        parameters: [inquiryIdParameter],
        get: {
          tags: ['offers'],
          operationId: 'getInquiryContact',
          summary: 'Kontakt protistrany schválené poptávky',
          description:
            'Účastník schválené poptávky (UC-10) dostane kontakt protistrany: odesílatel kontakt vlastníka nabídky (`role: OFFER_OWNER`), vlastník zvířete kontakt odesílatele (`role: REQUESTER`). Kontrola v pořadí 401 → 403 neověřený účet → 400 neplatné ID → 404 (poptávka neexistuje, nebo čtenář není účastník; obě odpovědi jsou totožné) → 409 neschválená poptávka (jen aktuální stav). Kontakt se čte při každém požadavku z aktuálního profilu v breeder-service; stav nabídky se nefiltruje, kontakt funguje i po ukončení nabídky nebo archivaci zvířete. Odpověď obsahuje jen jméno, příjmení, e-mail a název stanice; ID protistrany, číslo stanice, telefon ani adresu ne. Každá odpověď včetně 401 a 500 má `Cache-Control: no-store`. Operace nic nezapisuje.',
          responses: {
            '200': {
              description: 'Kontakt protistrany schválené poptávky.',
              headers: noStore,
              content: json(ref('InquiryContact')),
            },
            '400': contactError(
              'Neplatné ID poptávky – `{"error":"Invalid inquiry id","code":"INVALID_INQUIRY_ID"}`.',
              ref('InquiryContactError'),
            ),
            '401': responseRef('Unauthorized'),
            '403': contactError(
              'Účet čtenáře není ověřený – `{"error":"Breeder is not verified","code":"ACCOUNT_NOT_VERIFIED"}`.',
              ref('InquiryContactError'),
            ),
            '404': contactError(
              'Poptávka neexistuje, nebo čtenář není její odesílatel ani vlastník zvířete; odpověď je v obou případech stejná – `{"error":"Inquiry not found","code":"INQUIRY_NOT_FOUND"}`.',
              ref('InquiryContactError'),
            ),
            '409': contactError(
              'Poptávka není schválená (`PENDING`, `REJECTED` nebo `EXPIRED`) – `{"error":"Inquiry is not approved","code":"INQUIRY_NOT_APPROVED","status":"PENDING"}`.',
              ref('InquiryNotApproved'),
            ),
            '500': responseRef('InternalError'),
            '503': contactError(
              'Ověření čtenáře nelze zjistit (`{"error":"Breeder verification unavailable"}`), nebo breeder-service kontakt nevrátila (`{"error":"Contact unavailable","code":"CONTACT_UNAVAILABLE"}`).',
              { oneOf: [ref('Error'), ref('InquiryContactError')] },
            ),
          },
        },
      },
    },
    components: {
      schemas: componentSchemas(),
      responses,
      securitySchemes: {
        identity: {
          type: 'apiKey',
          in: 'header',
          name: 'x-anico-identity',
          description:
            'Krátkodobý podepsaný token identity. Doplňuje ho gateway, v lokálním vývoji vývojový most; klient ho nikdy nevkládá.',
        },
      },
    },
    security: [{ identity: [] }],
  };
}
