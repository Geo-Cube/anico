import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  InquiryContactSchema,
  type BreederContact,
  type InquiryRecordStatus,
} from '@anico/shared-schemas';
import {
  setupOfferHttp,
  owner,
  stranger,
  unverified,
  bystander,
  NOW,
  at,
  HOUR,
  FAR_PAST,
  type StoredOfferDocument,
} from '../support/offer-http.js';

/** Aktuální profily v breeder-service; `breedingStationNumber` se nesmí dostat do odpovědi. */
const OWNER_CONTACT: BreederContact = {
  firstName: 'Olga',
  lastName: 'Vlastníková',
  emailAddress: 'olga@example.test',
  breedingStationName: 'Chovatelská stanice Od Olgy',
};
const SENDER_CONTACT: BreederContact = {
  firstName: 'Petr',
  lastName: 'Poptávající',
  emailAddress: 'petr@example.test',
  breedingStationName: 'Od Petra',
};
const DECIDED_AT = at(-HOUR);
const NOT_FOUND = { error: 'Inquiry not found', code: 'INQUIRY_NOT_FOUND' };

describe('UC-10 GET /inquiries/:inquiryId/contact (HTTP s MongoDB)', () => {
  const fixture = setupOfferHttp();
  const {
    newId,
    auth,
    appAt,
    createAnimal,
    storeOffer,
    storedOffers,
    storedInquiry,
    contactBook,
    contactLookups,
  } = fixture;

  const contactOf = (inquiryId: string, identity = stranger) =>
    request(fixture.fixed)
      .get(`/inquiries/${inquiryId}/contact`)
      .set(auth(identity));

  /** Nabídka vlastníka `owner` s poptávkou chovatele `stranger` v daném stavu. */
  async function inquiryWith(
    status: InquiryRecordStatus,
    offer: Partial<StoredOfferDocument> = {},
  ) {
    contactBook.set(owner.userId, OWNER_CONTACT);
    contactBook.set(stranger.userId, SENDER_CONTACT);
    const animalId = await createAnimal(owner);
    const inquiry = storedInquiry(
      stranger.userId,
      status,
      status === 'APPROVED' || status === 'REJECTED' ? DECIDED_AT : null,
    );
    const offerId = await storeOffer(animalId, {
      ...offer,
      inquiries: [inquiry],
    });
    return { animalId, offerId, inquiryId: inquiry._id.toString() };
  }

  it('returns the offer owner contact to the sender (OFFER_OWNER)', async () => {
    const { offerId, inquiryId } = await inquiryWith('APPROVED');

    const res = await contactOf(inquiryId, stranger).expect(200);

    expect(res.body).toStrictEqual({
      inquiry: {
        id: inquiryId,
        status: 'APPROVED',
        submittedAt: FAR_PAST.toISOString(),
        decidedAt: DECIDED_AT.toISOString(),
      },
      offer: { id: offerId, regionId: 'praha' },
      animal: { name: 'Luna' },
      counterparty: { role: 'OFFER_OWNER', ...OWNER_CONTACT },
    });
    expect(contactLookups).toEqual([owner.userId]);
  });

  it('returns the sender contact to the offer owner (REQUESTER)', async () => {
    const { inquiryId } = await inquiryWith('APPROVED');

    const res = await contactOf(inquiryId, owner).expect(200);

    expect(res.body.counterparty).toStrictEqual({
      role: 'REQUESTER',
      ...SENDER_CONTACT,
    });
    expect(contactLookups).toEqual([stranger.userId]);
  });

  it('returns only whitelisted fields, no ids, message, station number or other personal data', async () => {
    const { inquiryId } = await inquiryWith('APPROVED');
    // profil v breeder-service může nést víc; adaptér ani DTO to nesmí propustit
    contactBook.set(owner.userId, {
      ...OWNER_CONTACT,
      breedingStationNumber: 'SENTINEL-CISLO-STANICE',
      phone: '+420 600 000 000',
      address: 'SENTINEL-ADRESA',
      breederId: owner.userId,
    } as BreederContact);

    const res = await contactOf(inquiryId).expect(200);

    expect(InquiryContactSchema.parse(res.body)).toStrictEqual(res.body);
    expect(Object.keys(res.body).sort()).toEqual([
      'animal',
      'counterparty',
      'inquiry',
      'offer',
    ]);
    expect(Object.keys(res.body.inquiry).sort()).toEqual([
      'decidedAt',
      'id',
      'status',
      'submittedAt',
    ]);
    expect(Object.keys(res.body.offer).sort()).toEqual(['id', 'regionId']);
    expect(Object.keys(res.body.animal)).toEqual(['name']);
    expect(Object.keys(res.body.counterparty).sort()).toEqual([
      'breedingStationName',
      'emailAddress',
      'firstName',
      'lastName',
      'role',
    ]);
    const json = JSON.stringify(res.body);
    for (const leak of [
      'SENTINEL',
      '+420',
      'Zpráva poptávky',
      owner.userId,
      stranger.userId,
    ])
      expect(json).not.toContain(leak);
  });

  it.each(['PENDING', 'REJECTED', 'EXPIRED'] as const)(
    'answers 409 with only the current status for a %s inquiry, to both participants',
    async (status) => {
      const { inquiryId } = await inquiryWith(status);
      for (const reader of [stranger, owner])
        expect(
          (await contactOf(inquiryId, reader).expect(409)).body,
        ).toStrictEqual({
          error: 'Inquiry is not approved',
          code: 'INQUIRY_NOT_APPROVED',
          status,
        });
      expect(contactLookups).toEqual([]);
    },
  );

  it('derives EXPIRED for a PENDING inquiry of an ended offer', async () => {
    const { inquiryId } = await inquiryWith('PENDING', { withdrawn: true });
    expect((await contactOf(inquiryId).expect(409)).body.status).toBe(
      'EXPIRED',
    );
  });

  it('answers a verified non-participant with the same 404 as an unknown id, without a contact lookup', async () => {
    const { inquiryId } = await inquiryWith('APPROVED');

    const foreign = await contactOf(inquiryId, bystander).expect(404);
    const unknown = await contactOf(newId(), bystander).expect(404);

    expect(foreign.body).toStrictEqual(NOT_FOUND);
    expect(unknown.body).toStrictEqual(NOT_FOUND);
    expect(foreign.headers['content-type']).toBe(
      unknown.headers['content-type'],
    );
    expect(foreign.headers['content-length']).toBe(
      unknown.headers['content-length'],
    );
    expect(contactLookups).toEqual([]);
  });

  it('answers 404 for an unknown id', async () => {
    expect((await contactOf(newId()).expect(404)).body).toStrictEqual(
      NOT_FOUND,
    );
  });

  it('returns the contact of an approved inquiry stored without a decision time with decidedAt null', async () => {
    contactBook.set(owner.userId, OWNER_CONTACT);
    const animalId = await createAnimal(owner);
    const inquiry = storedInquiry(stranger.userId, 'APPROVED', null);
    await storeOffer(animalId, { inquiries: [inquiry] });

    const res = await contactOf(inquiry._id.toString()).expect(200);

    expect(InquiryContactSchema.parse(res.body).inquiry).toStrictEqual({
      id: inquiry._id.toString(),
      status: 'APPROVED',
      submittedAt: FAR_PAST.toISOString(),
      decidedAt: null,
    });
    expect(res.body.counterparty).toMatchObject(OWNER_CONTACT);
  });

  it.each(['xyz', 'g'.repeat(24), 'a'.repeat(25)])(
    'answers 400 INVALID_INQUIRY_ID for %s',
    async (id) => {
      expect((await contactOf(id).expect(400)).body).toStrictEqual({
        error: 'Invalid inquiry id',
        code: 'INVALID_INQUIRY_ID',
      });
    },
  );

  it('accepts an upper-case id', async () => {
    const { inquiryId } = await inquiryWith('APPROVED');
    const res = await contactOf(inquiryId.toUpperCase()).expect(200);
    expect(res.body.inquiry.id).toBe(inquiryId);
  });

  it('answers 403 ACCOUNT_NOT_VERIFIED to an unverified account, before validating the id', async () => {
    const { inquiryId } = await inquiryWith('APPROVED');
    for (const id of [inquiryId, 'xyz'])
      expect((await contactOf(id, unverified).expect(403)).body).toStrictEqual({
        error: 'Breeder is not verified',
        code: 'ACCOUNT_NOT_VERIFIED',
      });
    expect(contactLookups).toEqual([]);
  });

  it('answers 401 without a signed identity, also with forged x-user-* headers', async () => {
    const { inquiryId } = await inquiryWith('APPROVED');
    await request(fixture.fixed)
      .get(`/inquiries/${inquiryId}/contact`)
      .expect(401);
    await request(fixture.fixed)
      .get(`/inquiries/${inquiryId}/contact`)
      .set({ 'x-user-id': stranger.userId, 'x-user-roles': 'breeder' })
      .expect(401);
    expect(contactLookups).toEqual([]);
  });

  it.each([
    ['withdrawn', { withdrawn: true }],
    ['expired', { validFrom: at(-48 * HOUR), validTo: at(-HOUR) }],
  ] as const)(
    'returns the contact after the offer was %s',
    async (_label, offer) => {
      const { inquiryId } = await inquiryWith('APPROVED', offer);
      const res = await contactOf(inquiryId).expect(200);
      expect(res.body.counterparty).toMatchObject(OWNER_CONTACT);
    },
  );

  it('returns the contact for an archived animal', async () => {
    const { animalId, inquiryId } = await inquiryWith('APPROVED');
    await request(fixture.app)
      .post(`/animals/${animalId}/archive`)
      .set(auth(owner))
      .expect(200);
    await contactOf(inquiryId).expect(200);
  });

  it('returns the current e-mail after the counterparty changes it', async () => {
    const { inquiryId } = await inquiryWith('APPROVED');
    expect(
      (await contactOf(inquiryId).expect(200)).body.counterparty.emailAddress,
    ).toBe('olga@example.test');

    contactBook.set(owner.userId, {
      ...OWNER_CONTACT,
      emailAddress: 'olga.nova@example.test',
    });

    expect(
      (await contactOf(inquiryId).expect(200)).body.counterparty.emailAddress,
    ).toBe('olga.nova@example.test');
  });

  it('answers 503 CONTACT_UNAVAILABLE when breeder-service cannot answer', async () => {
    const { inquiryId } = await inquiryWith('APPROVED');
    fixture.contactsDown = true;
    expect((await contactOf(inquiryId).expect(503)).body).toStrictEqual({
      error: 'Contact unavailable',
      code: 'CONTACT_UNAVAILABLE',
    });
  });

  it('sets Cache-Control: no-store on every response', async () => {
    const { inquiryId } = await inquiryWith('APPROVED');
    const pending = await inquiryWith('PENDING');
    const responses = [
      await contactOf(inquiryId).expect(200),
      await request(fixture.fixed)
        .get(`/inquiries/${inquiryId}/contact`)
        .expect(401),
      await contactOf(inquiryId, unverified).expect(403),
      await contactOf('xyz').expect(400),
      await contactOf(newId()).expect(404),
      await contactOf(pending.inquiryId).expect(409),
    ];
    fixture.contactsDown = true;
    responses.push(await contactOf(inquiryId).expect(503));
    for (const res of responses)
      expect(res.headers['cache-control'], `${res.status}`).toBe('no-store');
  });

  it('writes nothing and logs neither names nor e-mails', async () => {
    const { animalId, inquiryId } = await inquiryWith('APPROVED');
    const before = await storedOffers(animalId);
    const lines: string[] = [];
    const logged = appAt(
      NOW,
      pino({ level: 'trace' }, { write: (line: string) => lines.push(line) }),
    );

    await request(logged)
      .get(`/inquiries/${inquiryId}/contact`)
      .set(auth(stranger))
      .expect(200);

    expect(await storedOffers(animalId)).toEqual(before);
    const log = lines.join('\n');
    expect(log).toContain(inquiryId);
    for (const value of Object.values(OWNER_CONTACT))
      expect(log).not.toContain(value);
  });
});
