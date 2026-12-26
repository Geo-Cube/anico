import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { MyOfferListSchema } from '@anico/shared-schemas';
import { loadMigrations } from '../../src/database/registry.js';
import { mongooseOffersRepository } from '../../src/modules/offers/infrastructure/mongoose-offers-repository.js';
import { blockingOfferMatch } from '../../src/modules/offers/infrastructure/offer-filters.js';
import {
  canWithdraw,
  offerStatus,
} from '../../src/modules/offers/domain/offer.js';
import {
  setupOfferHttp,
  owner,
  stranger,
  NOW,
  at,
  HOUR,
  DAY,
  type StoredOfferDocument,
} from '../support/offer-http.js';

describe('Perzistence nabídek v MongoDB', () => {
  const fixture = setupOfferHttp();
  const {
    animals,
    createAnimal,
    pushOffer,
    storeOffer,
    storedOffers,
    withdraw,
    mine,
  } = fixture;

  describe('UC04-STS-5 filter and domain function agree', () => {
    const stored = (overrides: Partial<StoredOfferDocument>) => overrides;
    const cases: [string, Partial<StoredOfferDocument>][] = [
      ['ACTIVE without end', stored({ validFrom: at(-DAY) })],
      ['ACTIVE starting exactly now', stored({ validFrom: NOW })],
      [
        'ACTIVE ending in one ms',
        stored({ validFrom: at(-DAY), validTo: at(1) }),
      ],
      [
        'ACTIVE ending in a day',
        stored({ validFrom: at(-DAY), validTo: at(DAY) }),
      ],
      ['SCHEDULED in one ms', stored({ validFrom: at(1) })],
      ['SCHEDULED with end', stored({ validFrom: at(HOUR), validTo: at(DAY) })],
      [
        'EXPIRED ending exactly now',
        stored({ validFrom: at(-DAY), validTo: NOW }),
      ],
      [
        'EXPIRED ending one ms ago',
        stored({ validFrom: at(-DAY), validTo: at(-1) }),
      ],
      [
        'EXPIRED with start in the future',
        stored({ validFrom: at(HOUR), validTo: at(-1) }),
      ],
      ['WITHDRAWN active', stored({ validFrom: at(-DAY), withdrawn: true })],
      ['WITHDRAWN scheduled', stored({ validFrom: at(HOUR), withdrawn: true })],
      [
        'WITHDRAWN and elapsed',
        stored({
          validFrom: at(-DAY),
          validTo: at(-HOUR),
          withdrawn: true,
        }),
      ],
    ];

    it('selects exactly the offers for which canWithdraw(offerStatus(offer, now)) holds', async () => {
      const animalId = await createAnimal();
      const expectations = new Map<string, boolean>();
      for (const [name, overrides] of cases) {
        const id = await storeOffer(animalId, overrides);
        const doc = (await storedOffers(animalId)).find(
          (o) => o._id.toString() === id,
        )!;
        expectations.set(
          id,
          canWithdraw(
            offerStatus(
              {
                validFrom: doc.validFrom,
                validTo: doc.validTo,
                withdrawn: doc.withdrawn,
              },
              NOW,
            ),
          ),
        );
        expect(expectations.get(id), name).toBe(
          name.startsWith('ACTIVE') || name.startsWith('SCHEDULED'),
        );
      }

      for (const [id, expected] of expectations) {
        const matches = await animals().countDocuments({
          _id: new Types.ObjectId(animalId),
          offers: {
            $elemMatch: {
              _id: new Types.ObjectId(id),
              ...blockingOfferMatch(NOW),
            },
          },
        });
        expect(matches, id).toBe(expected ? 1 : 0);
      }
    });

    it('agrees for offers lacking the nullable fields and the withdrawn flag completely', async () => {
      const animalId = await createAnimal();
      const id = new Types.ObjectId();
      await pushOffer(animalId, {
        _id: id,
        regionId: 'praha',
        validFrom: at(-DAY),
        createdAt: at(-DAY),
        createdBy: owner.userId,
      });
      const matches = await animals().countDocuments({
        _id: new Types.ObjectId(animalId),
        offers: { $elemMatch: { _id: id, ...blockingOfferMatch(NOW) } },
      });
      expect(matches).toBe(1);
      const list = MyOfferListSchema.parse(
        (await mine(fixture.fixed).expect(200)).body,
      );
      expect(list.items[0]).toMatchObject({
        id: id.toString(),
        status: 'ACTIVE',
        validTo: null,
      });
      expect(list.items[0]).not.toHaveProperty('withdrawnAt');
      await withdraw(fixture.fixed, id.toString()).expect(200);
      expect((await storedOffers(animalId))[0]!.withdrawn).toBe(true);
    });

    it('agrees for the same offers evaluated at the stored boundary instants', async () => {
      const animalId = await createAnimal();
      const id = new Types.ObjectId(
        await storeOffer(animalId, {
          validFrom: at(HOUR),
          validTo: at(2 * HOUR),
          createdAt: NOW,
        }),
      );
      const record = {
        validFrom: at(HOUR),
        validTo: at(2 * HOUR),
        withdrawn: false,
      };
      for (const time of [
        at(0),
        at(HOUR - 1),
        at(HOUR),
        at(2 * HOUR - 1),
        at(2 * HOUR),
        at(2 * HOUR + 1),
      ]) {
        const matches = await animals().countDocuments({
          _id: new Types.ObjectId(animalId),
          offers: { $elemMatch: { _id: id, ...blockingOfferMatch(time) } },
        });
        expect(matches, time.toISOString()).toBe(
          canWithdraw(offerStatus(record, time)) ? 1 : 0,
        );
      }
    });
  });

  describe('UC-07 podmíněný zápis poptávky', () => {
    it.each([
      ['scheduled', { validFrom: at(1) }],
      ['expired', { validTo: NOW }],
      ['withdrawn', { withdrawn: true }],
      ['transferred', {}],
    ] as const)(
      'UC07-DB-1 nezapíše do změněné nabídky: %s',
      async (state, fields) => {
        const animalId = await createAnimal();
        const offerId = await storeOffer(animalId);
        // Vedlejší platná nabídka nesmí splnit podmínky za cílovou nabídku.
        await storeOffer(animalId);
        const repository = mongooseOffersRepository(fixture.connection);
        const target = (await repository.findForInquiry(offerId))!;
        await animals().updateOne(
          {
            _id: new Types.ObjectId(animalId),
            'offers._id': new Types.ObjectId(offerId),
          },
          {
            $set:
              state === 'transferred'
                ? { ownerUserId: stranger.userId }
                : Object.fromEntries(
                    Object.entries(fields).map(([key, value]) => [
                      `offers.$.${key}`,
                      value,
                    ]),
                  ),
          },
        );
        const before = await storedOffers(animalId);
        const written = await repository.appendInquiry(
          target,
          {
            id: new Types.ObjectId().toString(),
            offerId,
            senderBreederId: stranger.userId,
            message: 'Mám zájem',
            status: 'PENDING',
            submittedAt: NOW,
            decidedAt: null,
          },
          stranger.userId,
          NOW,
        );
        expect(written).toBe(false);
        expect(await storedOffers(animalId)).toEqual(before);
      },
    );

    it('nepřidá poptávku ani nabídku zvířeti s plnou historií', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      const repository = mongooseOffersRepository(fixture.connection);
      const target = (await repository.findForInquiry(offerId))!;
      expect(await repository.historyFull(animalId)).toBe(false);
      await animals().updateOne(
        { _id: new Types.ObjectId(animalId) },
        { $set: { filler: 'x'.repeat(12 * 1024 * 1024) } },
      );

      expect(await repository.historyFull(animalId)).toBe(true);
      expect(
        await repository.appendInquiry(
          target,
          {
            id: new Types.ObjectId().toString(),
            offerId,
            senderBreederId: stranger.userId,
            message: 'Mám zájem',
            status: 'PENDING',
            submittedAt: NOW,
            decidedAt: null,
          },
          stranger.userId,
          NOW,
        ),
      ).toBe(false);
      // stažení uvolňující nabídku musí projít i s plnou historií
      expect(
        await repository.withdraw(offerId, target.ownerUserId, NOW),
      ).not.toBeNull();
      expect(
        await repository.append(
          {
            id: new Types.ObjectId().toString(),
            animalId,
            ownerUserId: target.ownerUserId,
            regionId: target.offer.regionId,
            validFrom: NOW,
            validTo: null,
            message: null,
            createdAt: NOW,
            createdBy: target.ownerUserId,
            withdrawn: false,
          },
          NOW,
        ),
      ).toBe(false);
    });

    it('UC07-DB-2 zachová existující nabídku při neplatném zápisu zprávy', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      const repository = mongooseOffersRepository(fixture.connection);
      const target = (await repository.findForInquiry(offerId))!;
      const before = await storedOffers(animalId);
      await expect(
        repository.appendInquiry(
          target,
          {
            id: new Types.ObjectId().toString(),
            offerId,
            senderBreederId: stranger.userId,
            message: 'x'.repeat(1001),
            status: 'PENDING',
            submittedAt: NOW,
            decidedAt: null,
          },
          stranger.userId,
          NOW,
        ),
      ).rejects.toThrow(/maxlength|maximum/i);
      expect(await storedOffers(animalId)).toEqual(before);
    });
  });

  describe('UC-09 podmíněný zápis rozhodnutí', () => {
    const decide = (offerId: string, inquiryId: string, ownerUserId: string) =>
      mongooseOffersRepository(fixture.connection).decideInquiry({
        offerId,
        inquiryId,
        ownerUserId,
        decision: 'REJECTED',
        decidedAt: NOW,
      });

    it('rozliší důvod nezapsaného rozhodnutí a nic nezmění', async () => {
      const animalId = await createAnimal();
      const inquiry = fixture.storedInquiry(stranger.userId, 'PENDING');
      const decided = fixture.storedInquiry(stranger.userId, 'APPROVED', NOW);
      const offerId = await storeOffer(animalId, {
        inquiries: [inquiry, decided],
      });
      const withdrawnOfferId = await storeOffer(animalId, {
        withdrawn: true,
        inquiries: [fixture.storedInquiry(stranger.userId, 'PENDING')],
      });
      const inquiryId = inquiry._id.toString();
      const before = await storedOffers(animalId);

      expect(await decide('not-an-id', inquiryId, owner.userId)).toEqual({
        kind: 'offer_not_found',
      });
      expect(await decide(offerId, 'not-an-id', owner.userId)).toEqual({
        kind: 'inquiry_not_found',
      });
      expect(
        await decide(new Types.ObjectId().toString(), inquiryId, owner.userId),
      ).toEqual({ kind: 'offer_not_found' });
      expect(await decide(offerId, inquiryId, stranger.userId)).toEqual({
        kind: 'forbidden',
      });
      expect(
        await decide(offerId, new Types.ObjectId().toString(), owner.userId),
      ).toEqual({ kind: 'inquiry_not_found' });
      expect(
        await decide(offerId, decided._id.toString(), owner.userId),
      ).toEqual({ kind: 'already_decided' });
      expect(await decide(withdrawnOfferId, inquiryId, owner.userId)).toEqual({
        kind: 'offer_not_active',
      });
      // poptávka se nedá rozhodnout přes jinou (vlastní, aktivní) nabídku
      const otherOfferId = await storeOffer(await createAnimal());
      expect(await decide(otherOfferId, inquiryId, owner.userId)).toEqual({
        kind: 'inquiry_not_found',
      });
      expect(await storedOffers(animalId)).toEqual(before);
    });
  });

  it('UC07-MIG-1 obnoví indexy poptávek opakovaně a beze změny dat', async () => {
    const animalId = await createAnimal();
    await storeOffer(animalId);
    const before = await storedOffers(animalId);
    const migration = (await loadMigrations()).find((item) =>
      item.id.endsWith('-animal-inquiries'),
    )!;
    const expected = {
      animals_offer_inquiry_sender: { 'offers.inquiries.senderBreederId': 1 },
      animals_offer_inquiry_id: { 'offers.inquiries._id': 1 },
    };
    const indexes = async () =>
      Object.fromEntries(
        (await animals().indexes())
          .filter(
            ({ name }) => name !== undefined && Object.hasOwn(expected, name),
          )
          .map(({ name, key }) => [name, key]),
      );
    expect(await indexes()).toEqual(expected);
    for (const name of Object.keys(expected)) await animals().dropIndex(name);
    await migration.up(fixture.connection);
    await migration.up(fixture.connection);
    expect(await indexes()).toEqual(expected);
    expect(await storedOffers(animalId)).toEqual(before);
  });

  describe('UC04-MIG-2 migration offer-withdrawn-flag', () => {
    it('backfills the rollback-compatible flag without removing legacy fields', async () => {
      const migration = (await loadMigrations()).find((m) =>
        m.id.endsWith('-offer-withdrawn-flag'),
      );
      expect(migration).toBeDefined();
      const animalId = await createAnimal();
      const legacy = (fields: object) => ({
        _id: new Types.ObjectId(),
        regionId: 'praha',
        validFrom: at(-DAY),
        validTo: null,
        message: null,
        createdAt: at(-DAY),
        createdBy: owner.userId,
        ...fields,
      });
      const withdrawnOffer = legacy({
        withdrawnAt: at(-HOUR),
        withdrawnBy: owner.userId,
      });
      const nullOffer = legacy({ withdrawnAt: null, withdrawnBy: null });
      const bareOffer = legacy({});
      for (const offer of [withdrawnOffer, nullOffer, bareOffer])
        await pushOffer(animalId, offer);
      // druhé zvíře už po migraci: data se nesmí změnit
      const migratedAnimal = await createAnimal();
      await storeOffer(migratedAnimal, { withdrawn: true });
      const untouched = await storedOffers(migratedAnimal);

      await migration!.up(fixture.connection);

      const after = await storedOffers(animalId);
      const flagOf = (id: Types.ObjectId) =>
        after.find((o) => o._id.equals(id))!;
      expect(flagOf(withdrawnOffer._id).withdrawn).toBe(true);
      expect(flagOf(nullOffer._id).withdrawn).toBe(false);
      expect(flagOf(bareOffer._id).withdrawn).toBe(false);
      expect(flagOf(withdrawnOffer._id)).toMatchObject({
        withdrawnAt: at(-HOUR),
        withdrawnBy: owner.userId,
      });
      expect(await storedOffers(migratedAnimal)).toEqual(untouched);

      await migration!.up(fixture.connection);
      expect(await storedOffers(animalId)).toEqual(after);
      expect(await storedOffers(migratedAnimal)).toEqual(untouched);

      // stav odvozený z příznaku sedí i pro HTTP
      const list = MyOfferListSchema.parse(
        (await mine(fixture.fixed).expect(200)).body,
      );
      expect(
        Object.fromEntries(list.items.map((item) => [item.id, item.status])),
      ).toMatchObject({
        [withdrawnOffer._id.toString()]: 'WITHDRAWN',
        [nullOffer._id.toString()]: 'ACTIVE',
        [bareOffer._id.toString()]: 'ACTIVE',
      });
      // Simulace stažení nabídek předchozím image po rollbacku, bez změny příznaku.
      await animals().updateOne(
        { 'offers._id': nullOffer._id },
        { $set: { 'offers.$.withdrawnAt': NOW } },
      );
      await withdraw(fixture.fixed, nullOffer._id.toString()).expect(409);
      const afterRollback = MyOfferListSchema.parse(
        (await mine(fixture.fixed).expect(200)).body,
      );
      expect(
        afterRollback.items.find(({ id }) => id === nullOffer._id.toString())
          ?.status,
      ).toBe('WITHDRAWN');
    });
  });
  describe('UC04-MIG-1 migration', () => {
    const offersMigration = async () => {
      const migration = (await loadMigrations()).find((m) =>
        m.id.endsWith('-animal-offers'),
      );
      expect(migration).toBeDefined();
      return migration!;
    };

    it('creates the animals_offer_id index on { offers._id: 1 }, not partial', async () => {
      const indexes = await animals().indexes();
      const index = indexes.find((i) => i.name === 'animals_offer_id');
      expect(index).toBeDefined();
      expect(index!.key).toEqual({ 'offers._id': 1 });
      expect(index!.partialFilterExpression).toBeUndefined();
      expect(index!.unique).toBeUndefined();
    });

    it('is idempotent: running up twice does not fail, change or duplicate the index', async () => {
      const migration = await offersMigration();
      const before = (await animals().indexes()).find(
        (i) => i.name === 'animals_offer_id',
      );
      await migration.up(fixture.connection);
      await migration.up(fixture.connection);
      const matching = (await animals().indexes()).filter(
        (i) => i.name === 'animals_offer_id',
      );
      expect(matching).toEqual([before]);
    });

    it('recreates the index after it was dropped and does not touch existing data', async () => {
      const migration = await offersMigration();
      const animalId = await createAnimal();
      await storeOffer(animalId);
      const stored = await storedOffers(animalId);
      await animals().dropIndex('animals_offer_id');
      await migration.up(fixture.connection);
      expect(
        (await animals().indexes()).some((i) => i.name === 'animals_offer_id'),
      ).toBe(true);
      expect(await storedOffers(animalId)).toEqual(stored);
    });
  });
});
