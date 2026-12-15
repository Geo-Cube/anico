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

  it('lets exactly one of concurrent decisions on the same PENDING inquiry win, 10 times in a row', async () => {
    for (let round = 0; round < 10; round++) {
      const { animalId, offerId, inquiryId } = await offerWithPendingInquiry();
      // každý požadavek má jiný čas serveru, aby šlo poznat, čí decidedAt se uložilo
      const attempts = [
        { at: at(1_000), body: { decision: 'APPROVED', consent: true } },
        { at: at(2_000), body: { decision: 'REJECTED' } },
        { at: at(3_000), body: { decision: 'APPROVED', consent: true } },
      ];
      const responses = await Promise.all(
        attempts.map((attempt) =>
          decide(offerId, inquiryId, appAt(attempt.at))
            .set(auth(owner))
            .send(attempt.body),
        ),
      );

      expect(responses.map((res) => res.status).sort()).toEqual([
        200, 409, 409,
      ]);
      const winner = responses.find((res) => res.status === 200)!.body;
      const [stored] = await storedInquiries(animalId);
      expect(stored).toMatchObject({
        status: winner.status,
        decidedAt: new Date(winner.decidedAt),
      });
      const winnerIndex = responses.findIndex((res) => res.status === 200);
      expect(winner).toEqual({
        id: inquiryId,
        offerId,
        status: attempts[winnerIndex]!.body.decision,
        decidedAt: attempts[winnerIndex]!.at.toISOString(),
      });
    }
  });

  it('lets the owner approve several requesters of the same offer while the offer stays ACTIVE', async () => {
    const { animalId, offerId, inquiryId } = await offerWithPendingInquiry();
    const second = await request(fixture.fixed)
      .post(`/offers/${offerId}/inquiries`)
      .set(auth(bystander))
      .send({ message: 'Druhý zájemce' })
      .expect(201);

    for (const id of [inquiryId, second.body.id as string])
      await decide(offerId, id)
        .set(auth(owner))
        .send({ decision: 'APPROVED', consent: true })
        .expect(200);

    expect(await storedInquiries(animalId)).toMatchObject([
      { status: 'APPROVED', decidedAt: NOW },
      { status: 'APPROVED', decidedAt: NOW },
    ]);
    const detail = await request(fixture.fixed)
      .get(`/offers/${offerId}`)
      .set(auth(owner))
      .expect(200);
    expect(detail.body.status).toBe('ACTIVE');
  });

  it.each(['REJECTED', 'APPROVED'] as const)(
    'lets the requester send a new inquiry to the still active offer after %s',
    async (decision) => {
      const { animalId, offerId, inquiryId } = await offerWithPendingInquiry();
      const pendingDetail = await request(fixture.fixed)
        .get(`/offers/${offerId}`)
        .set(auth(stranger))
        .expect(200);
      expect(pendingDetail.body).toMatchObject({
        canSendInquiry: false,
        inquiryUnavailableReason: 'INQUIRY_PENDING',
      });

      await decide(offerId, inquiryId)
        .set(auth(owner))
        .send(
          decision === 'APPROVED' ? { decision, consent: true } : { decision },
        )
        .expect(200);

      // blokuje jen PENDING poptávka téhož odesílatele
      const decidedDetail = await request(fixture.fixed)
        .get(`/offers/${offerId}`)
        .set(auth(stranger))
        .expect(200);
      expect(decidedDetail.body).toMatchObject({
        canSendInquiry: true,
        inquiryUnavailableReason: null,
      });
      const again = await request(fixture.fixed)
        .post(`/offers/${offerId}/inquiries`)
        .set(auth(stranger))
        .send({ message: 'Zkouším to znovu' })
        .expect(201);
      expect(again.body.id).not.toBe(inquiryId);
      expect(await storedInquiries(animalId)).toMatchObject([
        { status: decision },
        { status: 'PENDING', decidedAt: null },
      ]);
    },
  );

  it('shows the decision to the requester in the sent list and detail and to the owner in the received list', async () => {
    const approved = await offerWithPendingInquiry();
    const rejected = await offerWithPendingInquiry();
    await decide(approved.offerId, approved.inquiryId)
      .set(auth(owner))
      .send({ decision: 'APPROVED', consent: true })
      .expect(200);
    await decide(rejected.offerId, rejected.inquiryId)
      .set(auth(owner))
      .send({ decision: 'REJECTED' })
      .expect(200);

    const sent = await request(fixture.fixed)
      .get('/inquiries/sent')
      .set(auth(stranger))
      .expect(200);
    const sentStatus = Object.fromEntries(
      sent.body.items.map((item: { id: string; status: string }) => [
        item.id,
        item.status,
      ]),
    );
    expect(sentStatus).toEqual({
      [approved.inquiryId]: 'APPROVED',
      [rejected.inquiryId]: 'REJECTED',
    });
    for (const [inquiryId, status] of [
      [approved.inquiryId, 'APPROVED'],
      [rejected.inquiryId, 'REJECTED'],
    ] as const) {
      const detail = await request(fixture.fixed)
        .get(`/inquiries/sent/${inquiryId}`)
        .set(auth(stranger))
        .expect(200);
      expect(detail.body).toMatchObject({
        status,
        decidedAt: NOW.toISOString(),
        expiredReason: null,
        offer: { status: 'ACTIVE', validTo: null },
      });
    }

    const received = await request(fixture.fixed)
      .get('/inquiries/received')
      .set(auth(owner))
      .expect(200);
    expect(received.body.pendingCount).toBe(0);
  });

  it('unlocks the contact for both participants only after approval, also after the offer is withdrawn', async () => {
    fixture.contactBook.set(owner.userId, {
      firstName: 'Olga',
      lastName: 'Vlastníková',
      emailAddress: 'olga@example.test',
      breedingStationName: 'Od Olgy',
    });
    fixture.contactBook.set(stranger.userId, {
      firstName: 'Petr',
      lastName: 'Zájemce',
      emailAddress: 'petr@example.test',
      breedingStationName: 'Od Petra',
    });
    const approved = await offerWithPendingInquiry();
    const rejected = await offerWithPendingInquiry();
    const contactOf = (inquiryId: string, identity: typeof owner) =>
      request(fixture.fixed)
        .get(`/inquiries/${inquiryId}/contact`)
        .set(auth(identity));

    expect(
      (await contactOf(approved.inquiryId, stranger).expect(409)).body,
    ).toMatchObject({ code: 'INQUIRY_NOT_APPROVED', status: 'PENDING' });

    await decide(approved.offerId, approved.inquiryId)
      .set(auth(owner))
      .send({ decision: 'APPROVED', consent: true })
      .expect(200);
    await decide(rejected.offerId, rejected.inquiryId)
      .set(auth(owner))
      .send({ decision: 'REJECTED' })
      .expect(200);
    await withdraw(fixture.fixed, approved.offerId, owner).expect(200);

    expect(
      (await contactOf(approved.inquiryId, stranger).expect(200)).body
        .counterparty,
    ).toMatchObject({ role: 'OFFER_OWNER', emailAddress: 'olga@example.test' });
    expect(
      (await contactOf(approved.inquiryId, owner).expect(200)).body
        .counterparty,
    ).toMatchObject({ role: 'REQUESTER', emailAddress: 'petr@example.test' });
    await contactOf(approved.inquiryId, bystander).expect(404);
    expect(
      (await contactOf(rejected.inquiryId, stranger).expect(409)).body,
    ).toMatchObject({ code: 'INQUIRY_NOT_APPROVED', status: 'REJECTED' });
  });

  it('answers 404 for an unknown inquiry of an own active offer that has no inquiries at all', async () => {
    const animalId = await createAnimal();
    const offerId = await storeOffer(animalId);

    await decide(offerId, newId())
      .set(auth(owner))
      .send({ decision: 'REJECTED' })
      .expect(404);
    expect(await storedOffers(animalId)).toHaveLength(1);
    expect(await storedInquiries(animalId)).toEqual([]);
  });
});
