import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  ReceivedInquiryDetailSchema,
  ReceivedInquiryListSchema,
  SentInquiryDetailSchema,
  SentInquiryListSchema,
} from '@anico/shared-schemas';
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
  SENTINEL,
  type StoredOfferDocument,
} from '../support/offer-http.js';

describe('US-08 HTTP poptávky', () => {
  const fixture = setupOfferHttp();
  const { animals, auth, appAt, createAnimal, storeOffer, storedOffers } =
    fixture;

  const submittedInquiry = async (
    sender = stranger,
    offerState: Partial<StoredOfferDocument> = { validTo: at(HOUR) },
  ) => {
    const animalId = await createAnimal(owner);
    const offerId = await storeOffer(animalId, offerState);
    const response = await request(fixture.fixed)
      .post(`/offers/${offerId}/inquiries`)
      .set(auth(sender))
      .send({ message: SENTINEL.inquiryMessage })
      .expect(201);
    return {
      animalId,
      offerId,
      inquiryId: response.body.id as string,
    };
  };

  const receivedList = (identity = owner, target = fixture.fixed) =>
    request(target).get('/inquiries/received').set(auth(identity));
  const sentList = (identity = stranger, target = fixture.fixed) =>
    request(target).get('/inquiries/sent').set(auth(identity));

  it('returns only received records, pending count and a privacy-safe detail to the offer owner', async () => {
    const { offerId, inquiryId, animalId } = await submittedInquiry();
    const before = await storedOffers(animalId);

    const list = ReceivedInquiryListSchema.parse(
      (await receivedList().expect(200)).body,
    );
    expect(list).toMatchObject({
      pendingCount: 1,
      items: [
        {
          id: inquiryId,
          offerId,
          animalName: 'Luna',
          regionId: 'praha',
          senderVerified: true,
          status: 'PENDING',
        },
      ],
    });
    expect(list.items[0]).not.toHaveProperty('message');

    const detailResponse = await request(fixture.fixed)
      .get(`/inquiries/received/${inquiryId}`)
      .set(auth(owner))
      .expect(200);
    const detail = ReceivedInquiryDetailSchema.parse(detailResponse.body);
    expect(detail).toMatchObject({
      id: inquiryId,
      offerId,
      message: SENTINEL.inquiryMessage,
      status: 'PENDING',
      decidedAt: null,
      senderVerified: true,
      animal: { name: 'Luna', species: 'dog' },
      offer: { id: offerId, regionId: 'praha', status: 'ACTIVE' },
    });
    for (const key of [
      'senderBreederId',
      'firstName',
      'lastName',
      'email',
      'breedingStationName',
      'breedingStationNumber',
      'contact',
    ])
      expect(detailResponse.body).not.toHaveProperty(key);
    expect(JSON.stringify(detailResponse.body)).not.toContain(stranger.userId);
    expect(await storedOffers(animalId)).toEqual(before);
  });

  it('paginates both lists in database order and counts pending across all received pages', async () => {
    const olderPending = await submittedInquiry();
    const newerPending = await submittedInquiry();
    const newestExpired = await submittedInquiry();
    const records = [
      [olderPending, at(-3 * HOUR)],
      [newerPending, at(-2 * HOUR)],
      [newestExpired, at(-HOUR)],
    ] as const;
    for (const [record, submittedAt] of records) {
      await animals().updateOne(
        {
          _id: new Types.ObjectId(record.animalId),
          'offers._id': new Types.ObjectId(record.offerId),
        },
        {
          $set: {
            'offers.$.inquiries.0.submittedAt': submittedAt,
            ...(record === newestExpired && { 'offers.$.validTo': at(-1) }),
          },
        },
      );
    }

    const firstReceived = ReceivedInquiryListSchema.parse(
      (await receivedList().query({ limit: 1 }).expect(200)).body,
    );
    expect(firstReceived.items.map((item) => item.id)).toEqual([
      newestExpired.inquiryId,
    ]);
    expect(firstReceived.pendingCount).toBe(2);
    expect(firstReceived.nextCursor).not.toBeNull();
    expect(firstReceived.items[0]).not.toHaveProperty('message');

    const secondReceived = ReceivedInquiryListSchema.parse(
      (
        await receivedList()
          .query({ limit: 1, before: firstReceived.nextCursor! })
          .expect(200)
      ).body,
    );
    expect(secondReceived.items.map((item) => item.id)).toEqual([
      newerPending.inquiryId,
    ]);
    expect(secondReceived.pendingCount).toBe(2);
    const thirdReceived = ReceivedInquiryListSchema.parse(
      (
        await receivedList()
          .query({ limit: 1, before: secondReceived.nextCursor! })
          .expect(200)
      ).body,
    );
    expect(thirdReceived.items.map((item) => item.id)).toEqual([
      olderPending.inquiryId,
    ]);
    expect(thirdReceived.nextCursor).toBeNull();
    expect(
      [
        ...firstReceived.items,
        ...secondReceived.items,
        ...thirdReceived.items,
      ].map((item) => item.id),
    ).toHaveLength(3);

    const firstSent = SentInquiryListSchema.parse(
      (await sentList().query({ limit: 1 }).expect(200)).body,
    );
    expect(firstSent.items.map((item) => item.id)).toEqual([
      newerPending.inquiryId,
    ]);
    expect(firstSent.nextCursor).not.toBeNull();
    const secondSent = SentInquiryListSchema.parse(
      (
        await sentList()
          .query({ limit: 1, before: firstSent.nextCursor! })
          .expect(200)
      ).body,
    );
    expect(secondSent.items.map((item) => item.id)).toEqual([
      olderPending.inquiryId,
    ]);
    const thirdSent = SentInquiryListSchema.parse(
      (
        await sentList()
          .query({ limit: 1, before: secondSent.nextCursor! })
          .expect(200)
      ).body,
    );
    expect(thirdSent.items.map((item) => item.id)).toEqual([
      newestExpired.inquiryId,
    ]);
    expect(thirdSent.nextCursor).toBeNull();
    expect(
      [...firstSent.items, ...secondSent.items, ...thirdSent.items].map(
        (item) => item.id,
      ),
    ).toHaveLength(3);
  });

  it('pages the sent list through several decided inquiries after the pending ones without gaps or repeats', async () => {
    const pending = await submittedInquiry();
    const approved = await submittedInquiry();
    const rejected = await submittedInquiry();
    for (const [record, submittedAt] of [
      [pending, at(-3 * HOUR)],
      [approved, at(-2 * HOUR)],
      [rejected, at(-HOUR)],
    ] as const)
      await animals().updateOne(
        {
          _id: new Types.ObjectId(record.animalId),
          'offers._id': new Types.ObjectId(record.offerId),
        },
        { $set: { 'offers.$.inquiries.0.submittedAt': submittedAt } },
      );
    await request(fixture.fixed)
      .patch(
        `/offers/${approved.offerId}/inquiries/${approved.inquiryId}/decision`,
      )
      .set(auth(owner))
      .send({ decision: 'APPROVED', consent: true })
      .expect(200);
    await request(fixture.fixed)
      .patch(
        `/offers/${rejected.offerId}/inquiries/${rejected.inquiryId}/decision`,
      )
      .set(auth(owner))
      .send({ decision: 'REJECTED' })
      .expect(200);

    const pages: { id: string; status: string }[][] = [];
    let before: string | null | undefined;
    do {
      const page = SentInquiryListSchema.parse(
        (
          await sentList()
            .query({ limit: 1, ...(before && { before }) })
            .expect(200)
        ).body,
      );
      pages.push(page.items);
      before = page.nextCursor;
    } while (before && pages.length < 5);

    expect(pages.flat().map(({ id, status }) => [id, status])).toEqual([
      [pending.inquiryId, 'PENDING'],
      [rejected.inquiryId, 'REJECTED'],
      [approved.inquiryId, 'APPROVED'],
    ]);
    expect(pages).toHaveLength(3);
  });

  it('keeps the sent-list order of the first page while inquiries expire, are decided or withdrawn', async () => {
    const expiring = await submittedInquiry(stranger, {
      validTo: at(10 * MINUTE),
    });
    const decided = await submittedInquiry(stranger, { validTo: at(DAY) });
    const withdrawn = await submittedInquiry(stranger, { validTo: at(DAY) });
    const closed = await submittedInquiry(stranger, { validTo: at(DAY) });
    const inquiry = (record: typeof expiring) => ({
      _id: new Types.ObjectId(record.animalId),
      'offers._id': new Types.ObjectId(record.offerId),
    });
    for (const [record, submittedAt] of [
      [expiring, at(-HOUR)],
      [decided, at(-2 * HOUR)],
      [withdrawn, at(-3 * HOUR)],
      [closed, at(-30 * MINUTE)],
    ] as const)
      await animals().updateOne(inquiry(record), {
        $set: { 'offers.$.inquiries.0.submittedAt': submittedAt },
      });
    await animals().updateOne(inquiry(closed), {
      $set: { 'offers.$.validTo': at(-1) },
    });

    const page = async (target: typeof fixture.fixed, before?: string) =>
      SentInquiryListSchema.parse(
        (
          await sentList(stranger, target)
            .query({ limit: 1, ...(before && { before }) })
            .expect(200)
        ).body,
      );
    const first = await page(fixture.fixed);
    expect(first.items).toMatchObject([
      { id: expiring.inquiryId, status: 'PENDING' },
    ]);

    // Po první stránce: nabídka vyprší a vlastník rozhodne a jinou nabídku stáhne se
    // stejným časem, jaký měla první stránka (zápis dokončený až po jejím čtení).
    const later = appAt(at(20 * MINUTE));
    await animals().updateOne(inquiry(decided), {
      $set: {
        'offers.$.inquiries.0.status': 'APPROVED',
        'offers.$.inquiries.0.decidedAt': NOW,
      },
    });
    await request(fixture.fixed)
      .post(`/offers/${withdrawn.offerId}/withdraw`)
      .set(auth(owner))
      .expect(200);

    const rest = [];
    let cursor = first.nextCursor;
    while (cursor) {
      const next = await page(later, cursor);
      rest.push(...next.items);
      cursor = next.nextCursor;
    }
    expect(rest).toMatchObject([
      { id: decided.inquiryId, status: 'APPROVED' },
      { id: withdrawn.inquiryId, status: 'EXPIRED' },
      { id: closed.inquiryId, status: 'EXPIRED' },
    ]);

    const fresh = await page(later);
    expect(fresh.items).toMatchObject([{ id: closed.inquiryId }]);
  });

  it('rejects an expired or foreign sent-list cursor so the client reloads the list', async () => {
    await submittedInquiry();
    await submittedInquiry();
    const first = SentInquiryListSchema.parse(
      (await sentList().query({ limit: 1 }).expect(200)).body,
    );
    const expired = {
      error: 'Inquiry list cursor expired; reload the first page',
    };

    await sentList(stranger, appAt(at(2 * HOUR)))
      .query({ limit: 1, before: first.nextCursor! })
      .expect(409, expired);
    await sentList(bystander)
      .query({ limit: 1, before: first.nextCursor! })
      .expect(409, expired);
  });

  it('rejects invalid inquiry-list pagination query parameters', async () => {
    await receivedList().query({ limit: 101 }).expect(400);
    await sentList().query({ before: 'invalid' }).expect(400);
  });

  it('returns sent items with pending first and gives the sender its detail only', async () => {
    const pending = await submittedInquiry();
    const withdrawn = await submittedInquiry();
    const elapsed = await submittedInquiry();
    await request(fixture.fixed)
      .post(`/offers/${withdrawn.offerId}/withdraw`)
      .set(auth(owner))
      .expect(200);
    await fixture.connection.db!.collection('animals').updateOne(
      {
        _id: new Types.ObjectId(elapsed.animalId),
        'offers._id': new Types.ObjectId(elapsed.offerId),
      },
      { $set: { 'offers.$.validTo': at(-1) } },
    );
    await fixture.connection.db!.collection('animals').updateOne(
      {
        _id: new Types.ObjectId(withdrawn.animalId),
        'offers._id': new Types.ObjectId(withdrawn.offerId),
      },
      { $set: { 'offers.$.inquiries.0.submittedAt': at(-HOUR) } },
    );
    await fixture.connection.db!.collection('animals').updateOne(
      {
        _id: new Types.ObjectId(elapsed.animalId),
        'offers._id': new Types.ObjectId(elapsed.offerId),
      },
      { $set: { 'offers.$.inquiries.0.submittedAt': at(-2 * HOUR) } },
    );

    const list = SentInquiryListSchema.parse(
      (await sentList().expect(200)).body,
    );
    expect(list.items.map((item) => item.id)).toEqual([
      pending.inquiryId,
      withdrawn.inquiryId,
      elapsed.inquiryId,
    ]);
    const expiredById = new Map(
      list.items.slice(1).map((item) => [item.id, item.expiredReason]),
    );
    expect(expiredById.get(withdrawn.inquiryId)).toBe('OFFER_WITHDRAWN');
    expect(expiredById.get(elapsed.inquiryId)).toBe('OFFER_EXPIRED');
    expect(list.items[0]?.animal).toMatchObject({
      name: 'Luna',
      species: 'dog',
    });

    const detailResponse = await request(fixture.fixed)
      .get(`/inquiries/sent/${withdrawn.inquiryId}`)
      .set(auth(stranger))
      .expect(200);
    expect(SentInquiryDetailSchema.parse(detailResponse.body)).toMatchObject({
      id: withdrawn.inquiryId,
      status: 'EXPIRED',
      expiredReason: 'OFFER_WITHDRAWN',
      message: SENTINEL.inquiryMessage,
      offer: { id: withdrawn.offerId, status: 'WITHDRAWN' },
    });
    for (const key of ['senderBreederId', 'ownerUserId', 'contact', 'email'])
      expect(detailResponse.body).not.toHaveProperty(key);
    expect(JSON.stringify(detailResponse.body)).not.toContain(owner.userId);
  });

  it('shows decided statuses and decision time without adding approval actions', async () => {
    const { animalId, offerId, inquiryId } = await submittedInquiry();
    const decidedAt = at(30 * 60_000);
    await animals().updateOne(
      {
        _id: new Types.ObjectId(animalId),
        'offers._id': new Types.ObjectId(offerId),
      },
      {
        $set: {
          'offers.$[offer].inquiries.$[inquiry].status': 'APPROVED',
          'offers.$[offer].inquiries.$[inquiry].decidedAt': decidedAt,
        },
      },
      {
        arrayFilters: [
          { 'offer._id': new Types.ObjectId(offerId) },
          { 'inquiry._id': new Types.ObjectId(inquiryId) },
        ],
      },
    );

    const received = await request(fixture.fixed)
      .get(`/inquiries/received/${inquiryId}`)
      .set(auth(owner))
      .expect(200);
    expect(received.body).toMatchObject({
      status: 'APPROVED',
      decidedAt: decidedAt.toISOString(),
    });
    const sent = await request(fixture.fixed)
      .get(`/inquiries/sent/${inquiryId}`)
      .set(auth(stranger))
      .expect(200);
    expect(sent.body).toMatchObject({
      status: 'APPROVED',
      decidedAt: decidedAt.toISOString(),
    });
    await request(fixture.fixed)
      .get(`/offers/${offerId}/inquiries/${inquiryId}`)
      .set(auth(stranger))
      .expect(409, {
        error: 'Inquiry has been decided; use the sent inquiry detail',
      });
    expect(
      ReceivedInquiryListSchema.parse((await receivedList().expect(200)).body)
        .pendingCount,
    ).toBe(0);
  });

  it('reads the sender verification badge from the current projection', async () => {
    const { inquiryId } = await submittedInquiry();
    await fixture.verifiedBreeders().deleteOne({ breederId: stranger.userId });

    const response = await request(fixture.fixed)
      .get(`/inquiries/received/${inquiryId}`)
      .set(auth(owner))
      .expect(200);

    expect(response.body.senderVerified).toBe(false);
  });

  it('hides foreign records and requires an authenticated verified breeder', async () => {
    const { inquiryId } = await submittedInquiry();
    for (const reader of [stranger, bystander, unverified]) {
      await request(fixture.fixed)
        .get(`/inquiries/received/${inquiryId}`)
        .set(auth(reader))
        .expect(reader === unverified ? 403 : 404);
      await request(fixture.fixed)
        .get(`/inquiries/sent/${inquiryId}`)
        .set(auth(reader))
        .expect(reader === unverified ? 403 : reader === stranger ? 200 : 404);
    }
    // majitel nabídky není odesílatel: odeslaná poptávka pro něj neexistuje
    await request(fixture.fixed)
      .get(`/inquiries/sent/${inquiryId}`)
      .set(auth(owner))
      .expect(404, { error: 'Inquiry not found' });

    await request(fixture.fixed).get('/inquiries/received').expect(401);
    await request(fixture.fixed)
      .get('/inquiries/sent')
      .set(auth(unverified))
      .expect(403);

    const unknownId = new Types.ObjectId().toString();
    await request(fixture.fixed)
      .get(`/inquiries/received/${unknownId}`)
      .set(auth(owner))
      .expect(404, { error: 'Inquiry not found' });
  });

  it('derives expired status and reason on read without persisting an expiration', async () => {
    const { animalId, offerId, inquiryId } = await submittedInquiry();
    const before = await storedOffers(animalId);
    const readAtExpiry = appAt(at(HOUR));

    const detail = await request(readAtExpiry)
      .get(`/inquiries/sent/${inquiryId}`)
      .set(auth(stranger))
      .expect(200);

    expect(detail.body).toMatchObject({
      status: 'EXPIRED',
      expiredReason: 'OFFER_EXPIRED',
      offer: { id: offerId, status: 'EXPIRED' },
    });
    expect(await storedOffers(animalId)).toEqual(before);
  });
});
