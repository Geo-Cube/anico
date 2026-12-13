import { describe, expect, it, vi } from 'vitest';
import { AuthorizationError } from '@anico/auth';
import type {
  BreederContact,
  InquiryRecordStatus,
} from '@anico/shared-schemas';
import {
  inquiryCounterparty,
  type OfferRecord,
} from '../../src/modules/offers/domain/offer.js';
import type { InquiryContactSource } from '../../src/modules/offers/domain/ports.js';
import {
  NOW,
  at,
  HOUR,
  owner,
  stranger,
  third,
  record,
  memoryRepository,
  useCases,
  STATUS_FIELDS,
} from '../support/offer-fakes.js';

const INQUIRY_ID = 'c'.repeat(24);
const DECIDED_AT = at(-HOUR / 2);
/** Kontakty v breeder-service: `owner` vlastní nabídku, `stranger` poslal poptávku. */
const CONTACTS: Record<string, BreederContact> = {
  [owner.userId]: {
    firstName: 'Olga',
    lastName: 'Vlastníková',
    emailAddress: 'olga@example.test',
    breedingStationName: 'Od Olgy',
  },
  [stranger.userId]: {
    firstName: 'Petr',
    lastName: 'Poptávající',
    emailAddress: 'petr@example.test',
    breedingStationName: 'Od Petra',
  },
};

function setup(
  options: {
    status?: InquiryRecordStatus;
    offer?: Partial<OfferRecord>;
    isVerified?: (userId: string) => Promise<boolean>;
    findContact?: (breederId: string) => Promise<BreederContact | null>;
  } = {},
) {
  const { repository } = memoryRepository();
  const offer = record({ ownerUserId: owner.userId, ...options.offer });
  const source: InquiryContactSource = {
    inquiry: {
      id: INQUIRY_ID,
      offerId: offer.id,
      senderBreederId: stranger.userId,
      message: 'Zpráva poptávky',
      status: options.status ?? 'APPROVED',
      submittedAt: at(-HOUR),
      decidedAt: DECIDED_AT,
    },
    offer,
    animalName: 'Luna',
  };
  vi.mocked(repository.findInquiry).mockImplementation(async (id) =>
    id === INQUIRY_ID ? source : null,
  );
  const context = useCases(repository, {
    ...(options.isVerified && { isVerified: options.isVerified }),
    findContact: options.findContact ?? (async (id) => CONTACTS[id] ?? null),
  });
  const read = (id = INQUIRY_ID) => vi.fn(() => id);
  return { ...context, repository, source, read };
}

describe('UC-10 inquiryCounterparty', () => {
  const participants = {
    senderBreederId: stranger.userId,
    ownerUserId: owner.userId,
  };

  it('gives the sender the offer owner and the owner the sender', () => {
    expect(inquiryCounterparty(participants, stranger.userId)).toEqual({
      role: 'OFFER_OWNER',
      userId: owner.userId,
    });
    expect(inquiryCounterparty(participants, owner.userId)).toEqual({
      role: 'REQUESTER',
      userId: stranger.userId,
    });
  });

  it('returns null for anyone who is neither the sender nor the owner', () => {
    expect(inquiryCounterparty(participants, third.userId)).toBeNull();
  });
});

describe('UC-10 inquiry contact use case', () => {
  it('returns the owner contact to the sender and the sender contact to the owner', async () => {
    const asSender = setup();
    expect(
      await asSender.offers.inquiryContact(stranger, asSender.read()),
    ).toEqual({
      inquiry: asSender.source.inquiry,
      status: 'APPROVED',
      offer: asSender.source.offer,
      animalName: 'Luna',
      counterparty: { role: 'OFFER_OWNER', contact: CONTACTS[owner.userId] },
    });
    expect(asSender.contacts.find).toHaveBeenCalledExactlyOnceWith(
      owner.userId,
    );

    const asOwner = setup();
    expect(
      (await asOwner.offers.inquiryContact(owner, asOwner.read())).counterparty,
    ).toEqual({ role: 'REQUESTER', contact: CONTACTS[stranger.userId] });
    expect(asOwner.contacts.find).toHaveBeenCalledExactlyOnceWith(
      stranger.userId,
    );
  });

  it('answers a non-participant exactly like a missing inquiry and never reads a contact', async () => {
    const { offers, contacts, read } = setup();
    const foreign = await offers
      .inquiryContact(third, read())
      .catch((error: unknown) => error);
    const missing = await offers
      .inquiryContact(third, read('d'.repeat(24)))
      .catch((error: unknown) => error);
    for (const error of [foreign, missing])
      expect(error).toMatchObject({
        code: 'NOT_FOUND',
        message: 'Inquiry not found',
        details: { code: 'INQUIRY_NOT_FOUND' },
      });
    expect(foreign).toStrictEqual(missing);
    expect(contacts.find).not.toHaveBeenCalled();
  });

  it('checks identity and account verification before reading the id or the repository', async () => {
    const anonymous = setup();
    const anonymousRead = anonymous.read();
    await expect(
      anonymous.offers.inquiryContact(undefined, anonymousRead),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const unverified = setup({ isVerified: async () => false });
    const unverifiedRead = vi.fn(() => {
      throw new Error('id must not be read before verification');
    });
    await expect(
      unverified.offers.inquiryContact(stranger, unverifiedRead),
    ).rejects.toMatchObject({
      code: 'NOT_VERIFIED',
      details: { code: 'ACCOUNT_NOT_VERIFIED' },
    });

    const down = setup({
      isVerified: async () => {
        throw new Error('projection read failed');
      },
    });
    await expect(
      down.offers.inquiryContact(stranger, down.read()),
    ).rejects.toMatchObject({ code: 'VERIFICATION_UNAVAILABLE' });

    for (const s of [anonymous, unverified, down]) {
      expect(s.repository.findInquiry).not.toHaveBeenCalled();
      expect(s.contacts.find).not.toHaveBeenCalled();
    }
    expect(anonymousRead).not.toHaveBeenCalled();
    expect(unverifiedRead).not.toHaveBeenCalled();
  });

  it.each([
    ['PENDING', {}, 'PENDING'],
    ['REJECTED', {}, 'REJECTED'],
    ['EXPIRED', {}, 'EXPIRED'],
    ['PENDING', STATUS_FIELDS.WITHDRAWN, 'EXPIRED'],
    ['PENDING', STATUS_FIELDS.EXPIRED, 'EXPIRED'],
  ] as const)(
    'refuses a %s inquiry (offer %o) with only its effective status %s',
    async (stored, offer, effective) => {
      const { offers, contacts, read } = setup({ status: stored, offer });
      await expect(
        offers.inquiryContact(stranger, read()),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        details: { code: 'INQUIRY_NOT_APPROVED', status: effective },
      });
      expect(contacts.find).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['withdrawn', STATUS_FIELDS.WITHDRAWN],
    ['expired', STATUS_FIELDS.EXPIRED],
    ['scheduled', STATUS_FIELDS.SCHEDULED],
  ] as const)(
    'keeps an APPROVED inquiry readable when the offer is %s',
    async (_label, offer) => {
      const { offers, read } = setup({ offer });
      expect(
        (await offers.inquiryContact(stranger, read())).counterparty.contact,
      ).toEqual(CONTACTS[owner.userId]);
    },
  );

  it('answers CONTACT_UNAVAILABLE when breeder-service fails or has no verified profile', async () => {
    for (const findContact of [
      async () => {
        throw new Error('no responders');
      },
      async () => null,
    ]) {
      const { offers, read } = setup({ findContact });
      await expect(
        offers.inquiryContact(stranger, read()),
      ).rejects.toMatchObject({
        code: 'CONTACT_UNAVAILABLE',
        details: { code: 'CONTACT_UNAVAILABLE' },
      });
    }
  });

  it('reads the contact again on every call (no caching) and writes nothing', async () => {
    let email = 'olga@example.test';
    const { offers, repository, read } = setup({
      findContact: async (id) =>
        id === owner.userId
          ? { ...CONTACTS[owner.userId]!, emailAddress: email }
          : null,
    });
    const first = await offers.inquiryContact(stranger, read());
    email = 'olga.nova@example.test';
    const second = await offers.inquiryContact(stranger, read());
    expect(first.counterparty.contact.emailAddress).toBe('olga@example.test');
    expect(second.counterparty.contact.emailAddress).toBe(
      'olga.nova@example.test',
    );
    for (const write of [
      repository.append,
      repository.withdraw,
      repository.appendInquiry,
    ])
      expect(write).not.toHaveBeenCalled();
  });

  it('evaluates the offer state at the operation time', async () => {
    const now = vi.fn(() => NOW);
    const { repository } = memoryRepository();
    const offer = record({ validTo: at(HOUR) });
    vi.mocked(repository.findInquiry).mockResolvedValue({
      inquiry: {
        id: INQUIRY_ID,
        offerId: offer.id,
        senderBreederId: stranger.userId,
        message: 'Zpráva',
        status: 'PENDING',
        submittedAt: at(-HOUR),
        decidedAt: null,
      },
      offer,
      animalName: 'Luna',
    });
    const { offers } = useCases(repository, { now });
    await expect(
      offers.inquiryContact(stranger, () => INQUIRY_ID),
    ).rejects.toMatchObject({ details: { status: 'PENDING' } });
    now.mockReturnValue(at(2 * HOUR));
    await expect(
      offers.inquiryContact(stranger, () => INQUIRY_ID),
    ).rejects.toMatchObject({ details: { status: 'EXPIRED' } });
  });
});
