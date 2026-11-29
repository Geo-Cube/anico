import { Types } from 'mongoose';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { SubmitInquiryResponseSchema } from '@anico/shared-schemas';
import {
  setupOfferHttp,
  owner,
  stranger,
  unverified,
  bystander,
  NOW,
  at,
  SENTINEL,
  type StoredOfferDocument,
} from '../support/offer-http.js';

describe('UC-07 HTTP s MongoDB', () => {
  const fixture = setupOfferHttp();
  const {
    newId,
    animals,
    auth,
    appAt,
    createAnimal,
    storeOffer,
    storedOffers,
    post,
    withdraw,
  } = fixture;

  describe('UC-07 submitting inquiries', () => {
    const inquire = (offerId: string) =>
      request(fixture.fixed).post(`/offers/${offerId}/inquiries`);
    const storedInquiries = async (animalId: string) =>
      (await storedOffers(animalId)).flatMap(
        (offer: StoredOfferDocument & { inquiries?: unknown[] }) =>
          offer.inquiries ?? [],
      );

    it('UC07-ACC-1 rejects spoofed identity and guards the sender before reading JSON', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      const malformed = () => inquire(offerId).type('json').send('{"message":');
      await malformed()
        .set('x-user-id', stranger.userId)
        .expect(401, { error: 'Authentication required' });
      await malformed().set(auth(unverified)).expect(403);
      fixture.unavailableBreeder = stranger.userId;
      await malformed().set(auth(stranger)).expect(503);
      expect(await storedInquiries(animalId)).toEqual([]);
    });

    it('UC07-ACC-2 does not write when owner verification fails or is unavailable', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      await animals().updateOne(
        { _id: new Types.ObjectId(animalId) },
        { $set: { ownerUserId: unverified.userId } },
      );
      const submit = () =>
        inquire(offerId).set(auth(stranger)).send({ message: 'Mám zájem' });
      await submit().expect(403, { error: 'Offer owner is not verified' });
      fixture.unavailableBreeder = unverified.userId;
      await submit().expect(503, { error: 'Breeder verification unavailable' });
      expect(await storedInquiries(animalId)).toEqual([]);
    });

    it('UC07-VAL-1 rejects invalid JSON, spoofed sender and invalid messages without writing', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      for (const body of [
        {},
        { message: null },
        { message: 'x'.repeat(1001) },
        { message: 'Mám zájem', senderBreederId: bystander.userId },
      ]) {
        await inquire(offerId).set(auth(stranger)).send(body).expect(400);
      }
      await inquire(offerId)
        .set(auth(stranger))
        .type('json')
        .send('{"message":')
        .expect(400, { error: 'Invalid JSON' });
      expect(await storedInquiries(animalId)).toEqual([]);
      for (const id of [
        'abc',
        'a'.repeat(23),
        'a'.repeat(25),
        'g'.repeat(24),
      ]) {
        await inquire(id)
          .set(auth(stranger))
          .send({ message: 'Mám zájem' })
          .expect(400);
      }
      const message = 'x'.repeat(1000);
      await inquire(offerId.toUpperCase())
        .set(auth(stranger))
        .send({ message })
        .expect(201);
      expect(await storedInquiries(animalId)).toEqual([
        expect.objectContaining({ message, senderBreederId: stranger.userId }),
      ]);
    });

    it('UC07-VIS-1 returns the same 404 for missing and own offers', async () => {
      const animalId = await createAnimal();
      const offerId = await storeOffer(animalId);
      for (const id of [offerId, newId()]) {
        await inquire(id)
          .set(auth(owner))
          .send({ message: 'Mám zájem' })
          .expect(404, { error: 'Offer not found' });
      }
      expect(await storedInquiries(animalId)).toEqual([]);
    });

    it.each([
      ['SCHEDULED', { validFrom: at(1) }],
      ['EXPIRED', { validTo: NOW }],
      ['WITHDRAWN', { withdrawnAt: NOW, withdrawnBy: owner.userId }],
    ] as const)(
      'UC07-VIS-2 rejects %s with the actual state',
      async (status, state) => {
        const animalId = await createAnimal();
        const offerId = await storeOffer(animalId, state);
        await inquire(offerId)
          .set(auth(stranger))
          .send({ message: 'Mám zájem' })
          .expect(409, {
            error: 'Offer is no longer active',
            current: { id: offerId, status },
          });
        expect(await storedInquiries(animalId)).toEqual([]);
      },
    );

    it('UC07-DUP-1 allows another sender and does not write into a neighbouring offer', async () => {
      const animalId = await createAnimal();
      await storeOffer(animalId, { validTo: at(-1) });
      const offerId = await storeOffer(animalId);
      for (const sender of [stranger, bystander]) {
        await inquire(offerId)
          .set(auth(sender))
          .send({ message: 'Mám zájem' })
          .expect(201);
      }
      const [oldOffer, activeOffer] = (await storedOffers(
        animalId,
      )) as (StoredOfferDocument & {
        inquiries?: unknown[];
      })[];
      expect(oldOffer?.inquiries ?? []).toEqual([]);
      expect(activeOffer?.inquiries).toEqual([
        expect.objectContaining({ senderBreederId: stranger.userId }),
        expect.objectContaining({ senderBreederId: bystander.userId }),
      ]);
    });

    it('UC07-LOG-1 logs inquiry identifiers without disclosing the message or identity', async () => {
      const lines: string[] = [];
      const logged = appAt(
        NOW,
        pino({ level: 'info' }, { write: (line: string) => lines.push(line) }),
      );
      const offerId = await storeOffer(await createAnimal());
      const response = await request(logged)
        .post(`/offers/${offerId}/inquiries`)
        .set(auth(stranger))
        .send({ message: SENTINEL.inquiryMessage })
        .expect(201);
      const event = lines
        .map((line) => JSON.parse(line))
        .find((line) => line.event === 'inquiry.created');
      expect(event).toMatchObject({ offerId, inquiryId: response.body.id });
      expect(JSON.stringify(event)).not.toContain(SENTINEL.inquiryMessage);
      expect(JSON.stringify(event)).not.toContain(stranger.userId);
    });

    it('UC07-CON-2 keeps inquiry and withdrawal consistent when they race', async () => {
      for (let round = 0; round < 10; round += 1) {
        const animalId = await createAnimal();
        const offerId = await storeOffer(animalId);
        const [submitted] = await Promise.all([
          inquire(offerId).set(auth(stranger)).send({ message: 'Mám zájem' }),
          withdraw(fixture.fixed, offerId).expect(200),
        ]);
        if (submitted.status === 201) {
          expect(await storedInquiries(animalId)).toEqual([
            expect.objectContaining({ senderBreederId: stranger.userId }),
          ]);
        } else {
          expect(submitted.status).toBe(409);
          expect(submitted.body).toEqual({
            error: 'Offer is no longer active',
            current: { id: offerId, status: 'WITHDRAWN' },
          });
          expect(await storedInquiries(animalId)).toEqual([]);
        }
        expect((await storedOffers(animalId))[0]?.withdrawnAt).toEqual(NOW);
      }
    });

    it('creates one PENDING inquiry for an active foreign offer and rejects a duplicate', async () => {
      const animalId = await createAnimal(owner);
      const created = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'jihomoravsky',
      }).expect(201);

      const first = await request(fixture.fixed)
        .post(`/offers/${created.body.id}/inquiries`)
        .set(auth(stranger))
        .send({ message: '  Zajímá mě krytí  ' })
        .expect(201);
      const inquiry = SubmitInquiryResponseSchema.parse(first.body);
      expect(inquiry).toMatchObject({
        offerId: created.body.id,
        animalName: 'Luna',
        regionId: 'jihomoravsky',
        message: 'Zajímá mě krytí',
        status: 'PENDING',
      });
      expect(first.body).not.toHaveProperty('senderBreederId');
      expect(first.body).not.toHaveProperty('contact');

      await request(fixture.fixed)
        .post(`/offers/${created.body.id}/inquiries`)
        .set(auth(stranger))
        .send({ message: 'Druhá zpráva' })
        .expect(409);

      const doc = await animals().findOne({
        _id: new Types.ObjectId(animalId),
      });
      const storedOffer = (doc?.offers as StoredOfferDocument[]).find(
        (offer) => offer._id.toString() === created.body.id,
      );
      expect(storedOffer).toBeDefined();
    });

    it('rejects an own offer and trims a blank message into validation 400', async () => {
      const animalId = await createAnimal(owner);
      const created = await post(fixture.fixed, owner, {
        animalId,
        regionId: 'praha',
      }).expect(201);

      await request(fixture.fixed)
        .post(`/offers/${created.body.id}/inquiries`)
        .set(auth(owner))
        .send({ message: 'Ahoj' })
        .expect(404);

      await request(fixture.fixed)
        .post(`/offers/${created.body.id}/inquiries`)
        .set(auth(stranger))
        .send({ message: '   ' })
        .expect(400);
    });

    it('lets exactly one of two concurrent inquiries of the same sender win, 20 times in a row', async () => {
      for (let round = 0; round < 20; round += 1) {
        const animalId = await createAnimal(owner);
        const created = await post(fixture.fixed, owner, {
          animalId,
          regionId: 'praha',
        }).expect(201);
        const responses = await Promise.all(
          ['První', 'Druhá'].map((message) =>
            request(fixture.fixed)
              .post(`/offers/${created.body.id}/inquiries`)
              .set(auth(stranger))
              .send({ message }),
          ),
        );
        expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
          201, 409,
        ]);
        expect(responses.find((r) => r.status === 409)!.body).toEqual({
          error: 'Inquiry is already pending',
        });

        const doc = await animals().findOne({
          _id: new Types.ObjectId(animalId),
        });
        const [stored] = doc?.offers as (StoredOfferDocument & {
          inquiries: unknown[];
        })[];
        expect(stored!.inquiries).toHaveLength(1);
      }
    });
  });
});
