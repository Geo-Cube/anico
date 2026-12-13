import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { type Identity } from '@anico/auth';
import { OfferListSchema, animalBreeds } from '@anico/shared-schemas';
import {
  setupOfferHttp,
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
  dogBreed,
  horseBreed,
  PNG,
  JPEG,
  SENTINEL,
  FORBIDDEN_KEYS,
  OFFER_STATE,
} from '../support/offer-http.js';

describe('US-05 HTTP s MongoDB', () => {
  const fixture = setupOfferHttp();
  const {
    newId,
    auth,
    appAt,
    createAnimal,
    storeOffer,
    withdraw,
    storedAnimal,
    putDocuments,
    documentVersion,
    storedInquiry,
    createAnimalWithPhotos,
  } = fixture;

  describe('US-05 GET /offers (vyhledání aktivních nabídek)', () => {
    const search = (
      identity: Identity = stranger,
      query: Record<string, string | number> = {},
    ) => request(fixture.fixed).get('/offers').query(query).set(auth(identity));
    const idsOf = (res: request.Response) =>
      OfferListSchema.parse(res.body).items.map((item) => item.id);
    /** Projde všechny stránky přes `nextCursor`; pojistka proti nekonečné smyčce. */
    async function walk(query: Record<string, string | number>) {
      const seen: string[] = [];
      let before: string | null = null;
      for (let pages = 0; pages < 20; pages++) {
        const res = await search(stranger, {
          ...query,
          ...(before ? { before } : {}),
        }).expect(200);
        const body = OfferListSchema.parse(res.body);
        seen.push(...body.items.map((item) => item.id));
        before = body.nextCursor;
        if (!before) return seen;
      }
      throw new Error('pagination did not terminate');
    }
    const newestFirst = (ids: string[]) => [...ids].sort().reverse();

    it('UC05-ACC-1 answers 401 without a signed identity, even with spoofed x-user-* headers', async () => {
      await storeOffer(await createAnimal());
      const res = await request(fixture.fixed)
        .get('/offers')
        .set({ 'x-user-id': owner.userId, 'x-user-roles': 'breeder' })
        .expect(401);
      expect(res.body.items).toBeUndefined();
    });

    it('UC05-ACC-2 answers 403 to an unverified breeder and 503 when the verification projection fails', async () => {
      await storeOffer(await createAnimal());
      const forbidden = await search(unverified).expect(403);
      expect(forbidden.body.items).toBeUndefined();
      fixture.verificationDown = true;
      const unavailable = await search(stranger).expect(503);
      expect(unavailable.body.items).toBeUndefined();
    });

    it.each([
      ['unknown species', 'species=cat'],
      ['unknown sex', 'sex=unknown'],
      ['unknown region', 'regionId=mars'],
      ['limit 0', 'limit=0'],
      ['limit over 100', 'limit=101'],
      ['fractional limit', 'limit=1.5'],
      ['non-numeric limit', 'limit=abc'],
      ['cursor that is not an id', 'before=not-an-offer-id'],
      ['unknown parameter', 'ownerUserId=someone'],
      ['operator injection', 'regionId[$ne]=praha'],
      ['repeated parameter', 'species=dog&species=horse'],
      ['breed without species', `breedId=${dogBreed}`],
      ['breed of another species', `species=horse&breedId=${dogBreed}`],
    ])('UC05-VAL-1 rejects %s with 400', async (_label, query) => {
      await storeOffer(await createAnimal());
      const res = await request(fixture.fixed)
        .get(`/offers?${query}`)
        .set(auth(stranger))
        .expect(400);
      expect(res.body.error).toBe('Validation failed');
      expect(res.body.items).toBeUndefined();
    });

    it('UC05-VAL-2 validates the query before the verified-breeder guard', async () => {
      await search(unverified, { limit: 0 }).expect(400);
    });

    it('UC05-FIL-1 narrows by each filter on its own', async () => {
      const otherDogBreed = animalBreeds('dog')[1]!.id;
      const rex = await storeOffer(
        await createAnimal(owner, { name: 'Rex', sex: 'male' }),
        { regionId: 'praha' },
      );
      const luna = await storeOffer(
        await createAnimal(owner, {
          name: 'Luna',
          breedId: otherDogBreed,
          sex: 'female',
        }),
        { regionId: 'jihomoravsky' },
      );
      const sultan = await storeOffer(
        await createAnimal(owner, {
          name: 'Sultán',
          species: 'horse',
          breedId: horseBreed,
          sex: 'male',
        }),
        { regionId: 'praha' },
      );

      const found = async (query: Record<string, string>) =>
        idsOf(await search(stranger, query).expect(200)).sort();
      expect(await found({})).toEqual([rex, luna, sultan].sort());
      expect(await found({ species: 'dog' })).toEqual([rex, luna].sort());
      expect(await found({ species: 'horse' })).toEqual([sultan]);
      expect(await found({ species: 'dog', breedId: otherDogBreed })).toEqual([
        luna,
      ]);
      expect(await found({ regionId: 'praha' })).toEqual([rex, sultan].sort());
      expect(await found({ sex: 'female' })).toEqual([luna]);
      expect(await found({ regionId: 'zlinsky' })).toEqual([]);
    });

    it('UC05-FIL-2 combines all filters with AND', async () => {
      const matchingDogId = await createAnimal(owner, {
        name: 'Rex',
        species: 'dog',
        breedId: dogBreed,
        sex: 'male',
      });
      const femaleDogId = await createAnimal(owner, {
        name: 'Luna',
        species: 'dog',
        breedId: dogBreed,
        sex: 'female',
      });
      const horseId = await createAnimal(owner, {
        name: 'Sultán',
        species: 'horse',
        breedId: horseBreed,
        sex: 'male',
      });
      const otherRegionDogId = await createAnimal(owner, {
        name: 'Max',
        species: 'dog',
        breedId: dogBreed,
        sex: 'male',
      });
      const otherBreedDogId = await createAnimal(owner, {
        name: 'Ben',
        species: 'dog',
        breedId: animalBreeds('dog')[1]!.id,
        sex: 'male',
      });

      const matchingOfferId = await storeOffer(matchingDogId, {
        regionId: 'jihomoravsky',
      });
      await storeOffer(femaleDogId, { regionId: 'jihomoravsky' });
      await storeOffer(horseId, { regionId: 'jihomoravsky' });
      await storeOffer(otherBreedDogId, { regionId: 'jihomoravsky' });
      await storeOffer(otherRegionDogId, { regionId: 'praha' });

      const res = await search(stranger, {
        species: 'dog',
        breedId: dogBreed,
        regionId: 'jihomoravsky',
        sex: 'male',
      }).expect(200);

      expect(idsOf(res)).toEqual([matchingOfferId]);
    });

    it('UC05-FIL-3 takes the region from the active offer, never from the animal or its older offers', async () => {
      const animalId = await createAnimal(owner, { city: 'Karlovy Vary' });
      await storeOffer(animalId, {
        regionId: 'karlovarsky',
        ...OFFER_STATE.WITHDRAWN,
      });
      await storeOffer(animalId, {
        regionId: 'karlovarsky',
        ...OFFER_STATE.EXPIRED,
      });
      const active = await storeOffer(animalId, { regionId: 'praha' });

      expect(
        idsOf(await search(stranger, { regionId: 'karlovarsky' }).expect(200)),
      ).toEqual([]);
      expect(
        idsOf(await search(stranger, { regionId: 'praha' }).expect(200)),
      ).toEqual([active]);
      expect(idsOf(await search().expect(200))).toEqual([active]);
    });

    it('UC05-FIL-4 filters and shows the current animal data, not a snapshot', async () => {
      const animalId = await createAnimal(owner, { name: 'Rex', sex: 'male' });
      const offerId = await storeOffer(animalId);
      expect(
        idsOf(await search(stranger, { sex: 'female' }).expect(200)),
      ).toEqual([]);

      await request(fixture.app)
        .patch(`/animals/${animalId}`)
        .set(auth(owner))
        .send({ name: 'Bella', sex: 'female' })
        .expect(200);

      const res = await search(stranger, { sex: 'female' }).expect(200);
      expect(idsOf(res)).toEqual([offerId]);
      expect(res.body.items[0].animal).toMatchObject({
        name: 'Bella',
        sex: 'female',
      });
      expect(
        idsOf(await search(stranger, { sex: 'male' }).expect(200)),
      ).toEqual([]);
    });

    it('UC05-STA-1 returns only offers ACTIVE at server time, boundaries included', async () => {
      const offerFor = async (name: string, fields: object) =>
        storeOffer(await createAnimal(owner, { name }), fields);
      const active = await offerFor('Aktivní', {});
      const startsNow = await offerFor('Začíná teď', { validFrom: NOW });
      const endsSoon = await offerFor('Končí za 1 ms', {
        validFrom: at(-DAY),
        validTo: at(1),
      });
      await offerFor('Končí teď', { validFrom: at(-DAY), validTo: NOW });
      await offerFor('Naplánovaná', OFFER_STATE.SCHEDULED);
      await offerFor('Stažená', OFFER_STATE.WITHDRAWN);
      await offerFor('Vypršelá', OFFER_STATE.EXPIRED);

      const res = await search().expect(200);
      expect(idsOf(res).sort()).toEqual([active, startsNow, endsSoon].sort());
    });

    it('UC05-STA-2 includes the reader’s own active offer next to foreign ones', async () => {
      const own = await storeOffer(await createAnimal(owner));
      const foreign = await storeOffer(await createAnimal(stranger), {
        createdBy: stranger.userId,
      });
      expect(idsOf(await search(owner).expect(200)).sort()).toEqual(
        [own, foreign].sort(),
      );
    });

    it('UC05-ORD-1 orders by offer creation newest first, not by animal creation', async () => {
      const olderAnimalId = await createAnimal(owner, { name: 'Starší' });
      const newerAnimalId = await createAnimal(owner, { name: 'Novější' });

      const earlierOfferId = await storeOffer(newerAnimalId, {
        createdAt: at(-2 * HOUR),
        validFrom: at(-2 * HOUR),
      });
      const latestOfferId = await storeOffer(olderAnimalId, {
        createdAt: at(-HOUR),
        validFrom: at(-HOUR),
      });

      expect(idsOf(await search().expect(200))).toEqual([
        latestOfferId,
        earlierOfferId,
      ]);
    });

    it('UC05-ORD-2 breaks createdAt ties by offer id and pages through them without skipping or repeating', async () => {
      const created = at(-HOUR);
      const ids: string[] = [];
      for (const name of ['A', 'B', 'C', 'D'])
        ids.push(
          await storeOffer(await createAnimal(owner, { name }), {
            createdAt: created,
          }),
        );

      expect(idsOf(await search().expect(200))).toEqual(newestFirst(ids));
      expect(await walk({ limit: 1 })).toEqual(newestFirst(ids));
    });

    it('UC05-PAG-1 pages with limit and the before cursor', async () => {
      const a1 = await createAnimal(owner, { name: 'A1' });
      const a2 = await createAnimal(owner, { name: 'A2' });
      const a3 = await createAnimal(owner, { name: 'A3' });

      const o1 = await storeOffer(a1, { createdAt: at(-3 * HOUR) });
      const o2 = await storeOffer(a2, { createdAt: at(-2 * HOUR) });
      const o3 = await storeOffer(a3, { createdAt: at(-HOUR) });

      const page1 = await search(stranger, { limit: 2 }).expect(200);
      expect(idsOf(page1)).toEqual([o3, o2]);
      expect(page1.body.nextCursor).toBe(o2);

      const page2 = await search(stranger, {
        limit: 2,
        before: page1.body.nextCursor,
      }).expect(200);
      expect(idsOf(page2)).toEqual([o1]);
      expect(page2.body.nextCursor).toBeNull();
    });

    it('UC05-PAG-2 defaults to 20 items per page', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 21; i++)
        ids.push(
          await storeOffer(await createAnimal(owner, { name: `Zvíře ${i}` }), {
            createdAt: at(-(i + 1) * MINUTE),
          }),
        );

      const first = await search().expect(200);
      expect(idsOf(first)).toEqual(ids.slice(0, 20));
      expect(first.body.nextCursor).toBe(ids[19]);
      const second = await search(stranger, {
        before: first.body.nextCursor,
      }).expect(200);
      expect(idsOf(second)).toEqual([ids[20]]);
      expect(second.body.nextCursor).toBeNull();
    });

    it('UC05-PAG-3 a full last page still returns a cursor; the following page is empty with a null cursor', async () => {
      const o1 = await storeOffer(await createAnimal(owner), {
        createdAt: at(-2 * HOUR),
      });
      const o2 = await storeOffer(await createAnimal(owner), {
        createdAt: at(-HOUR),
      });

      const full = await search(stranger, { limit: 2 }).expect(200);
      expect(idsOf(full)).toEqual([o2, o1]);
      expect(full.body.nextCursor).toBe(o1);
      const empty = await search(stranger, {
        limit: 2,
        before: o1,
      }).expect(200);
      expect(empty.body).toEqual({ items: [], nextCursor: null });
    });

    it('UC05-PAG-4 keeps the cursor stable when offers change between pages; an unknown cursor returns an empty page', async () => {
      const offers: string[] = [];
      for (let i = 4; i >= 1; i--)
        offers.push(
          await storeOffer(await createAnimal(owner, { name: `N${i}` }), {
            createdAt: at(-i * HOUR),
          }),
        );
      const [o1, o2, o3, o4] = offers as [string, string, string, string];

      const page1 = await search(stranger, { limit: 2 }).expect(200);
      expect(idsOf(page1)).toEqual([o4, o3]);

      // mezi stránkami: kurzorová nabídka je stažena a přibude novější nabídka
      await withdraw(fixture.fixed, o3).expect(200);
      await storeOffer(await createAnimal(owner, { name: 'Nová' }), {
        createdAt: at(-MINUTE),
      });

      const page2 = await search(stranger, {
        limit: 2,
        before: String(page1.body.nextCursor).toUpperCase(),
      }).expect(200);
      expect(idsOf(page2)).toEqual([o2, o1]);

      const unknown = await search(stranger, { before: newId() }).expect(200);
      expect(unknown.body).toEqual({ items: [], nextCursor: null });
    });

    it('never lists offers of an unverified owner, and pages around them correctly', async () => {
      const older = await storeOffer(await createAnimal(owner, { name: 'A' }), {
        createdAt: at(-3 * HOUR),
      });
      const hiddenAnimal = await createAnimal(owner, { name: 'Skrytá' });
      const hidden = await storeOffer(hiddenAnimal, {
        createdAt: at(-2 * HOUR),
      });
      // HTTP vytvoření neověřenému chovateli neprojde; vlastník se mění přímo v DB
      await fixture
        .animals()
        .updateOne(
          { _id: new Types.ObjectId(hiddenAnimal) },
          { $set: { ownerUserId: unverified.userId } },
        );
      const newer = await storeOffer(await createAnimal(owner, { name: 'B' }), {
        createdAt: at(-HOUR),
      });

      const page1 = await search(stranger, { limit: 1 }).expect(200);
      expect(idsOf(page1)).toEqual([newer]);
      expect(page1.body.nextCursor).toBe(newer);
      const page2 = await search(stranger, {
        limit: 1,
        before: page1.body.nextCursor,
      }).expect(200);
      expect(idsOf(page2)).toEqual([older]);
      expect(page2.body.nextCursor).toBe(older);
      const page3 = await search(stranger, {
        limit: 1,
        before: page2.body.nextCursor,
      }).expect(200);
      expect(page3.body).toEqual({ items: [], nextCursor: null });

      const all = await walk({ limit: 5 });
      expect(all).toEqual([newer, older]);
      expect(all).not.toContain(hidden);
      // kurzor na skrytou nabídku nic neprozradí, ale stránkování za ní pokračuje
      const afterHidden = await search(stranger, { before: hidden }).expect(
        200,
      );
      expect(idsOf(afterHidden)).toEqual([older]);
    });

    it('UC05-PAG-6 follows a cursor even when its offer expired between requests', async () => {
      const earlier = await storeOffer(await createAnimal(), {
        createdAt: at(-HOUR),
      });
      const expiring = await storeOffer(await createAnimal(), {
        createdAt: at(-MINUTE),
        validTo: at(1),
      });
      const first = await search(stranger, { limit: 1 }).expect(200);
      expect(idsOf(first)).toEqual([expiring]);
      const next = await request(appAt(at(1)))
        .get('/offers')
        .set(auth(stranger))
        .query({ limit: 100, before: first.body.nextCursor })
        .expect(200);
      expect(idsOf(next)).toEqual([earlier]);
      expect(next.body.nextCursor).toBeNull();
    });

    it('UC05-PAG-5 pages within the filtered result only', async () => {
      const praha: string[] = [];
      for (let i = 0; i < 6; i++) {
        const regionId = i % 2 === 0 ? 'praha' : 'jihomoravsky';
        const id = await storeOffer(
          await createAnimal(owner, { name: `F${i}` }),
          { regionId, createdAt: at(-(i + 1) * HOUR) },
        );
        if (regionId === 'praha') praha.push(id);
      }
      expect(await walk({ regionId: 'praha', limit: 2 })).toEqual(praha);
    });

    it('UC05-DAT-1 returns the offer with the current animal summary and the primary photo id only', async () => {
      const withPhotos = await createAnimalWithPhotos(
        owner,
        [
          { content: PNG, name: 'a.png' },
          { content: JPEG, name: 'b.jpg' },
        ],
        { name: 'Rex', sex: 'male', birthDate: '2022-05-14', city: 'Brno' },
      );
      const primary = (
        (await storedAnimal(withPhotos)).photos as {
          _id: Types.ObjectId;
          isPrimary: boolean;
        }[]
      ).find((photo) => photo.isPrimary)!;
      const withPhotosOffer = await storeOffer(withPhotos, {
        regionId: 'jihomoravsky',
        message: 'Krytí na jaře',
        validFrom: at(-DAY),
        validTo: at(DAY),
        createdAt: at(-HOUR),
      });
      const plain = await createAnimal(owner, { name: 'Luna' });
      const plainOffer = await storeOffer(plain, { createdAt: at(-2 * HOUR) });

      const res = await search().expect(200);
      expect(OfferListSchema.parse(res.body)).toEqual({
        items: [
          {
            id: withPhotosOffer,
            animalId: withPhotos,
            regionId: 'jihomoravsky',
            validFrom: at(-DAY).toISOString(),
            validTo: at(DAY).toISOString(),
            message: 'Krytí na jaře',
            animal: {
              name: 'Rex',
              species: 'dog',
              breedId: dogBreed,
              sex: 'male',
              birthDate: '2022-05-14',
              city: 'Brno',
              primaryPhotoId: primary._id.toString(),
            },
            verification: { verified: false, documentTypes: [] },
          },
          {
            id: plainOffer,
            animalId: plain,
            regionId: 'praha',
            validFrom: FAR_PAST.toISOString(),
            validTo: null,
            message: null,
            animal: {
              name: 'Luna',
              species: 'dog',
              breedId: dogBreed,
              sex: 'female',
              birthDate: null,
              city: null,
              primaryPhotoId: null,
            },
            verification: { verified: false, documentTypes: [] },
          },
        ],
        nextCursor: null,
      });
    });

    it('UC05-VER-1 shows Ověřeno only for current APPROVED documents, types in catalog order', async () => {
      const offerWith = async (name: string, documents: object[]) => {
        const animalId = await createAnimal(owner, { name });
        await putDocuments(animalId, documents);
        await storeOffer(animalId);
      };
      await offerWith('Schválený a čekající', [
        documentVersion('HEALTH_RESULTS', 'PENDING'),
        documentVersion('PEDIGREE', 'APPROVED'),
      ]);
      await offerWith('Obrácené pořadí', [
        documentVersion('BREEDING_APPROVAL', 'APPROVED'),
        documentVersion('PEDIGREE', 'APPROVED'),
      ]);
      await offerWith('Čekající a zamítnutý', [
        documentVersion('PEDIGREE', 'PENDING'),
        documentVersion('HEALTH_RESULTS', 'REJECTED'),
      ]);
      await offerWith('Neaktuální schválený', [
        documentVersion('PEDIGREE', 'APPROVED', { isCurrent: false }),
        documentVersion('PEDIGREE', 'PENDING', { versionNumber: 2 }),
      ]);
      await offerWith('Bez dokladů', []);

      const res = await search().expect(200);
      const byName = Object.fromEntries(
        OfferListSchema.parse(res.body).items.map((item) => [
          item.animal.name,
          item.verification,
        ]),
      );
      expect(byName).toEqual({
        'Schválený a čekající': { verified: true, documentTypes: ['PEDIGREE'] },
        'Obrácené pořadí': {
          verified: true,
          documentTypes: ['PEDIGREE', 'BREEDING_APPROVAL'],
        },
        'Čekající a zamítnutý': { verified: false, documentTypes: [] },
        'Neaktuální schválený': { verified: false, documentTypes: [] },
        'Bez dokladů': { verified: false, documentTypes: [] },
      });
    });

    it('UC05-SEC-1 never returns owner, audit, inquiries, documents or file data', async () => {
      const animalId = await createAnimalWithPhotos(
        owner,
        SENTINEL.photoNames.map((name) => ({ content: PNG, name })),
      );
      const documents = [
        documentVersion('PEDIGREE', 'APPROVED'),
        documentVersion('HEALTH_RESULTS', 'REJECTED'),
      ];
      await putDocuments(animalId, documents);
      await storeOffer(animalId, OFFER_STATE.WITHDRAWN);
      await storeOffer(animalId, {
        createdBy: SENTINEL.createdBy,
        inquiries: [
          {
            ...storedInquiry(bystander.userId, 'PENDING'),
            message: SENTINEL.inquiryMessage,
          },
        ],
      });
      const stored = (await storedAnimal(animalId)).photos as {
        file: { fileName: string; fileReference: string };
        variants: Record<string, { fileReference: string }>;
      }[];
      const forbiddenValues = [
        owner.userId,
        bystander.userId,
        SENTINEL.createdBy,
        SENTINEL.inquiryMessage,
        SENTINEL.reason,
        SENTINEL.reviewer,
        ...SENTINEL.photoNames,
        ...stored.flatMap((photo) => [
          photo.file.fileReference,
          ...Object.values(photo.variants).map((v) => v.fileReference),
        ]),
        ...documents.flatMap((document) => [
          document.file.fileName,
          document.file.fileReference,
        ]),
      ];

      const res = await search().expect(200);
      const body = OfferListSchema.parse(res.body);
      expect(body.items).toHaveLength(1);
      const json = JSON.stringify(res.body);
      for (const value of forbiddenValues) expect(json).not.toContain(value);
      for (const key of FORBIDDEN_KEYS)
        expect(json, `key ${key}`).not.toContain(`"${key}":`);
      expect(Object.keys(res.body.items[0]).sort()).toEqual(
        [
          'id',
          'animalId',
          'regionId',
          'validFrom',
          'validTo',
          'message',
          'animal',
          'verification',
        ].sort(),
      );
    });

    it('UC05-DB-1 reads animals with one aggregation (plus one cursor lookup) and never writes', async () => {
      const animalId = await createAnimalWithPhotos(owner, [
        { content: PNG, name: 'a.png' },
      ]);
      await putDocuments(animalId, [documentVersion('PEDIGREE', 'APPROVED')]);
      const cursor = await storeOffer(animalId, {
        inquiries: [storedInquiry(bystander.userId, 'PENDING')],
      });
      await storeOffer(await createAnimal(owner));

      const commands: { name: string; command: Record<string, unknown> }[] = [];
      const client = fixture.connection.getClient();
      const listener = (event: {
        commandName: string;
        command: Record<string, unknown>;
      }) => {
        if (event.command[event.commandName] === 'animals')
          commands.push({ name: event.commandName, command: event.command });
      };
      client.on('commandStarted', listener);
      try {
        await search(stranger, { species: 'dog' }).expect(200);
        expect(commands.map((c) => c.name)).toEqual(['aggregate']);
        commands.length = 0;
        await search(stranger, { before: cursor }).expect(200);
        expect(commands.map((c) => c.name)).toEqual(['find', 'aggregate']);
      } finally {
        client.off('commandStarted', listener);
      }

      // kurzor potřebuje jen `_id` a `createdAt` nabídky; poptávky ani zbytek zvířete nečte
      const cursorLookup = commands.find((c) => c.name === 'find')!.command;
      expect(cursorLookup.filter).toEqual({ 'offers._id': expect.anything() });
      expect(cursorLookup.projection).toEqual({
        _id: 0,
        'offers._id': 1,
        'offers.createdAt': 1,
      });

      const pipeline = commands.find((c) => c.name === 'aggregate')!.command
        .pipeline as Record<string, unknown>[];
      const serialized = JSON.stringify(pipeline);
      for (const unwanted of [
        'fileReference',
        'variants',
        'documents.file',
        'photos.file',
        'rejectionReason',
        'reviewedBy',
        'submittedBy',
        'inquiries',
      ])
        expect(serialized).not.toContain(unwanted);
      // nabídka jen po polích: celé `offers` by s sebou neslo poptávky (odesílatele a zprávy)
      const projection = pipeline.find((stage) => '$project' in stage)!
        .$project as Record<string, unknown>;
      expect(Object.values(projection).every((value) => value === 1)).toBe(
        true,
      );
      expect(
        Object.keys(projection)
          .filter((path) => path === 'offers' || path.startsWith('offers.'))
          .sort(),
      ).toEqual(
        [
          'offers._id',
          'offers.regionId',
          'offers.validFrom',
          'offers.validTo',
          'offers.message',
          'offers.createdAt',
          'offers.createdBy',
          'offers.withdrawn',
        ].sort(),
      );
      // ověření vlastníka (projekce `verifiedBreeders`) se filtruje před rozbalením a `$limit`
      const stageIndex = (name: string) =>
        pipeline.findIndex((stage) => name in stage);
      const lookup = pipeline[stageIndex('$lookup')]!.$lookup as Record<
        string,
        unknown
      >;
      expect(lookup).toMatchObject({
        from: 'verifiedBreeders',
        localField: 'ownerUserId',
        foreignField: 'breederId',
      });
      expect(stageIndex('$lookup')).toBeLessThan(stageIndex('$unwind'));
      expect(stageIndex('$unwind')).toBeLessThan(stageIndex('$limit'));
    });
  });
});
