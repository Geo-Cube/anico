import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { type Identity } from '@anico/auth';
import { testIdentity } from '@anico/auth/testing';
import {
  MyOfferListSchema,
  OfferDetailSchema,
  type OfferStatus,
} from '@anico/shared-schemas';
import {
  setupOfferHttp,
  owner,
  stranger,
  unverified,
  bystander,
  at,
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
} from '../support/offer-http.js';

describe('US-06 HTTP s MongoDB', () => {
  const fixture = setupOfferHttp();
  const {
    animals,
    auth,
    appAt,
    createAnimal,
    storeOffer,
    mine,
    storedAnimal,
    putDocuments,
    documentVersion,
    storedInquiry,
    createAnimalWithPhotos,
  } = fixture;

  describe('UC06 GET /offers/:offerId', () => {
    const detailOf = (
      offerId: string,
      identity: Identity = stranger,
      target: typeof fixture.app = fixture.fixed,
    ) => request(target).get(`/offers/${offerId}`).set(auth(identity));
    const missingOfferId = 'c'.repeat(24);

    /** Úplný profil zvířete se všemi volitelnými údaji; čip se zapisuje beze změny (bez ořezu). */
    const fullProfile = {
      birthDate: '2022-03-01',
      coatColor: 'šedá',
      weightKg: 24.5,
      city: 'Brno',
      pedigreeNumber: 'CMKU/123',
      microchipNumber: '  000123  ',
      description: 'Klidná fena',
    };

    it('UC06-VIS-2/DAT-1/DAT-3 shows a foreign reader the complete current data of an ACTIVE offer', async () => {
      const animalId = await createAnimal(owner, fullProfile);
      const offerId = await storeOffer(animalId, {
        regionId: 'jihomoravsky',
        message: 'Krytí na jaře',
        validFrom: at(-DAY),
        validTo: FAR_FUTURE,
      });

      const res = await detailOf(offerId).expect(200);

      const body = OfferDetailSchema.parse(res.body);
      expect(body).toStrictEqual({
        id: offerId,
        animalId,
        regionId: 'jihomoravsky',
        validFrom: at(-DAY).toISOString(),
        validTo: FAR_FUTURE.toISOString(),
        message: 'Krytí na jaře',
        status: 'ACTIVE',
        animal: {
          name: 'Luna',
          species: 'dog',
          breedId: dogBreed,
          sex: 'female',
          ...fullProfile,
          photos: [],
        },
        verification: { verified: false, documentTypes: [] },
        canSendInquiry: true,
        inquiryUnavailableReason: null,
      });
      expect(body.animal.microchipNumber).toBe('  000123  ');
    });

    it('UC06-DAT-1 reflects a later profile change (no snapshot)', async () => {
      const animalId = await createAnimal(owner);
      const offerId = await storeOffer(animalId);
      expect((await detailOf(offerId).expect(200)).body.animal.name).toBe(
        'Luna',
      );

      await request(fixture.app)
        .patch(`/animals/${animalId}`)
        .set(auth(owner))
        .send({ name: 'Nova', city: 'Ostrava' })
        .expect(200);

      const after = await detailOf(offerId).expect(200);
      expect(after.body.animal).toMatchObject({
        name: 'Nova',
        city: 'Ostrava',
      });
    });

    it('UC06-DAT-2 returns null (not missing) for unfilled fields, validTo and message, and [] with verified false without photos and documents', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId, {
        validTo: null,
        message: null,
      });

      const res = await detailOf(offerId).expect(200);

      OfferDetailSchema.parse(res.body);
      expect(res.body).toStrictEqual({
        id: offerId,
        animalId,
        regionId: 'praha',
        validFrom: FAR_PAST.toISOString(),
        validTo: null,
        message: null,
        status: 'ACTIVE',
        animal: {
          name: 'Luna',
          species: 'dog',
          breedId: dogBreed,
          sex: 'female',
          birthDate: null,
          coatColor: null,
          weightKg: null,
          city: null,
          pedigreeNumber: null,
          microchipNumber: null,
          description: null,
          photos: [],
        },
        verification: { verified: false, documentTypes: [] },
        canSendInquiry: true,
        inquiryUnavailableReason: null,
      });
    });

    it('UC06-DAT-1 works for a horse', async () => {
      const animalId = await createAnimal(owner, {
        species: 'horse',
        breedId: horseBreed,
        sex: 'male',
      });
      const offerId = await storeOffer(animalId);
      const res = await detailOf(offerId).expect(200);
      expect(OfferDetailSchema.parse(res.body).animal).toMatchObject({
        species: 'horse',
        breedId: horseBreed,
        sex: 'male',
      });
    });

    it('UC06-VIS-3 hides a SCHEDULED offer from a foreign reader with the same 404 as a nonexistent offer', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId, OFFER_STATE.SCHEDULED);

      const hidden = await detailOf(offerId).expect(404);
      const missing = await detailOf(missingOfferId).expect(404);

      expect(hidden.body).toEqual(missing.body);
      expect(hidden.body).toMatchObject({ error: 'Offer not found' });
      expect(hidden.text).toBe(missing.text);
    });

    it.each(['WITHDRAWN', 'EXPIRED'] as const)(
      'UC06-VIS-3 answers a foreign reader of a %s offer 410 OFFER_NOT_ACTIVE without offer data',
      async (status) => {
        const animalId = await createAnimal();
        const offerId = await storeOffer(animalId, OFFER_STATE[status]);

        const res = await detailOf(offerId).expect(410);

        expect(res.body).toStrictEqual({
          error: 'Offer is no longer active',
          code: 'OFFER_NOT_ACTIVE',
        });
      },
    );

    it.each(['SCHEDULED', 'ACTIVE', 'WITHDRAWN', 'EXPIRED'] as const)(
      'hides a %s offer of an unverified owner from a foreign reader with 404',
      async (status) => {
        const animalId = await createAnimal();
        const offerId = await storeOffer(animalId, OFFER_STATE[status]);
        // HTTP vytvoření neověřenému chovateli neprojde; vlastník se mění přímo v DB
        await animals().updateOne(
          { _id: new Types.ObjectId(animalId) },
          { $set: { ownerUserId: unverified.userId } },
        );

        const hidden = await detailOf(offerId).expect(404);
        const missing = await detailOf(missingOfferId).expect(404);
        expect(hidden.body).toEqual(missing.body);
      },
    );

    it('answers 503 for a foreign offer when the owner verification cannot be read', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      fixture.unavailableBreeder = owner.userId;
      const res = await detailOf(offerId).expect(503);
      expect(res.body).toMatchObject({
        error: 'Breeder verification unavailable',
      });
      fixture.unavailableBreeder = undefined;
      fixture.verificationDown = true;
      await detailOf(offerId).expect(503);
    });

    it('UC06-NF-1 answers 404 Offer not found for an unused valid id', async () => {
      const res = await detailOf(missingOfferId).expect(404);
      expect(res.body).toMatchObject({ error: 'Offer not found' });
    });

    it.each(['SCHEDULED', 'ACTIVE', 'WITHDRAWN', 'EXPIRED'] as const)(
      'UC06-VIS-1/INQ-1 shows the owner their %s offer with OWN_OFFER',
      async (status) => {
        const animalId = await createAnimal();
        const offerId = await storeOffer(animalId, OFFER_STATE[status]);

        const res = await detailOf(offerId, owner).expect(200);

        expect(OfferDetailSchema.parse(res.body)).toMatchObject({
          id: offerId,
          status,
          canSendInquiry: false,
          inquiryUnavailableReason: 'OWN_OFFER',
        });
      },
    );

    it('UC06-VIS derives the status from the injected time', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId, {
        validFrom: at(HOUR),
        validTo: at(2 * HOUR),
      });
      const statusAt = async (now: Date) =>
        (await detailOf(offerId, owner, appAt(now))).body.status;
      expect(await statusAt(at(HOUR - 1))).toBe('SCHEDULED');
      expect(await statusAt(at(HOUR))).toBe('ACTIVE');
      expect(await statusAt(at(2 * HOUR))).toBe('EXPIRED');
      expect(
        (await detailOf(offerId, stranger, appAt(at(HOUR - 1)))).status,
      ).toBe(404);
      expect((await detailOf(offerId, stranger, appAt(at(HOUR)))).status).toBe(
        200,
      );
      expect(
        (await detailOf(offerId, stranger, appAt(at(2 * HOUR)))).status,
      ).toBe(410);
    });

    it('UC06-VAL-1 accepts an upper-case id and returns it normalised', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      const res = await request(fixture.fixed)
        .get(`/offers/${offerId.toUpperCase()}`)
        .set(auth(stranger))
        .expect(200);
      expect(res.body.id).toBe(offerId);
    });

    it.each(['xyz', 'g'.repeat(24), 'a'.repeat(23), 'a'.repeat(25)])(
      'UC06-VAL-1 rejects the id %j with 400 before the breeder guard',
      async (badId) => {
        const res = await detailOf(badId, stranger).expect(400);
        expect(res.body).toMatchObject({ error: 'Validation failed' });
        await detailOf(badId, unverified).expect(400);
      },
    );

    it('UC06-ACC-1 answers 401 without identity, also with forged x-user-* headers', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      await request(fixture.fixed).get(`/offers/${offerId}`).expect(401);
      await request(fixture.fixed)
        .get(`/offers/${offerId}`)
        .set({ 'x-user-id': stranger.userId, 'x-user-roles': 'breeder' })
        .expect(401);
    });

    it('UC06-ACC-2 answers 403 for an unverified breeder and 503 when verification cannot be read', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      await detailOf(offerId, unverified).expect(403);
      fixture.verificationDown = true;
      await detailOf(offerId, stranger).expect(503);
      await detailOf(offerId, owner).expect(503);
    });

    it('UC06-INQ-4/8 turns canSendInquiry to INQUIRY_PENDING after the reader sends an inquiry, while others still can', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      expect((await detailOf(offerId).expect(200)).body).toMatchObject({
        canSendInquiry: true,
        inquiryUnavailableReason: null,
      });

      await request(fixture.fixed)
        .post(`/offers/${offerId}/inquiries`)
        .set(auth(stranger))
        .send({ message: 'Zajímá mě krytí' })
        .expect(201);

      expect(
        (await detailOf(offerId, stranger).expect(200)).body,
      ).toMatchObject({
        canSendInquiry: false,
        inquiryUnavailableReason: 'INQUIRY_PENDING',
      });
      expect(
        (await detailOf(offerId, bystander).expect(200)).body,
      ).toMatchObject({
        canSendInquiry: true,
        inquiryUnavailableReason: null,
      });
      expect((await detailOf(offerId, owner).expect(200)).body).toMatchObject({
        canSendInquiry: false,
        inquiryUnavailableReason: 'OWN_OFFER',
      });
    });

    it('UC06-INQ-4 ignores a pending inquiry of another sender', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId, {
        inquiries: [
          storedInquiry(bystander.userId, 'PENDING'),
          storedInquiry(owner.userId, 'PENDING'),
        ],
      });
      expect(
        (await detailOf(offerId, stranger).expect(200)).body,
      ).toMatchObject({
        canSendInquiry: true,
        inquiryUnavailableReason: null,
      });
      expect(
        (await detailOf(offerId, bystander).expect(200)).body,
      ).toMatchObject({
        canSendInquiry: false,
        inquiryUnavailableReason: 'INQUIRY_PENDING',
      });
    });

    it('UC06-INQ-5 is not blocked by an EXPIRED inquiry of the reader (written directly)', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId, {
        inquiries: [storedInquiry(stranger.userId, 'EXPIRED')],
      });
      expect(
        (await detailOf(offerId, stranger).expect(200)).body,
      ).toMatchObject({
        canSendInquiry: true,
        inquiryUnavailableReason: null,
      });
    });

    it('UC06-VER-1 lists only the types of current APPROVED documents, in catalog order', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      await putDocuments(animalId, [
        documentVersion('BREEDING_APPROVAL', 'APPROVED'),
        documentVersion('HEALTH_RESULTS', 'REJECTED'),
        documentVersion('HEALTH_RESULTS', 'APPROVED', { isCurrent: false }),
        documentVersion('PEDIGREE', 'PENDING'),
        documentVersion('PEDIGREE', 'APPROVED'),
        documentVersion('PEDIGREE', 'APPROVED'),
      ]);

      const res = await detailOf(offerId).expect(200);

      expect(OfferDetailSchema.parse(res.body).verification).toStrictEqual({
        verified: true,
        documentTypes: ['PEDIGREE', 'BREEDING_APPROVAL'],
      });
    });

    it('UC06-VER-1 is not verified with only PENDING, REJECTED or superseded documents', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      await putDocuments(animalId, [
        documentVersion('PEDIGREE', 'PENDING'),
        documentVersion('HEALTH_RESULTS', 'REJECTED'),
        documentVersion('BREEDING_APPROVAL', 'APPROVED', { isCurrent: false }),
      ]);
      const res = await detailOf(offerId).expect(200);
      expect(res.body.verification).toStrictEqual({
        verified: false,
        documentTypes: [],
      });
    });

    it('UC06-PHO-1 lists photos in stored order as { id, isPrimary } with exactly one primary', async () => {
      const animalId = await createAnimalWithPhotos(
        owner,
        [
          { content: PNG, name: 'prvni.png' },
          { content: JPEG, name: 'druha.jpg' },
          { content: PNG, name: 'treti.png' },
        ],
        { primaryUploadIndex: 1 },
      );
      const offerId = await storeOffer(animalId);
      const stored = (await storedAnimal(animalId)).photos as {
        _id: Types.ObjectId;
        isPrimary: boolean;
      }[];

      const res = await detailOf(offerId).expect(200);

      const photos = OfferDetailSchema.parse(res.body).animal.photos;
      expect(photos).toStrictEqual(
        stored.map((photo) => ({
          id: photo._id.toString(),
          isPrimary: photo.isPrimary,
        })),
      );
      expect(photos.map((photo) => photo.isPrimary)).toEqual([
        false,
        true,
        false,
      ]);
      for (const photo of photos)
        expect(Object.keys(photo)).toEqual(['id', 'isPrimary']);
    });

    it.each([
      ['a foreign reader', 'stranger', 'ACTIVE'],
      ['the owner', 'owner', 'ACTIVE'],
      ['the owner of a withdrawn offer', 'owner', 'WITHDRAWN'],
    ] as const)(
      'UC06-SEC-1 never exposes sensitive stored data to %s',
      async (_label, reader, status) => {
        const contactOwner = testIdentity({
          roles: ['breeder'],
          givenName: SENTINEL.givenName,
          familyName: SENTINEL.familyName,
          email: SENTINEL.email,
        });
        fixture.tokens.set(
          contactOwner.userId,
          await fixture.sign(contactOwner),
        );
        const animalId = await createAnimalWithPhotos(
          contactOwner,
          [
            { content: PNG, name: SENTINEL.photoNames[0] },
            { content: JPEG, name: SENTINEL.photoNames[1] },
          ],
          fullProfile,
        );
        await putDocuments(animalId, [
          documentVersion('PEDIGREE', 'APPROVED'),
          documentVersion('HEALTH_RESULTS', 'REJECTED'),
          documentVersion('BREEDING_APPROVAL', 'PENDING'),
        ]);
        const offerId = await storeOffer(animalId, {
          ...OFFER_STATE[status],
          createdBy: SENTINEL.createdBy,
          inquiries: [
            {
              ...storedInquiry(bystander.userId, 'PENDING'),
              message: SENTINEL.inquiryMessage,
            },
          ],
        });
        const doc = await storedAnimal(animalId);
        const stored = doc.photos as {
          file: { fileName: string; fileReference: string };
          variants: Record<string, { fileReference: string }>;
        }[];
        const documents = doc.documents as {
          file: { fileName: string; fileReference: string };
        }[];
        const forbiddenValues = [
          SENTINEL.reason,
          SENTINEL.reviewer,
          SENTINEL.createdBy,
          SENTINEL.inquiryMessage,
          SENTINEL.email,
          SENTINEL.givenName,
          SENTINEL.familyName,
          ...SENTINEL.photoNames,
          contactOwner.userId,
          bystander.userId,
          ...stored.flatMap((photo) => [
            photo.file.fileName,
            photo.file.fileReference,
            ...Object.values(photo.variants).map((v) => v.fileReference),
          ]),
          ...documents.flatMap((document) => [
            document.file.fileName,
            document.file.fileReference,
          ]),
        ];
        // zvolené názvy skutečně skončily v databázi (a nejsou jen konstantou testu)
        expect(stored.map((photo) => photo.file.fileName)).toEqual([
          ...SENTINEL.photoNames,
        ]);

        const res = await detailOf(
          offerId,
          reader === 'owner' ? contactOwner : stranger,
        ).expect(200);

        OfferDetailSchema.parse(res.body);
        const json = JSON.stringify(res.body);
        for (const value of forbiddenValues) expect(json).not.toContain(value);
        for (const key of FORBIDDEN_KEYS)
          expect(json, `key ${key}`).not.toContain(`"${key}":`);
        expect(Object.keys(res.body).sort()).toEqual(
          [
            'id',
            'animalId',
            'regionId',
            'validFrom',
            'validTo',
            'message',
            'status',
            'animal',
            'verification',
            'canSendInquiry',
            'inquiryUnavailableReason',
          ].sort(),
        );
        expect(res.body.verification).toStrictEqual({
          verified: true,
          documentTypes: ['PEDIGREE'],
        });
        expect(res.body.animal.photos).toHaveLength(2);
      },
    );

    it('UC06-DB-1/DB-2 reads animals with exactly one inclusive find regardless of photos, documents and inquiries', async () => {
      const animalId = await createAnimalWithPhotos(
        owner,
        [
          { content: PNG, name: 'a.png' },
          { content: JPEG, name: 'b.jpg' },
          { content: PNG, name: 'c.png' },
        ],
        fullProfile,
      );
      await putDocuments(animalId, [
        documentVersion('PEDIGREE', 'APPROVED'),
        documentVersion('HEALTH_RESULTS', 'APPROVED'),
        documentVersion('BREEDING_APPROVAL', 'REJECTED'),
      ]);
      const offerId = await storeOffer(animalId, {
        inquiries: [
          storedInquiry(bystander.userId, 'PENDING'),
          storedInquiry(owner.userId, 'EXPIRED'),
          storedInquiry(stranger.userId, 'EXPIRED'),
        ],
      });
      await storeOffer(animalId, { ...OFFER_STATE.WITHDRAWN });
      const other = await createAnimal(owner);
      await storeOffer(other);

      const commands: {
        name: string;
        collection: unknown;
        command: Record<string, unknown>;
      }[] = [];
      const client = fixture.connection.getClient();
      const listener = (event: {
        commandName: string;
        command: Record<string, unknown>;
      }) =>
        commands.push({
          name: event.commandName,
          collection: event.command[event.commandName],
          command: event.command,
        });
      client.on('commandStarted', listener);
      let res;
      try {
        res = await detailOf(offerId, stranger).expect(200);
      } finally {
        client.off('commandStarted', listener);
      }

      const body = OfferDetailSchema.parse(res.body);
      expect(body.animal.photos).toHaveLength(3);
      expect(body.verification.documentTypes).toEqual([
        'PEDIGREE',
        'HEALTH_RESULTS',
      ]);
      const reads = ['find', 'aggregate', 'count', 'distinct', 'getMore'];
      const animalReads = commands.filter(
        (c) => reads.includes(c.name) && c.collection === 'animals',
      );
      expect(
        animalReads.map(({ name, collection }) => ({ name, collection })),
      ).toEqual([{ name: 'find', collection: 'animals' }]);

      const projection = animalReads[0]!.command.projection as Record<
        string,
        unknown
      >;
      expect(projection).toBeDefined();
      for (const [path, value] of Object.entries(projection))
        expect(
          value === 1 ||
            value === true ||
            (typeof value === 'object' && value !== null),
          `projection ${path}`,
        ).toBe(true);
      const projected = JSON.stringify(projection);
      for (const unwanted of [
        'fileReference',
        'variants',
        'documents.file',
        'photos.file',
        'rejectionReason',
        'reviewedBy',
        'submittedBy',
        'profileRevision',
        'documentsRevision',
      ])
        expect(projected).not.toContain(unwanted);
      expect(animalReads[0]!.command.filter).toEqual({
        'offers._id': expect.anything(),
      });
    });

    it('UC06-API-2 keeps GET /offers/mine ahead of the :offerId route', async () => {
      const animalId = await createAnimal();
      await storeOffer(animalId);
      const res = await mine(fixture.fixed).expect(200);
      expect(MyOfferListSchema.parse(res.body).items).toHaveLength(1);
    });
  });

  describe('UC06 GET /offers/:offerId/photos/:photoId/file', () => {
    const fileOf = (
      offerId: string,
      photoId: string,
      identity: Identity = stranger,
      query: Record<string, string> = {},
    ) =>
      request(fixture.fixed)
        .get(`/offers/${offerId}/photos/${photoId}/file`)
        .query(query)
        .set(auth(identity))
        .buffer(true)
        .parse(binaryBody);
    const missingId = 'c'.repeat(24);

    /** Zvíře s PNG a velkým JPEG a jeho nabídka ve zvoleném stavu. */
    async function offerWithPhotos(
      status: OfferStatus = 'ACTIVE',
      identity: Identity = owner,
    ) {
      const animalId = await createAnimalWithPhotos(identity, [
        { content: PNG, name: SENTINEL.photoNames[0] },
        { content: JPEG, name: SENTINEL.photoNames[1] },
      ]);
      const offerId = await storeOffer(animalId, {
        ...OFFER_STATE[status],
        createdBy: identity.userId,
      });
      const photos = (await storedAnimal(animalId)).photos as {
        _id: Types.ObjectId;
      }[];
      return {
        animalId,
        offerId,
        pngId: photos[0]!._id.toString(),
        jpegId: photos[1]!._id.toString(),
      };
    }

    it('UC06-FIL-1/3 serves a foreign reader only metadata-free JPEG variants of an ACTIVE offer, never the original', async () => {
      const { offerId, pngId, jpegId } = await offerWithPhotos();
      expect((await sharp(JPEG).metadata()).exif).toBeDefined();

      for (const [query, edge] of [
        [{}, 1920],
        [{ size: 'thumbnail' }, 800],
        [{ size: 'preview' }, 1920],
      ] as const) {
        const res = await fileOf(offerId, jpegId, stranger, query).expect(200);
        expect(res.headers['content-type']).toBe('image/jpeg');
        expect(res.headers['content-disposition']).toMatch(/^inline;/);
        expect(res.headers['x-content-type-options']).toBe('nosniff');
        const meta = await sharp(res.body as Buffer).metadata();
        expect(Math.max(meta.width, meta.height)).toBe(edge);
        expect(meta.exif).toBeUndefined();
        expect((res.body as Buffer).includes('SENTINEL-EXIF')).toBe(false);
        expect((res.body as Buffer).length).toBeLessThan(JPEG.length);
        expect(res.headers['content-length']).toBe(
          String((res.body as Buffer).length),
        );
      }
      const png = await fileOf(offerId, pngId).expect(200);
      expect(png.headers['content-type']).toBe('image/jpeg');
      expect(png.body).not.toEqual(PNG);
    });

    it('UC06-FIL-1 names the file neutrally and never reveals the original file name', async () => {
      const { animalId, offerId, pngId, jpegId } = await offerWithPhotos();
      const stored = (await storedAnimal(animalId)).photos as {
        file: { fileName: string };
      }[];
      const names = stored.map((photo) => photo.file.fileName);
      expect(names.every((name) => name.length > 0)).toBe(true);

      for (const photoId of [pngId, jpegId])
        for (const query of [
          {},
          { size: 'thumbnail' },
          { size: 'preview' },
        ] as { size?: string }[]) {
          const res = await fileOf(offerId, photoId, stranger, query).expect(
            200,
          );
          const disposition = String(res.headers['content-disposition']);
          for (const name of names)
            expect(disposition).not.toContain(name.replace(/\.[^.]*$/, ''));
          expect(disposition).toMatch(
            new RegExp(`^inline; filename="${photoId}\\.jpg"`),
          );
        }
    });

    it.each(['SCHEDULED', 'ACTIVE', 'WITHDRAWN', 'EXPIRED'] as const)(
      'UC06-FIL-1 serves the owner the preview of the photo of their %s offer',
      async (status) => {
        const { offerId, jpegId } = await offerWithPhotos(status);
        const res = await fileOf(offerId, jpegId, owner).expect(200);
        const meta = await sharp(res.body as Buffer).metadata();
        expect(Math.max(meta.width, meta.height)).toBe(1920);
        expect(meta.exif).toBeUndefined();
      },
    );

    it.each(['SCHEDULED', 'WITHDRAWN', 'EXPIRED'] as const)(
      'UC06-FIL-2 answers a foreign reader 404 Offer not found for a %s offer, same as for a nonexistent offer',
      async (status) => {
        const { offerId, pngId } = await offerWithPhotos(status);
        const hidden = await fileOf(offerId, pngId).expect(404);
        const missing = await fileOf(missingId, pngId).expect(404);
        expect(hidden.body.toString()).toBe(missing.body.toString());
        expect(JSON.parse(hidden.body.toString())).toMatchObject({
          error: 'Offer not found',
        });
        for (const size of ['thumbnail', 'preview'])
          await fileOf(offerId, pngId, stranger, { size }).expect(404);
      },
    );

    it('UC06-FIL-2 checks authorization on every request: a withdrawn offer closes the file again', async () => {
      const { offerId, pngId } = await offerWithPhotos();
      await fileOf(offerId, pngId).expect(200);
      await animals().updateOne(
        { 'offers._id': new Types.ObjectId(offerId) },
        { $set: { 'offers.$.withdrawn': true } },
      );
      await fileOf(offerId, pngId).expect(404);
      await fileOf(offerId, pngId, owner).expect(200);
    });

    it('answers 404 for a photo of an offer of an unverified owner', async () => {
      const { animalId, offerId, pngId } = await offerWithPhotos();
      // vlastnictví se převede na neověřeného chovatele přímo v DB
      await animals().updateOne(
        { _id: new Types.ObjectId(animalId) },
        { $set: { ownerUserId: unverified.userId } },
      );
      const res = await fileOf(offerId, pngId).expect(404);
      expect(JSON.parse(res.body.toString())).toMatchObject({
        error: 'Offer not found',
      });
      fixture.unavailableBreeder = unverified.userId;
      await fileOf(offerId, pngId).expect(503);
    });

    it('UC06-FIL-4 answers 404 Offer not found for a nonexistent offer and 404 Photo not found for a missing photo', async () => {
      const { offerId, pngId } = await offerWithPhotos();
      const noOffer = await fileOf(missingId, pngId).expect(404);
      expect(JSON.parse(noOffer.body.toString())).toMatchObject({
        error: 'Offer not found',
      });
      const noPhoto = await fileOf(offerId, missingId).expect(404);
      expect(JSON.parse(noPhoto.body.toString())).toMatchObject({
        error: 'Photo not found',
      });
      await fileOf(offerId, missingId, owner, { size: 'thumbnail' }).expect(
        404,
      );
    });

    it('UC06-FIL-4 does not serve a photo of another animal through this offer', async () => {
      const first = await offerWithPhotos();
      const second = await offerWithPhotos();
      const res = await fileOf(first.offerId, second.pngId).expect(404);
      expect(JSON.parse(res.body.toString())).toMatchObject({
        error: 'Photo not found',
      });
      await fileOf(first.offerId, second.pngId, owner).expect(404);
      await fileOf(second.offerId, second.pngId).expect(200);
    });

    it('UC06-FIL-4 does not serve a photo of an animal without photos', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      await fileOf(offerId, missingId).expect(404);
    });

    it.each(['huge', 'THUMBNAIL', '', 'original'])(
      'UC06-VAL-1 rejects size=%j with 400',
      async (size) => {
        const { offerId, pngId } = await offerWithPhotos();
        const res = await fileOf(offerId, pngId, stranger, { size }).expect(
          400,
        );
        expect(JSON.parse(res.body.toString())).toMatchObject({
          error: 'Validation failed',
        });
      },
    );

    it.each([
      ['offerId', 'xyz', 'a'.repeat(24)],
      ['photoId', 'a'.repeat(24), 'xyz'],
    ])(
      'UC06-VAL-1 rejects a malformed %s with 400 before the breeder guard',
      async (_name, offerId, photoId) => {
        await fileOf(offerId, photoId, stranger).expect(400);
        await fileOf(offerId, photoId, unverified).expect(400);
      },
    );

    it('UC06-ACC answers 401 without identity, 403 when unverified and 503 when verification cannot be read', async () => {
      const { offerId, pngId } = await offerWithPhotos();
      const path = `/offers/${offerId}/photos/${pngId}/file`;
      await request(fixture.fixed).get(path).expect(401);
      await request(fixture.fixed)
        .get(path)
        .set({ 'x-user-id': stranger.userId, 'x-user-roles': 'breeder' })
        .expect(401);
      await fileOf(offerId, pngId, unverified).expect(403);
      fixture.verificationDown = true;
      await fileOf(offerId, pngId, stranger).expect(503);
    });

    it('UC06 is served by the composed service (createModules wiring)', async () => {
      const { offerId, pngId } = await offerWithPhotos();
      const detail = await request(fixture.app)
        .get(`/offers/${offerId}`)
        .set(auth(stranger))
        .expect(200);
      expect(OfferDetailSchema.parse(detail.body).animal.photos[0]!.id).toBe(
        pngId,
      );
      const file = await request(fixture.app)
        .get(`/offers/${offerId}/photos/${pngId}/file`)
        .set(auth(stranger))
        .buffer(true)
        .parse(binaryBody)
        .expect(200);
      expect(file.headers['content-type']).toBe('image/jpeg');
      expect(file.body).not.toEqual(PNG);
      await request(fixture.app)
        .get(`/offers/${missingId}`)
        .set(auth(stranger))
        .expect(404);
    });

    it('UC06-FIL-5 keeps the owner route of the animal module working', async () => {
      const { animalId, pngId } = await offerWithPhotos();
      const composed = await request(fixture.app)
        .get(`/animals/${animalId}/photos/${pngId}/file`)
        .set(auth(owner))
        .buffer(true)
        .parse(binaryBody)
        .expect(200);
      expect(composed.body).toEqual(PNG);
      expect(composed.headers['content-disposition']).toMatch(/^inline;/);
    });
  });
});
