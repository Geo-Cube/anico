import { Types } from 'mongoose';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { MyOfferListSchema, OfferSchema } from '@anico/shared-schemas';
import {
  setupOfferHttp,
  owner,
  stranger,
  unverified,
  NOW,
  at,
  MINUTE,
  HOUR,
  DAY,
  dogBreed,
  horseBreed,
} from '../support/offer-http.js';

describe('US-04 správa nabídek', () => {
  const fixture = setupOfferHttp();
  const {
    animals,
    auth,
    appAt,
    createAnimal,
    storeOffer,
    storedOffers,
    offersInDatabase,
    post,
    withdraw,
    mine,
  } = fixture;

  describe('UC04-CRE creating offers', () => {
    it('UC04-CRE-1 creates an immediate offer valid from the server time without exposing audit fields', async () => {
      const animalId = await createAnimal();

      const res = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'jihomoravsky',
      }).expect(201);

      const body = OfferSchema.parse(res.body);
      expect(body).toEqual({
        id: expect.stringMatching(/^[a-f0-9]{24}$/),
        animalId,
        regionId: 'jihomoravsky',
        validFrom: NOW.toISOString(),
        validTo: null,
        message: null,
        status: 'ACTIVE',
        canWithdraw: true,
        createdAt: NOW.toISOString(),
      });
      expect(res.body).not.toHaveProperty('createdBy');
      expect(res.body).not.toHaveProperty('withdrawn');
      expect(res.body).not.toHaveProperty('withdrawnAt');
      expect(res.body).not.toHaveProperty('withdrawnBy');
      expect(res.body).not.toHaveProperty('ownerUserId');
      expect(res.headers.location).toBeUndefined();
    });

    it('UC04-CRE-1 uses the real clock in the composed service (validFrom between the request bounds)', async () => {
      const animalId = await createAnimal();
      const before = Date.now();
      const res = await post(fixture.app, owner, {
        animalId,
        regionId: 'praha',
      }).expect(201);
      const after = Date.now();

      const created = OfferSchema.parse(res.body);
      const validFrom = new Date(created.validFrom).getTime();
      expect(validFrom).toBeGreaterThanOrEqual(before);
      expect(validFrom).toBeLessThanOrEqual(after);
      expect(created.status).toBe('ACTIVE');
      expect(created.createdAt).toBe(created.validFrom);
    });

    it('UC04-CRE-2 creates a scheduled offer for a future validFrom', async () => {
      const animalId = await createAnimal();
      const validFrom = at(10 * DAY).toISOString();

      const res = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
        validFrom,
      }).expect(201);

      expect(OfferSchema.parse(res.body)).toMatchObject({
        validFrom,
        status: 'SCHEDULED',
        canWithdraw: true,
        createdAt: NOW.toISOString(),
      });
    });

    it('UC04-CRE-2 normalises a validFrom with an offset to the same instant', async () => {
      const animalId = await createAnimal();
      const res = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
        validFrom: '2030-06-20T14:00:00+02:00',
      }).expect(201);
      expect(res.body.validFrom).toBe('2030-06-20T12:00:00.000Z');
      expect(res.body.status).toBe('SCHEDULED');
    });

    it('UC04-CRE-3 stores an end of validity, and null or missing end means unlimited', async () => {
      const withEnd = await createAnimal();
      const nullEnd = await createAnimal();
      const noEnd = await createAnimal();
      const validTo = at(30 * DAY).toISOString();

      const first = await post(fixture.fixed, owner, {
        animalId: withEnd,
        regionId: 'praha',
        validTo,
      }).expect(201);
      const second = await post(fixture.fixed, owner, {
        animalId: nullEnd,
        regionId: 'praha',
        validTo: null,
      }).expect(201);
      const third = await post(fixture.fixed, owner, {
        animalId: noEnd,
        regionId: 'praha',
      }).expect(201);

      expect(first.body).toMatchObject({ validTo, status: 'ACTIVE' });
      expect(second.body.validTo).toBeNull();
      expect(third.body.validTo).toBeNull();
      expect((await storedOffers(withEnd))[0]!.validTo).toEqual(
        new Date(validTo),
      );
      expect((await storedOffers(nullEnd))[0]!.validTo).toBeNull();
      expect((await storedOffers(noEnd))[0]!.validTo).toBeNull();
    });

    it('UC04-CRE-3 trims the message and stores a blank message as null', async () => {
      const trimmed = await createAnimal();
      const blank = await createAnimal();
      const long = await createAnimal();

      const a = await post(fixture.fixed, owner, {
        animalId: trimmed,
        regionId: 'praha',
        message: '  Hledám partnera \n',
      }).expect(201);
      const b = await post(fixture.fixed, owner, {
        animalId: blank,
        regionId: 'praha',
        message: '   ',
      }).expect(201);
      const c = await post(fixture.fixed, owner, {
        animalId: long,
        regionId: 'praha',
        message: 'ž'.repeat(1000),
      }).expect(201);

      expect(a.body.message).toBe('Hledám partnera');
      expect(b.body.message).toBeNull();
      expect(c.body.message).toHaveLength(1000);
      expect((await storedOffers(trimmed))[0]!.message).toBe('Hledám partnera');
      expect((await storedOffers(blank))[0]!.message).toBeNull();
    });

    it('UC04-CRE-4 accepts a validFrom 30 s in the past (stores the given time, ACTIVE) and rejects 5 minutes', async () => {
      const ok = await createAnimal();
      const tooOld = await createAnimal();
      const validFrom = at(-30_000).toISOString();

      const accepted = await post(fixture.fixed, owner, {
        animalId: ok,
        regionId: 'praha',
        validFrom,
      }).expect(201);
      expect(accepted.body).toMatchObject({ validFrom, status: 'ACTIVE' });
      expect((await storedOffers(ok))[0]!.validFrom).toEqual(
        new Date(validFrom),
      );

      const rejected = await post(fixture.fixed, owner, {
        animalId: tooOld,
        regionId: 'praha',
        validFrom: at(-5 * MINUTE).toISOString(),
      }).expect(400);
      expect(rejected.body.error).toBe('Validation failed');
      expect(
        rejected.body.issues.map((i: { path: unknown }) => i.path),
      ).toEqual([['validFrom']]);
      expect(await storedOffers(tooOld)).toHaveLength(0);
    });

    it('UC04-CRE-4 enforces the 60 s tolerance exactly at the boundary', async () => {
      const edge = await createAnimal();
      const beyond = await createAnimal();
      await post(fixture.fixed, owner, {
        animalId: edge,
        regionId: 'praha',
        validFrom: at(-60_000).toISOString(),
      }).expect(201);
      await post(fixture.fixed, owner, {
        animalId: beyond,
        regionId: 'praha',
        validFrom: at(-60_001).toISOString(),
      }).expect(400);
    });

    it('UC04-ACC-4 lets a breeder offer an animal without any submitted document', async () => {
      const animalId = await createAnimal();
      const doc = await animals().findOne({
        _id: new Types.ObjectId(animalId),
      });
      expect(doc?.documents ?? []).toHaveLength(0);
      await post(fixture.fixed, owner, { animalId, regionId: 'praha' }).expect(
        201,
      );
    });

    it('UC04-AUD-1 stores createdAt/createdBy and withdrawn: false; withdrawal then stores only withdrawn: true', async () => {
      const animalId = await createAnimal();
      const created = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'zlinsky',
        message: 'Ahoj',
      }).expect(201);

      const [stored] = await storedOffers(animalId);
      expect(stored).toMatchObject({
        regionId: 'zlinsky',
        message: 'Ahoj',
        validFrom: NOW,
        validTo: null,
        createdAt: NOW,
        createdBy: owner.userId,
        withdrawn: false,
      });
      expect(stored!._id.toString()).toBe(created.body.id);

      const later = appAt(at(HOUR));
      const res = await withdraw(later, created.body.id).expect(200);
      expect(res.body.status).toBe('WITHDRAWN');
      expect(res.body).not.toHaveProperty('withdrawnAt');
      expect(res.body).not.toHaveProperty('withdrawnBy');

      const [afterWithdrawal] = await storedOffers(animalId);
      expect(afterWithdrawal).toMatchObject({
        createdAt: NOW,
        createdBy: owner.userId,
        withdrawn: true,
      });
      expect(afterWithdrawal).not.toHaveProperty('withdrawnAt');
      expect(afterWithdrawal).not.toHaveProperty('withdrawnBy');
    });

    it('logs offer.created and offer.withdrawn with ids only (no personal data)', async () => {
      const lines: string[] = [];
      const logged = appAt(
        NOW,
        pino({ level: 'info' }, { write: (line: string) => lines.push(line) }),
      );
      const animalId = await createAnimal();
      const created = await post(logged, owner, {
        animalId,
        regionId: 'praha',
        message: 'Soukromá zpráva',
      }).expect(201);
      await withdraw(logged, created.body.id).expect(200);

      const events = lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((entry) => typeof entry.event === 'string');
      expect(events.map((e) => e.event)).toEqual([
        'offer.created',
        'offer.withdrawn',
      ]);
      for (const entry of events) {
        expect(entry).toMatchObject({ offerId: created.body.id, animalId });
        for (const key of [
          'message',
          'ownerUserId',
          'userId',
          'createdBy',
          'email',
        ])
          expect(entry).not.toHaveProperty(key);
      }
    });
  });

  describe('UC04-VAL-1 validation', () => {
    it.each([
      [
        'invalid animalId',
        () => ({ animalId: 'not-an-id', regionId: 'praha' }),
        'animalId',
      ],
      [
        'animalId with 23 hex characters',
        () => ({ animalId: 'a'.repeat(23), regionId: 'praha' }),
        'animalId',
      ],
      ['missing animalId', () => ({ regionId: 'praha' }), 'animalId'],
      [
        'unknown regionId',
        (id: string) => ({ animalId: id, regionId: 'moravia' }),
        'regionId',
      ],
      ['missing regionId', (id: string) => ({ animalId: id }), 'regionId'],
      [
        '1001-character message',
        (id: string) => ({
          animalId: id,
          regionId: 'praha',
          message: 'x'.repeat(1001),
        }),
        'message',
      ],
      [
        'non-ISO validFrom',
        (id: string) => ({
          animalId: id,
          regionId: 'praha',
          validFrom: '2030-06-20',
        }),
        'validFrom',
      ],
      [
        'validFrom without offset',
        (id: string) => ({
          animalId: id,
          regionId: 'praha',
          validFrom: '2030-06-20T10:00:00',
        }),
        'validFrom',
      ],
    ] as const)('400 for %s, nothing stored', async (_name, makeBody, path) => {
      const animalId = await createAnimal();
      const res = await post(fixture.fixed, owner, makeBody(animalId)).expect(
        400,
      );
      expect(res.body.error).toBe('Validation failed');
      expect(res.body.issues[0].path).toEqual([path]);
      expect(await offersInDatabase()).toBe(0);
    });

    it.each([
      ['ownerUserId', { ownerUserId: stranger.userId }],
      ['createdBy', { createdBy: stranger.userId }],
      ['status', { status: 'ACTIVE' }],
      ['unknown field', { color: 'red' }],
    ])(
      '400 for the unknown body field %s (strict body)',
      async (_name, extra) => {
        const animalId = await createAnimal();
        const res = await post(fixture.fixed, owner, {
          animalId,
          regionId: 'praha',
          ...extra,
        }).expect(400);
        expect(res.body.error).toBe('Validation failed');
        expect(res.body.issues[0].code).toBe('unrecognized_keys');
        expect(await offersInDatabase()).toBe(0);
      },
    );

    it('400 with issue path validTo when validTo is not after validFrom', async () => {
      const animalId = await createAnimal();
      for (const validTo of [at(HOUR), at(HOUR - 1)]) {
        const res = await post(fixture.fixed, owner, {
          animalId,
          regionId: 'praha',
          validFrom: at(HOUR).toISOString(),
          validTo: validTo.toISOString(),
        }).expect(400);
        expect(res.body.error).toBe('Validation failed');
        expect(res.body.issues.map((i: { path: unknown }) => i.path)).toEqual([
          ['validTo'],
        ]);
      }
      // bez validFrom je efektivní začátek „teď“
      const immediate = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
        validTo: NOW.toISOString(),
      }).expect(400);
      expect(immediate.body.issues[0].path).toEqual(['validTo']);
      expect(await offersInDatabase()).toBe(0);
    });

    it('reports an old validFrom and an inverted range together', async () => {
      const animalId = await createAnimal();
      const validFrom = at(-5 * MINUTE);
      const res = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
        validFrom: validFrom.toISOString(),
        validTo: new Date(validFrom.getTime() - 1).toISOString(),
      }).expect(400);
      expect(res.body.issues.map((i: { path: unknown }) => i.path)).toEqual([
        ['validFrom'],
        ['validTo'],
      ]);
    });

    it('400 with issue path validTo for a validTo in the past, even if it is after validFrom', async () => {
      const animalId = await createAnimal();
      const res = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
        validFrom: at(-30_000).toISOString(),
        validTo: at(-10_000).toISOString(),
      }).expect(400);
      expect(res.body.error).toBe('Validation failed');
      expect(res.body.issues.map((i: { path: unknown }) => i.path)).toEqual([
        ['validTo'],
      ]);
      expect(await offersInDatabase()).toBe(0);
    });

    it('400 for an instant after year 9999 UTC written with an offset, 201 at the latest instant', async () => {
      const animalId = await createAnimal();
      for (const key of ['validFrom', 'validTo']) {
        const res = await post(fixture.fixed, owner, {
          animalId,
          regionId: 'praha',
          [key]: '9999-12-31T23:00:00-05:00',
        }).expect(400);
        expect(res.body.issues[0].path).toEqual([key]);
      }
      expect(await offersInDatabase()).toBe(0);

      const ok = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
        validTo: '9999-12-31T23:59:59.999Z',
      }).expect(201);
      expect(OfferSchema.parse(ok.body).validTo).toBe(
        '9999-12-31T23:59:59.999Z',
      );
    });

    it('400 for malformed JSON', async () => {
      await request(fixture.fixed)
        .post('/offers')
        .set(auth(owner))
        .set('content-type', 'application/json')
        .send('{"animalId":')
        .expect(400);
    });
  });

  describe('UC04-ACC access control', () => {
    it('UC04-ACC-1 answers 401 without identity on all three endpoints, even with forged x-user-* headers', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      const forged = { 'x-user-id': owner.userId, 'x-user-roles': 'breeder' };
      await request(fixture.fixed)
        .post('/offers')
        .set(forged)
        .send({ animalId, regionId: 'praha' })
        .expect(401);
      await request(fixture.fixed).get('/offers/mine').set(forged).expect(401);
      await request(fixture.fixed)
        .post(`/offers/${offerId}/withdraw`)
        .set(forged)
        .expect(401);
      await request(fixture.app)
        .post('/offers')
        .send({ animalId, regionId: 'praha' })
        .expect(401);
      expect((await storedOffers(animalId))[0]!.withdrawn).toBe(false);
      expect(await storedOffers(animalId)).toHaveLength(1);
    });

    it('UC04-ACC-2 answers 403 for a breeder without verification on all three endpoints and writes nothing', async () => {
      const animalId = await createAnimal(owner);
      // zvíře vlastní neověřený chovatel (vložené přímo, vytvořit přes API ho nelze)
      await animals().updateOne(
        { _id: new Types.ObjectId(animalId) },
        { $set: { ownerUserId: unverified.userId } },
      );
      const offerId = await storeOffer(animalId, {
        createdBy: unverified.userId,
      });
      const before = await storedOffers(animalId);

      await post(fixture.fixed, unverified, {
        animalId,
        regionId: 'praha',
      }).expect(403);
      await mine(fixture.fixed, unverified).expect(403);
      await withdraw(fixture.fixed, offerId, unverified).expect(403);
      expect(await storedOffers(animalId)).toEqual(before);
    });

    it('UC04-ACC-2 does not read the body of an unverified breeder (malformed JSON still 403)', async () => {
      await request(fixture.fixed)
        .post('/offers')
        .set(auth(unverified))
        .set('content-type', 'application/json')
        .send('{"animalId":')
        .expect(403);
    });

    it('UC04-ACC-2 answers 503 when the verification projection cannot be read', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      fixture.verificationDown = true;
      await post(fixture.fixed, owner, { animalId, regionId: 'praha' }).expect(
        503,
      );
      await mine(fixture.fixed).expect(503);
      await withdraw(fixture.fixed, offerId).expect(503);
      fixture.verificationDown = false;
      expect(await storedOffers(animalId)).toHaveLength(1);
    });

    it('UC04-ACC-3 answers 404 Animal not found for a foreign and for a nonexistent animal, writing nothing', async () => {
      const foreign = await createAnimal(stranger);
      const missing = new Types.ObjectId().toString();
      for (const animalId of [foreign, missing]) {
        const res = await post(fixture.fixed, owner, {
          animalId,
          regionId: 'praha',
        }).expect(404);
        expect(res.body).toEqual({ error: 'Animal not found' });
      }
      expect(await offersInDatabase()).toBe(0);
    });

    it('UC04-ACC-3 treats an upper-case animal id like the stored lower-case one', async () => {
      const animalId = await createAnimal();
      const res = await post(fixture.fixed, owner, {
        animalId: animalId.toUpperCase(),
        regionId: 'praha',
      }).expect(201);
      expect(res.body.animalId).toBe(animalId);
    });
  });

  describe('UC04-CON one blocking offer per animal', () => {
    it('UC04-CON-1 answers 409 with the current offer for a second offer, for ACTIVE and for SCHEDULED', async () => {
      for (const validFrom of [undefined, at(5 * DAY).toISOString()]) {
        const animalId = await createAnimal();
        const first = await post(fixture.fixed, owner, {
          animalId,
          regionId: 'praha',
          ...(validFrom && { validFrom }),
        }).expect(201);

        const second = await post(fixture.fixed, owner, {
          animalId,
          regionId: 'plzensky',
        }).expect(409);

        expect(second.body).toEqual({
          error: 'Animal already has an active offer',
          current: { id: first.body.id, status: first.body.status },
        });
        expect(first.body.status).toBe(validFrom ? 'SCHEDULED' : 'ACTIVE');
        const stored = await storedOffers(animalId);
        expect(stored).toHaveLength(1);
        expect(stored[0]!._id.toString()).toBe(first.body.id);
      }
    });

    it('UC04-CON-1 does not mix offers of different animals', async () => {
      const a = await createAnimal();
      const b = await createAnimal();
      await post(fixture.fixed, owner, {
        animalId: a,
        regionId: 'praha',
      }).expect(201);
      await post(fixture.fixed, owner, {
        animalId: b,
        regionId: 'praha',
      }).expect(201);
    });

    it('UC04-CON-2 allows a new offer after the previous one was withdrawn', async () => {
      const animalId = await createAnimal();
      const first = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
      }).expect(201);
      await withdraw(fixture.fixed, first.body.id).expect(200);

      const second = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
      }).expect(201);

      expect(second.body.id).not.toBe(first.body.id);
      expect(await storedOffers(animalId)).toHaveLength(2);
    });

    it('UC04-CON-3 allows a new offer after the previous one expired', async () => {
      const animalId = await createAnimal();
      await storeOffer(animalId, { validFrom: at(-DAY), validTo: at(-1) });
      await post(fixture.fixed, owner, { animalId, regionId: 'praha' }).expect(
        201,
      );
      expect(await storedOffers(animalId)).toHaveLength(2);
    });

    it('UC04-CON-3 treats an offer ending exactly now as expired and one ending a millisecond later as blocking', async () => {
      const ending = await createAnimal();
      const ongoing = await createAnimal();
      await storeOffer(ending, { validFrom: at(-DAY), validTo: NOW });
      const blocker = await storeOffer(ongoing, {
        validFrom: at(-DAY),
        validTo: at(1),
      });

      await post(fixture.fixed, owner, {
        animalId: ending,
        regionId: 'praha',
      }).expect(201);
      const res = await post(fixture.fixed, owner, {
        animalId: ongoing,
        regionId: 'praha',
      }).expect(409);
      expect(res.body.current).toEqual({ id: blocker, status: 'ACTIVE' });
    });

    it('UC04-CON-4 lets exactly one of two concurrent creates win, 20 times in a row', async () => {
      for (let round = 0; round < 20; round += 1) {
        const animalId = await createAnimal();
        const responses = await Promise.all(
          [0, 1].map(() =>
            post(fixture.app, owner, { animalId, regionId: 'praha' }),
          ),
        );
        expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
          201, 409,
        ]);
        const winner = responses.find((r) => r.status === 201)!;
        const loser = responses.find((r) => r.status === 409)!;
        expect(loser.body.current).toEqual({
          id: winner.body.id,
          status: 'ACTIVE',
        });

        const stored = await storedOffers(animalId);
        expect(stored).toHaveLength(1);
        expect(stored.filter((o) => !o.withdrawn)).toHaveLength(1);
      }
    });

    it('UC04-CON-5 keeps at most one blocking offer during concurrent create and withdrawal', async () => {
      for (let round = 0; round < 10; round += 1) {
        const animalId = await createAnimal();
        const original = await storeOffer(animalId);
        const [result] = await Promise.all([
          post(fixture.fixed, owner, { animalId, regionId: 'praha' }),
          withdraw(fixture.fixed, original).expect(200),
        ]);
        const stored = await storedOffers(animalId);
        expect(
          stored.find((offer) => offer._id.toString() === original)?.withdrawn,
        ).toBe(true);
        const blocking = stored.filter((offer) => !offer.withdrawn);
        if (result.status === 201) {
          expect(blocking.map((offer) => offer._id.toString())).toEqual([
            result.body.id,
          ]);
        } else {
          expect(result.status).toBe(409);
          expect(result.body.current).toEqual({
            id: original,
            status: 'ACTIVE',
          });
          expect(blocking).toEqual([]);
        }
      }
    });
  });

  describe('UC04-LST GET /offers/mine', () => {
    it('UC04-LST-1 returns an empty list for a breeder without offers', async () => {
      await createAnimal();
      await createAnimal(stranger);
      const res = await mine(fixture.fixed).expect(200);
      expect(MyOfferListSchema.parse(res.body)).toEqual({
        items: [],
        nextCursor: null,
      });
    });

    it('UC04-LST-1..3 lists only own offers with status, canWithdraw, animal and ordering', async () => {
      const luna = await createAnimal(owner, { name: 'Luna' });
      const bara = await createAnimal(owner, {
        name: 'Bára',
        species: 'horse',
        breedId: horseBreed,
      });
      const foreign = await createAnimal(stranger, { name: 'Cizí' });
      await createAnimal(owner, { name: 'Bez nabídky' });

      const withdrawn = await storeOffer(luna, {
        createdAt: at(-10 * HOUR),
        withdrawn: true,
      });
      const expiredNew = await storeOffer(luna, {
        createdAt: at(-5 * HOUR),
        validFrom: at(-5 * HOUR),
        validTo: at(-HOUR),
      });
      const active = await storeOffer(luna, {
        createdAt: at(-2 * HOUR),
        regionId: 'praha',
        message: 'Aktivní',
      });
      const scheduled = await storeOffer(bara, {
        createdAt: at(-3 * HOUR),
        validFrom: at(DAY),
        regionId: 'kralovehradecky',
      });
      const expiredOld = await storeOffer(bara, {
        createdAt: at(-20 * HOUR),
        validFrom: at(-20 * HOUR),
        validTo: NOW,
      });
      await storeOffer(foreign, { createdBy: stranger.userId });

      const res = await mine(fixture.fixed).expect(200);
      const body = MyOfferListSchema.parse(res.body);

      expect(body.nextCursor).toBeNull();
      expect(body.items.map((item) => item.id)).toEqual([
        active,
        scheduled,
        expiredNew,
        withdrawn,
        expiredOld,
      ]);
      expect(body.items.map((item) => [item.status, item.canWithdraw])).toEqual(
        [
          ['ACTIVE', true],
          ['SCHEDULED', true],
          ['EXPIRED', false],
          ['WITHDRAWN', false],
          ['EXPIRED', false],
        ],
      );
      expect(body.items.map((item) => item.animal)).toEqual([
        { id: luna, name: 'Luna', species: 'dog', breedId: dogBreed },
        { id: bara, name: 'Bára', species: 'horse', breedId: horseBreed },
        { id: luna, name: 'Luna', species: 'dog', breedId: dogBreed },
        { id: luna, name: 'Luna', species: 'dog', breedId: dogBreed },
        { id: bara, name: 'Bára', species: 'horse', breedId: horseBreed },
      ]);
      expect(body.items[0]).toMatchObject({
        animalId: luna,
        regionId: 'praha',
        message: 'Aktivní',
        validTo: null,
      });
      for (const item of res.body.items) {
        expect(item).not.toHaveProperty('createdBy');
        expect(item).not.toHaveProperty('withdrawnBy');
        expect(item).not.toHaveProperty('withdrawnAt');
        expect(item).not.toHaveProperty('withdrawn');
        expect(item).not.toHaveProperty('ownerUserId');
      }

      // druhý chovatel vidí jen svou nabídku
      const theirs = MyOfferListSchema.parse(
        (await mine(fixture.fixed, stranger).expect(200)).body,
      );
      expect(theirs.items).toHaveLength(1);
      expect(theirs.items[0]!.animal.name).toBe('Cizí');
    });

    it('UC04-LST-2 derives statuses from the injected time (the same data at another time)', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId, {
        validFrom: at(HOUR),
        validTo: at(2 * HOUR),
      });
      const statusAt = async (time: Date) =>
        MyOfferListSchema.parse(
          (await mine(appAt(time)).expect(200)).body,
        ).items.find((item) => item.id === offerId)!.status;
      expect(await statusAt(at(HOUR - 1))).toBe('SCHEDULED');
      expect(await statusAt(at(HOUR))).toBe('ACTIVE');
      expect(await statusAt(at(2 * HOUR - 1))).toBe('ACTIVE');
      expect(await statusAt(at(2 * HOUR))).toBe('EXPIRED');
    });

    it('UC04-LST-4 reads the animals collection with exactly one command regardless of animals and offers', async () => {
      for (let i = 0; i < 4; i += 1) {
        const animalId = await createAnimal(owner, { name: `Zvíře ${i}` });
        await storeOffer(animalId, {
          createdAt: at(-(i + 3) * HOUR),
          withdrawn: true,
        });
        await storeOffer(animalId, { createdAt: at(-(i + 2) * HOUR) });
      }
      const foreign = await createAnimal(stranger);
      await storeOffer(foreign);

      const commands: { name: string; collection: unknown }[] = [];
      const client = fixture.connection.getClient();
      const listener = (event: {
        commandName: string;
        command: Record<string, unknown>;
      }) =>
        commands.push({
          name: event.commandName,
          collection: event.command[event.commandName],
        });
      client.on('commandStarted', listener);
      let res;
      try {
        res = await mine(fixture.fixed).expect(200);
      } finally {
        client.off('commandStarted', listener);
      }

      expect(MyOfferListSchema.parse(res.body).items).toHaveLength(8);
      const reads = ['find', 'aggregate', 'count', 'distinct', 'getMore'];
      const animalReads = commands.filter(
        (c) => reads.includes(c.name) && c.collection === 'animals',
      );
      expect(animalReads).toEqual([{ name: 'find', collection: 'animals' }]);
      // ověření chovatele je v testu fake; skutečná projekce by byl nejvýše jeden další příkaz
      expect(
        commands.filter((c) => c.collection === 'verifiedBreeders'),
      ).toEqual([]);
    });
  });

  describe('UC04-WDR withdrawal', () => {
    it('UC04-WDR-1 withdraws an ACTIVE offer and the list then shows WITHDRAWN', async () => {
      const animalId = await createAnimal();
      const created = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
      }).expect(201);

      const res = await withdraw(appAt(at(HOUR)), created.body.id).expect(200);

      expect(OfferSchema.parse(res.body)).toMatchObject({
        id: created.body.id,
        animalId,
        status: 'WITHDRAWN',
        canWithdraw: false,
      });
      expect(res.body).not.toHaveProperty('withdrawnAt');
      const list = MyOfferListSchema.parse(
        (await mine(fixture.fixed).expect(200)).body,
      );
      expect(list.items.map((i) => [i.id, i.status])).toEqual([
        [created.body.id, 'WITHDRAWN'],
      ]);
    });

    it('UC04-WDR-1 withdraws a SCHEDULED offer', async () => {
      const animalId = await createAnimal();
      const created = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
        validFrom: at(3 * DAY).toISOString(),
      }).expect(201);
      expect(created.body.status).toBe('SCHEDULED');

      const res = await withdraw(fixture.fixed, created.body.id).expect(200);

      expect(res.body).toMatchObject({
        status: 'WITHDRAWN',
        canWithdraw: false,
      });
      expect(res.body).not.toHaveProperty('withdrawnAt');
      // naplánovaný začátek se stažením nemění
      expect(res.body.validFrom).toBe(at(3 * DAY).toISOString());
    });

    it('UC04-WDR-1 ignores the request body and accepts an upper-case offer id', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      const res = await request(fixture.fixed)
        .post(`/offers/${offerId.toUpperCase()}/withdraw`)
        .set(auth(owner))
        .set('content-type', 'application/json')
        .send('{not json')
        .expect(200);
      expect(res.body.id).toBe(offerId);
    });

    it('UC04-WDR-2 answers 409 with the current status for an already withdrawn offer and leaves it unchanged', async () => {
      const animalId = await createAnimal();
      const created = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
      }).expect(201);
      await withdraw(appAt(at(HOUR)), created.body.id).expect(200);
      const before = await storedOffers(animalId);

      const res = await withdraw(appAt(at(2 * HOUR)), created.body.id).expect(
        409,
      );

      expect(res.body).toEqual({
        error: 'Offer cannot be withdrawn',
        current: { id: created.body.id, status: 'WITHDRAWN' },
      });
      expect(await storedOffers(animalId)).toEqual(before);
    });

    it('UC04-WDR-2 answers 409 for an expired offer (also exactly at validTo) and leaves it unchanged', async () => {
      const animalId = await createAnimal();
      const ended = await storeOffer(animalId, {
        validFrom: at(-DAY),
        validTo: NOW,
      });
      const before = await storedOffers(animalId);

      const res = await withdraw(fixture.fixed, ended).expect(409);

      expect(res.body.current).toEqual({ id: ended, status: 'EXPIRED' });
      expect(await storedOffers(animalId)).toEqual(before);
      // o milisekundu dřív ještě ACTIVE
      await withdraw(appAt(at(-1)), ended).expect(200);
    });

    it('UC04-WDR-3 answers 404 for a foreign and a nonexistent offer; the foreign offer is untouched', async () => {
      const foreign = await createAnimal(stranger);
      const theirs = await storeOffer(foreign, { createdBy: stranger.userId });
      const before = await storedOffers(foreign);

      const foreignRes = await withdraw(fixture.fixed, theirs).expect(404);
      const missingRes = await withdraw(
        fixture.fixed,
        new Types.ObjectId().toString(),
      ).expect(404);

      expect(foreignRes.body).toEqual({ error: 'Offer not found' });
      expect(missingRes.body).toEqual({ error: 'Offer not found' });
      expect(await storedOffers(foreign)).toEqual(before);
    });

    it('UC04-WDR-3 does not accept an animal id as an offer id', async () => {
      const animalId = await createAnimal();
      await storeOffer(animalId);
      await withdraw(fixture.fixed, animalId).expect(404);
    });

    it.each(['abc', 'g'.repeat(24), 'a'.repeat(25), '%20'])(
      'UC04-WDR-4 answers 400 for the invalid offer id %j',
      async (offerId) => {
        await withdraw(fixture.fixed, offerId).expect(400);
      },
    );

    it('UC04-WDR-1 lets exactly one of two concurrent withdrawals win', async () => {
      const animalId = await createAnimal();
      const created = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
      }).expect(201);

      const responses = await Promise.all([
        withdraw(fixture.fixed, created.body.id),
        withdraw(fixture.fixed, created.body.id),
      ]);

      expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
      expect(responses.find((r) => r.status === 409)!.body.current).toEqual({
        id: created.body.id,
        status: 'WITHDRAWN',
      });
      const [stored] = await storedOffers(animalId);
      expect(stored!.withdrawn).toBe(true);
    });

    it('withdraws only the addressed offer when the animal has several', async () => {
      const animalId = await createAnimal();
      const old = await storeOffer(animalId, {
        validFrom: at(-DAY),
        validTo: at(-HOUR),
      });
      const current = await storeOffer(animalId, { createdAt: at(-HOUR) });

      await withdraw(fixture.fixed, current).expect(200);

      const stored = await storedOffers(animalId);
      expect(stored.find((o) => o._id.toString() === old)!.withdrawn).toBe(
        false,
      );
      expect(stored.find((o) => o._id.toString() === current)!.withdrawn).toBe(
        true,
      );
    });
  });
  describe('UC04-ANI animals are unaffected', () => {
    it('never returns offers in the animal list, detail, update response or documents, even if the animal has one', async () => {
      const animalId = await createAnimal();
      const created = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
        message: 'Tajná zpráva',
      }).expect(201);
      const leaks = (body: unknown) => {
        const text = JSON.stringify(body);
        expect(text).not.toMatch(/"offers"/);
        expect(text).not.toContain(created.body.id);
        expect(text).not.toContain('Tajná zpráva');
      };

      const list = await request(fixture.app)
        .get('/animals')
        .set(auth(owner))
        .expect(200);
      expect(list.body.items).toHaveLength(1);
      leaks(list.body);
      const detail = await request(fixture.app)
        .get(`/animals/${animalId}`)
        .set(auth(owner))
        .expect(200);
      leaks(detail.body);
      const patch = await request(fixture.app)
        .patch(`/animals/${animalId}`)
        .set(auth(owner))
        .send({ name: 'Luna II' })
        .expect(200);
      expect(patch.body.name).toBe('Luna II');
      leaks(patch.body);
      const documents = await request(fixture.app)
        .get(`/animals/${animalId}/documents`)
        .set(auth(owner))
        .expect(200);
      leaks(documents.body);
    });

    it('keeps the offers when the animal is updated', async () => {
      const animalId = await createAnimal();
      const created = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
      }).expect(201);
      const before = await storedOffers(animalId);

      await request(fixture.app)
        .patch(`/animals/${animalId}`)
        .set(auth(owner))
        .send({ name: 'Luna II', city: 'Brno' })
        .expect(200);

      expect(await storedOffers(animalId)).toEqual(before);
      const list = MyOfferListSchema.parse(
        (await mine(fixture.fixed).expect(200)).body,
      );
      expect(list.items[0]).toMatchObject({
        id: created.body.id,
        animal: { name: 'Luna II' },
      });
    });

    it('refuses to delete an animal with an offer and keeps the offer', async () => {
      const animalId = await createAnimal();
      const created = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
      }).expect(201);

      await request(fixture.app)
        .delete(`/animals/${animalId}`)
        .set(auth(owner))
        .expect(409, { error: 'Animal has offers' });

      expect(await offersInDatabase()).toBe(1);
      expect(
        MyOfferListSchema.parse(
          (await mine(fixture.fixed).expect(200)).body,
        ).items.map((offer) => offer.id),
      ).toEqual([created.body.id]);
    });
  });
  describe('no other offer routes exist', () => {
    it.each([
      ['put', '/offers/<id>'],
      ['patch', '/offers/<id>'],
      ['delete', '/offers/<id>'],
      ['put', '/offers/<id>/withdraw'],
      ['delete', '/offers/<id>/withdraw'],
      ['get', '/offers/<id>/withdraw'],
      ['post', '/offers/<id>/reactivate'],
    ] as const)('%s %s answers 404', async (method, path) => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      const before = await storedOffers(animalId);
      const res = await request(fixture.fixed)
        [method](path.replace('<id>', offerId))
        .set(auth(owner))
        .send(method === 'get' || method === 'delete' ? undefined : {});
      expect([404, 405]).toContain(res.status);
      expect(res.status).toBe(404);
      expect(await storedOffers(animalId)).toEqual(before);
    });
  });
});
