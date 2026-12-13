import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { DecideInquiryResponseSchema } from '@anico/shared-schemas';
import {
  setupOfferHttp,
  owner,
  stranger,
  unverified,
  bystander,
  NOW,
  at,
  HOUR,
  type StoredOfferDocument,
} from '../support/offer-http.js';

describe('US-09 HTTP s MongoDB', () => {
  const fixture = setupOfferHttp();
  const {
    newId,
    auth,
    appAt,
    createAnimal,
    storeOffer,
    storedOffers,
    storedInquiry,
    withdraw,
  } = fixture;

  const decide = (offerId: string, inquiryId: string, server = fixture.fixed) =>
    request(server).patch(`/offers/${offerId}/inquiries/${inquiryId}/decision`);

  const storedInquiries = async (animalId: string) =>
    (await storedOffers(animalId)).flatMap(
      (
        offer: StoredOfferDocument & { inquiries?: Record<string, unknown>[] },
      ) => offer.inquiries ?? [],
    );

  async function offerWithPendingInquiry(
    offerOverrides: Parameters<typeof storeOffer>[1] = {},
  ) {
    const animalId = await createAnimal();
    const offerId = await storeOffer(animalId, offerOverrides);
    const created = await request(fixture.fixed)
      .post(`/offers/${offerId}/inquiries`)
      .set(auth(stranger))
      .send({ message: 'Mám zájem o krytí' })
      .expect(201);
    return {
      animalId,
      offerId,
      inquiryId: created.body.id as string,
    };
  }

  it('approves a PENDING inquiry with consent: true, persists decidedAt and keeps offer and other inquiries untouched', async () => {
    const { animalId, offerId, inquiryId } = await offerWithPendingInquiry();
    const secondInquiry = await request(fixture.fixed)
      .post(`/offers/${offerId}/inquiries`)
      .set(auth(bystander))
      .send({ message: 'Druhý zájemce' })
      .expect(201);

    const res = await decide(offerId, inquiryId)
      .set(auth(owner))
      .send({ decision: 'APPROVED', consent: true })
      .expect(200);

    const parsed = DecideInquiryResponseSchema.parse(res.body);
    expect(parsed).toEqual({
      id: inquiryId,
      offerId,
      status: 'APPROVED',
      decidedAt: NOW.toISOString(),
    });

    const inquiries = await storedInquiries(animalId);
    expect(inquiries).toHaveLength(2);
    expect(inquiries[0]).toMatchObject({
      status: 'APPROVED',
      decidedAt: NOW,
    });
    expect(inquiries[1]).toMatchObject({
      status: 'PENDING',
      decidedAt: null,
    });

    const [offer] = await storedOffers(animalId);
    expect(offer?.withdrawn).not.toBe(true);
    expect(secondInquiry.body.status).toBe('PENDING');
  });

  it('rejects a PENDING inquiry without consent', async () => {
    const { animalId, offerId, inquiryId } = await offerWithPendingInquiry();

    const res = await decide(offerId, inquiryId)
      .set(auth(owner))
      .send({ decision: 'REJECTED' })
      .expect(200);

    expect(DecideInquiryResponseSchema.parse(res.body)).toEqual({
      id: inquiryId,
      offerId,
      status: 'REJECTED',
      decidedAt: NOW.toISOString(),
    });

    const [stored] = await storedInquiries(animalId);
    expect(stored).toMatchObject({
      status: 'REJECTED',
      decidedAt: NOW,
    });
  });

  it('accepts upper-case offerId and inquiryId', async () => {
    const { offerId, inquiryId } = await offerWithPendingInquiry();

    const res = await decide(offerId.toUpperCase(), inquiryId.toUpperCase())
      .set(auth(owner))
      .send({ decision: 'REJECTED' })
      .expect(200);

    expect(res.body).toEqual({
      id: inquiryId,
      offerId,
      status: 'REJECTED',
      decidedAt: NOW.toISOString(),
    });
  });

  it('rejects approval without consent: true and invalid input or ids with 400', async () => {
    const { offerId, inquiryId } = await offerWithPendingInquiry();

    await decide(offerId, inquiryId)
      .set(auth(owner))
      .send({ decision: 'APPROVED' })
      .expect(400);

    await decide(offerId, inquiryId)
      .set(auth(owner))
      .send({ decision: 'APPROVED', consent: false })
      .expect(400);

    await decide(offerId, inquiryId)
      .set(auth(owner))
      .send({ decision: 'REJECTED', unknownField: 123 })
      .expect(400);

    await decide('invalid-id', inquiryId)
      .set(auth(owner))
      .send({ decision: 'REJECTED' })
      .expect(400);

    await decide(offerId, 'invalid-id')
      .set(auth(owner))
      .send({ decision: 'REJECTED' })
      .expect(400);
  });

  it('answers 401 without identity and 403 for an unverified breeder', async () => {
    const { offerId, inquiryId } = await offerWithPendingInquiry();

    await decide(offerId, inquiryId).send({ decision: 'REJECTED' }).expect(401);

    await decide(offerId, inquiryId)
      .set(auth(unverified))
      .send({ decision: 'REJECTED' })
      .expect(403);
  });

  it('answers 404 for foreign offer, sender, bystander or nonexistent offer/inquiry', async () => {
    const { offerId, inquiryId } = await offerWithPendingInquiry();

    // Odesílatel poptávky ani cizí chovatel nesmí rozhodovat o cizí nabídce
    for (const actor of [stranger, bystander]) {
      await decide(offerId, inquiryId)
        .set(auth(actor))
        .send({ decision: 'REJECTED' })
        .expect(404);
    }

    // Neexistující offerId nebo inquiryId
    await decide(newId(), inquiryId)
      .set(auth(owner))
      .send({ decision: 'REJECTED' })
      .expect(404);

    await decide(offerId, newId())
      .set(auth(owner))
      .send({ decision: 'REJECTED' })
      .expect(404);
  });

  it('answers 409 for an already decided inquiry and 410 for an inactive offer', async () => {
    const { offerId, inquiryId } = await offerWithPendingInquiry();

    await decide(offerId, inquiryId)
      .set(auth(owner))
      .send({ decision: 'APPROVED', consent: true })
      .expect(200);

    // Opakované rozhodnutí selže 409
    await decide(offerId, inquiryId)
      .set(auth(owner))
      .send({ decision: 'REJECTED' })
      .expect(409);

    // Stažená nabídka selže 410
    const withdrawnCase = await offerWithPendingInquiry();
    await withdraw(fixture.fixed, withdrawnCase.offerId, owner).expect(200);
    await decide(withdrawnCase.offerId, withdrawnCase.inquiryId)
      .set(auth(owner))
      .send({ decision: 'REJECTED' })
      .expect(410);

    // Vypršelá nabídka selže 410
    const expiredAnimalId = await createAnimal();
    const expiredOfferId = await storeOffer(expiredAnimalId, {
      validFrom: at(-3 * HOUR),
      validTo: at(-HOUR),
    });
    const expiredCreated = await request(appAt(at(-2 * HOUR)))
      .post(`/offers/${expiredOfferId}/inquiries`)
      .set(auth(stranger))
      .send({ message: 'Mám zájem o krytí' })
      .expect(201);
    await decide(expiredOfferId, expiredCreated.body.id as string)
      .set(auth(owner))
      .send({ decision: 'REJECTED' })
      .expect(410);
  });

  it('answers 410 and leaves inquiry PENDING for an offer withdrawn only by the legacy flag', async () => {
    const animalId = await createAnimal();
    const inquiry = storedInquiry(stranger.userId, 'PENDING', null);
    const offerId = await storeOffer(animalId, {
      withdrawn: true,
      inquiries: [inquiry],
    });

    await decide(offerId, inquiry._id.toString())
      .set(auth(owner))
      .send({ decision: 'APPROVED', consent: true })
      .expect(410);

    const [stored] = await storedInquiries(animalId);
    expect(stored).toMatchObject({ status: 'PENDING', decidedAt: null });
  });

  it('rejects with 410 and leaves inquiry PENDING when offer expired in MongoDB $$NOW even if application clock is earlier', async () => {
    const earlierAppClock = at(-2 * HOUR);
    const expiredInMongo = at(-HOUR);

    const animalId = await createAnimal();
    const offerId = await storeOffer(animalId, {
      validFrom: at(-3 * HOUR),
      validTo: expiredInMongo,
    });

    const created = await request(appAt(earlierAppClock))
      .post(`/offers/${offerId}/inquiries`)
      .set(auth(stranger))
      .send({ message: 'Mám zájem o krytí' })
      .expect(201);

    await decide(offerId, created.body.id as string, appAt(earlierAppClock))
      .set(auth(owner))
      .send({ decision: 'APPROVED', consent: true })
      .expect(410);

    const [stored] = await storedInquiries(animalId);
    expect(stored).toMatchObject({
      status: 'PENDING',
      decidedAt: null,
    });
  });
});
