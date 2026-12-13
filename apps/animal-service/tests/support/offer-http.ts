import { randomUUID } from 'node:crypto';
import mongoose, { Types, type Connection } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { startTestMongo } from '../../../../scripts/start-test-mongo.mjs';
import { pino } from 'pino';
import request from 'supertest';
import { Router } from 'express';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import sharp from 'sharp';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import {
  createIdentityVerifier,
  requireAuth,
  type Identity,
} from '@anico/auth';
import { testIdentity } from '@anico/auth/testing';
import {
  animalBreeds,
  type BreederContact,
  type InquiryRecordStatus,
  type OfferStatus,
} from '@anico/shared-schemas';
import { createApp } from '../../src/app.js';
import { gridFsFileStorage } from '../../src/files/gridfs-file-storage.js';
import { createModules } from '../../src/modules/index.js';
import { sharpPhotoResizer } from '../../src/modules/animal/infrastructure/sharp-photo-resizer.js';
import { migrateDatabase } from '../../src/database/engine.js';
import { loadMigrations } from '../../src/database/registry.js';
import { OffersRouter } from '../../src/modules/offers/http/offers-router.js';
import { mongooseOffersRepository } from '../../src/modules/offers/infrastructure/mongoose-offers-repository.js';
import { VERIFIED_BREEDERS_COLLECTION } from '../../src/modules/animal/infrastructure/verified-breeders.js';

const owner = testIdentity({ roles: ['breeder'] });
const stranger = testIdentity({ roles: ['breeder'] });
const unverified = testIdentity({ roles: ['breeder'] });
/** Cizí ověřený chovatel, který nikdy nevlastní zvíře ani nabídku. */
const bystander = testIdentity({ roles: ['breeder'] });

/** Pevný „server time“ pro testy s vstřikovaným `now`; skutečné hodiny se nepoužívají. */
const NOW = new Date('2030-06-15T12:00:00.000Z');
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);
const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Vzdálená minulost a budoucnost pro testy bez vstřikovaného času. */
const FAR_PAST = new Date('2000-01-01T00:00:00.000Z');
const FAR_FUTURE = new Date('2999-01-01T00:00:00.000Z');

const dogBreed = animalBreeds('dog')[0]!.id;
const horseBreed = animalBreeds('horse')[0]!.id;

// skutečné obrázky: služba je dekóduje do zmenšenin (JPEG větší než náhled a s EXIF, PNG s průhledností)
const PNG = await sharp({
  create: {
    width: 40,
    height: 30,
    channels: 4,
    background: { r: 200, g: 100, b: 50, alpha: 0.5 },
  },
})
  .png()
  .toBuffer();
const JPEG = await sharp({
  create: { width: 2400, height: 1600, channels: 3, background: '#3f8c5b' },
})
  .withExif({ IFD0: { Copyright: 'SENTINEL-EXIF-MAJITEL' } })
  .jpeg()
  .toBuffer();

/** Známé hodnoty zapsané do databáze; v odpovědi detailu se nikdy neobjeví (UC06-SEC-1). */
const SENTINEL = {
  reason: 'SENTINEL-DUVOD-ZAMITNUTI',
  reviewer: 'sentinel-reviewer-0001',
  createdBy: 'sentinel-created-by-0001',
  inquiryMessage: 'SENTINEL-ZPRAVA-CIZI-POPTAVKY',
  email: 'sentinel-majitel@example.test',
  givenName: 'SentinelJmeno',
  familyName: 'SentinelPrijmeni',
  photoNames: ['sentinel-fotka-prvni.png', 'sentinel-fotka-druha.jpg'],
} as const;

/** Klíče, které detail nabídky nesmí nést na žádné úrovni. */
const FORBIDDEN_KEYS = [
  'email',
  'phone',
  'contact',
  'address',
  'fileUrl',
  'documentUrl',
  'fileReference',
  'fileName',
  'file',
  'variants',
  'rejectionReason',
  'reviewedBy',
  'reviewedAt',
  'submittedBy',
  'submittedAt',
  'ownerUserId',
  'createdBy',
  'createdAt',
  'withdrawnBy',
  'withdrawnAt',
  'withdrawn',
  'inquiries',
  'documents',
  'senderBreederId',
  'profileRevision',
  'documentsRevision',
  'givenName',
  'familyName',
];

/** Pole nabídky, která v `NOW` dávají daný stav. */
const OFFER_STATE: Record<OfferStatus, Partial<StoredOfferDocument>> = {
  SCHEDULED: { validFrom: at(HOUR) },
  ACTIVE: {},
  WITHDRAWN: { withdrawn: true },
  EXPIRED: { validFrom: at(-2 * DAY), validTo: at(-HOUR) },
};

/** Supertest parser pro binární těla i chybové odpovědi (vždy `Buffer`). */
const binaryBody = (
  response: request.Response,
  done: (error: Error | null, body: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  response.on('data', (chunk: Buffer) => chunks.push(chunk));
  response.on('end', () => done(null, Buffer.concat(chunks)));
};

interface StoredOfferDocument {
  _id: Types.ObjectId;
  regionId: string;
  validFrom: Date;
  validTo: Date | null;
  message: string | null;
  createdAt: Date;
  createdBy: string;
  withdrawn: boolean;
  inquiries?: {
    _id: Types.ObjectId;
    senderBreederId: string;
    message: string;
    status: InquiryRecordStatus;
    submittedAt: Date;
    decidedAt?: Date | null;
  }[];
}

export {
  owner,
  stranger,
  unverified,
  bystander,
  NOW,
  at,
  MINUTE,
  HOUR,
  DAY,
  FAR_PAST,
  FAR_FUTURE,
  dogBreed,
  horseBreed,
  PNG,
  JPEG,
  SENTINEL,
  FORBIDDEN_KEYS,
  OFFER_STATE,
  binaryBody,
};
export type { StoredOfferDocument };

export function setupOfferHttp() {
  let mongo: MongoMemoryServer;
  let connection: Connection;
  let app: ReturnType<typeof createApp>;
  let sign: (identity: Identity) => Promise<string>;
  let verify: ReturnType<typeof createIdentityVerifier>;
  let verificationDown = false;
  let unavailableBreeder: string | undefined;
  /** Profily chovatelů „v breeder-service“; testy je mění a čtou se při každém dotazu. */
  const contactBook = new Map<string, BreederContact>();
  /** ID, na jejichž kontakt se služba zeptala (kontakt se nesmí číst před autorizací). */
  const contactLookups: string[] = [];
  let contactsDown = false;
  const contacts = {
    async find(breederId: string) {
      contactLookups.push(breederId);
      if (contactsDown) throw new Error('breeder-service unavailable');
      return contactBook.get(breederId) ?? null;
    },
  };
  const tokens = new Map<string, string>();
  const verification = {
    async isVerified(breederId: string) {
      if (verificationDown) throw new Error('projection read failed');
      if (breederId === unavailableBreeder)
        throw new Error('projection read failed for breeder');
      return breederId !== unverified.userId;
    },
  };
  const newId = () => new Types.ObjectId().toString();

  beforeAll(async () => {
    mongo = await startTestMongo(new MongoMemoryServer());
    connection = await mongoose
      .createConnection(mongo.getUri('anico_animal_offers_test'), {
        monitorCommands: true,
      })
      .asPromise();
    await migrateDatabase(connection, await loadMigrations());
    const keys = await generateKeyPair('ES256');
    const jwk = {
      ...(await exportJWK(keys.publicKey)),
      alg: 'ES256',
      kid: 'k',
    };
    verify = createIdentityVerifier({
      key: createLocalJWKSet({ keys: [jwk] }),
      issuer: 'https://auth.example.test',
      audience: 'animal-test',
    });
    sign = (identity) =>
      new SignJWT({ identity })
        .setProtectedHeader({
          alg: 'ES256',
          typ: 'anico-identity+jwt',
          kid: 'k',
        })
        .setSubject(identity.userId)
        .setIssuer('https://auth.example.test')
        .setAudience('animal-test')
        .setIssuedAt()
        .setExpirationTime('30s')
        .setJti(randomUUID())
        .sign(keys.privateKey);
    // skutečná kompozice služby s hodinami systému
    app = createApp({
      logger: pino({ level: 'silent' }),
      authenticate: requireAuth(verify),
      modules: createModules(connection, {
        logger: pino({ level: 'silent' }),
        verification,
        contacts,
      }),
      isReady: () => true,
    });
    fixed = appAt(NOW);
  });

  beforeEach(async () => {
    verificationDown = false;
    unavailableBreeder = undefined;
    contactsDown = false;
    contactBook.clear();
    contactLookups.length = 0;
    // čerstvé tokeny pro každý test: pomocníci pak vrací supertest `Test` synchronně
    for (const identity of [owner, stranger, unverified, bystander])
      tokens.set(identity.userId, await sign(identity));
    await animals().deleteMany({});
    // vyhledávání čte projekci ověřených chovatelů přímo z DB (`$lookup`); `unverified` v ní není
    await verifiedBreeders().deleteMany({});
    await verifiedBreeders().insertMany(
      [owner, stranger, bystander].map((identity) => ({
        breederId: identity.userId,
        verifiedAt: FAR_PAST,
        eventId: randomUUID(),
        projectedAt: FAR_PAST,
      })),
    );
  });

  afterAll(async () => {
    await connection?.close();
    await mongo?.stop();
  });

  const animals = () => connection.db!.collection('animals');
  const verifiedBreeders = () =>
    connection.db!.collection(VERIFIED_BREEDERS_COLLECTION);
  const auth = (identity: Identity) => ({
    'x-anico-identity': tokens.get(identity.userId)!,
  });

  /** Aplikace jen s nabídkami a pevným časem serveru (`createModules` hodiny nevstřikuje). */
  function appAt(now: Date, logger = pino({ level: 'silent' })) {
    const modules = Router();
    modules.use(
      '/',
      OffersRouter({
        repository: mongooseOffersRepository(connection),
        photos: gridFsFileStorage(connection, 'animalPhotos'),
        photoVariants: gridFsFileStorage(connection, 'animalPhotoVariants'),
        resizer: sharpPhotoResizer(),
        verification,
        contacts,
        newId,
        now: () => now,
      }),
    );
    return createApp({
      logger,
      authenticate: requireAuth(verify),
      modules,
      isReady: () => true,
    });
  }
  let fixed: ReturnType<typeof createApp>;

  async function createAnimal(
    identity = owner,
    overrides: Record<string, unknown> = {},
  ) {
    const res = await request(app)
      .post('/animals')
      .set(auth(identity))
      .send({
        name: 'Luna',
        species: 'dog',
        breedId: dogBreed,
        sex: 'female',
        ...overrides,
      })
      .expect(201);
    return res.body.id as string;
  }

  /** Raw `$push` do `animals.offers`; kolekce je typovaná jen pro toto pole. */
  const pushOffer = (animalId: string, offer: object) =>
    connection
      .db!.collection<{ offers: object[] }>('animals')
      .updateOne(
        { _id: new Types.ObjectId(animalId) },
        { $push: { offers: offer } },
      );

  /** Vloží nabídku přímo do dokumentu zvířete (výchozí: dávno platná, nestažená). */
  async function storeOffer(
    animalId: string,
    overrides: Partial<StoredOfferDocument> = {},
  ) {
    const stored: StoredOfferDocument = {
      _id: new Types.ObjectId(),
      regionId: 'praha',
      validFrom: FAR_PAST,
      validTo: null,
      message: null,
      createdAt: FAR_PAST,
      createdBy: owner.userId,
      withdrawn: false,
      ...overrides,
    };
    await pushOffer(animalId, stored);
    return stored._id.toString();
  }

  async function storedOffers(animalId: string) {
    const doc = await animals().findOne({ _id: new Types.ObjectId(animalId) });
    return (doc?.offers ?? []) as StoredOfferDocument[];
  }

  const offersInDatabase = () =>
    animals().countDocuments({ 'offers.0': { $exists: true } });

  const post = (
    target: typeof app,
    identity: Identity,
    body: Record<string, unknown>,
  ) => request(target).post('/offers').set(auth(identity)).send(body);
  const withdraw = (
    target: typeof app,
    offerId: string,
    identity: Identity = owner,
  ) => request(target).post(`/offers/${offerId}/withdraw`).set(auth(identity));
  const mine = (target: typeof app, identity: Identity = owner) =>
    request(target).get('/offers/mine').set(auth(identity));

  const storedAnimal = async (animalId: string) =>
    (await animals().findOne({ _id: new Types.ObjectId(animalId) }))!;

  /** Raw `$push` verzí dokladů; přímý zápis stačí, HTTP cesta k posouzení vyžaduje správce. */
  const putDocuments = (animalId: string, documents: object[]) =>
    connection
      .db!.collection<{ documents: object[] }>('animals')
      .updateOne(
        { _id: new Types.ObjectId(animalId) },
        { $push: { documents: { $each: documents } } },
      );

  const documentVersion = (
    documentType: 'PEDIGREE' | 'HEALTH_RESULTS' | 'BREEDING_APPROVAL',
    assessmentStatus: 'PENDING' | 'APPROVED' | 'REJECTED',
    overrides: Record<string, unknown> = {},
  ) => ({
    _id: new Types.ObjectId(),
    documentType,
    versionNumber: 1,
    previousDocumentId: null,
    isCurrent: true,
    file: {
      fileName: `sentinel-doklad-${documentType.toLowerCase()}.pdf`,
      fileReference: new Types.ObjectId().toString(),
      contentType: 'application/pdf',
      size: 8,
    },
    assessmentStatus,
    submittedAt: FAR_PAST,
    submittedBy: owner.userId,
    reviewedBy: assessmentStatus === 'PENDING' ? null : SENTINEL.reviewer,
    reviewedAt: assessmentStatus === 'PENDING' ? null : FAR_PAST,
    rejectionReason: assessmentStatus === 'REJECTED' ? SENTINEL.reason : null,
    ...overrides,
  });

  const storedInquiry = (
    senderBreederId: string,
    status: InquiryRecordStatus,
    decidedAt: Date | null = null,
  ) => ({
    _id: new Types.ObjectId(),
    senderBreederId,
    message: 'Zpráva poptávky',
    status,
    submittedAt: FAR_PAST,
    decidedAt,
  });

  /** Zvíře s fotografiemi nahranými skutečným HTTP multipartem (originál i zmenšeniny v GridFS). */
  async function createAnimalWithPhotos(
    identity: Identity,
    photos: { content: Buffer; name: string }[],
    profile: Record<string, unknown> = {},
  ) {
    const req = request(app)
      .post('/animals')
      .set(auth(identity))
      .field(
        'animal',
        JSON.stringify({
          name: 'Luna',
          species: 'dog',
          breedId: dogBreed,
          sex: 'female',
          ...profile,
        }),
      );
    for (const photo of photos)
      req.attach('photos', photo.content, {
        filename: photo.name,
        contentType: 'application/octet-stream',
      });
    return (await req.expect(201)).body.id as string;
  }
  return {
    newId,
    animals,
    verifiedBreeders,
    auth,
    appAt,
    createAnimal,
    pushOffer,
    storeOffer,
    storedOffers,
    offersInDatabase,
    post,
    withdraw,
    mine,
    storedAnimal,
    putDocuments,
    documentVersion,
    storedInquiry,
    createAnimalWithPhotos,
    contactBook,
    contactLookups,
    get app() {
      return app;
    },
    get fixed() {
      return fixed;
    },
    get connection() {
      return connection;
    },
    get sign() {
      return sign;
    },
    get tokens() {
      return tokens;
    },
    get verificationDown() {
      return verificationDown;
    },
    get unavailableBreeder() {
      return unavailableBreeder;
    },
    set verificationDown(value: typeof verificationDown) {
      verificationDown = value;
    },
    set unavailableBreeder(value: typeof unavailableBreeder) {
      unavailableBreeder = value;
    },
    set contactsDown(value: boolean) {
      contactsDown = value;
    },
  };
}
