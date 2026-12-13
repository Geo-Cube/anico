import { describe, expect, it, vi } from 'vitest';
import { type DecideInquiryInput } from '@anico/shared-schemas';
import {
  NOW,
  owner,
  stranger,
  ANIMAL_ID,
  record,
  memoryRepository,
  useCases,
} from '../support/offer-fakes.js';

const OFFER_ID = 'e'.repeat(24);
const INQUIRY_ID = 'f'.repeat(24);

describe('US-09 decide inquiry', () => {
  const ownOffer = () =>
    record({
      id: OFFER_ID,
      ownerUserId: owner.userId,
    });

  it('approves a PENDING inquiry with mandatory consent and returns decided inquiry', async () => {
    const { repository } = memoryRepository([
      { animalId: ANIMAL_ID, ownerUserId: owner.userId, offers: [ownOffer()] },
    ]);
    vi.mocked(repository.decideInquiry).mockResolvedValue({
      kind: 'decided',
      inquiry: {
        id: INQUIRY_ID,
        offerId: OFFER_ID,
        status: 'APPROVED',
        decidedAt: NOW.toISOString(),
      },
    });
    const readInput = vi.fn(async (): Promise<DecideInquiryInput> => ({
      decision: 'APPROVED',
      consent: true,
    }));

    const decided = await useCases(repository).offers.decideInquiry(
      owner,
      OFFER_ID,
      INQUIRY_ID,
      readInput,
    );

    expect(readInput).toHaveBeenCalledTimes(1);
    expect(repository.decideInquiry).toHaveBeenCalledWith({
      offerId: OFFER_ID,
      inquiryId: INQUIRY_ID,
      ownerUserId: owner.userId,
      decision: 'APPROVED',
      decidedAt: NOW,
    });
    expect(decided).toEqual({
      id: INQUIRY_ID,
      offerId: OFFER_ID,
      status: 'APPROVED',
      decidedAt: NOW.toISOString(),
    });
  });

  it('rejects a PENDING inquiry without consent', async () => {
    const { repository } = memoryRepository([
      { animalId: ANIMAL_ID, ownerUserId: owner.userId, offers: [ownOffer()] },
    ]);
    vi.mocked(repository.decideInquiry).mockResolvedValue({
      kind: 'decided',
      inquiry: {
        id: INQUIRY_ID,
        offerId: OFFER_ID,
        status: 'REJECTED',
        decidedAt: NOW.toISOString(),
      },
    });

    const decided = await useCases(repository).offers.decideInquiry(
      owner,
      OFFER_ID,
      INQUIRY_ID,
      async () => ({ decision: 'REJECTED' }),
    );

    expect(decided.status).toBe('REJECTED');
    expect(repository.decideInquiry).toHaveBeenCalledWith({
      offerId: OFFER_ID,
      inquiryId: INQUIRY_ID,
      ownerUserId: owner.userId,
      decision: 'REJECTED',
      decidedAt: NOW,
    });
  });

  it('rejects unauthenticated actor (401) and unverified breeder (403) before reading input', async () => {
    const { repository } = memoryRepository([
      { animalId: ANIMAL_ID, ownerUserId: owner.userId, offers: [ownOffer()] },
    ]);
    const readInput = vi.fn(async (): Promise<DecideInquiryInput> => ({
      decision: 'REJECTED',
    }));

    await expect(
      useCases(repository).offers.decideInquiry(
        undefined,
        OFFER_ID,
        INQUIRY_ID,
        readInput,
      ),
    ).rejects.toMatchObject({ status: 401 });

    await expect(
      useCases(repository, {
        isVerified: async () => false,
      }).offers.decideInquiry(owner, OFFER_ID, INQUIRY_ID, readInput),
    ).rejects.toMatchObject({ status: 403 });

    expect(readInput).not.toHaveBeenCalled();
    expect(repository.decideInquiry).not.toHaveBeenCalled();
  });

  it.each([
    ['offer_not_found', 'NOT_FOUND'],
    ['forbidden', 'NOT_FOUND'],
    ['inquiry_not_found', 'NOT_FOUND'],
    ['offer_not_active', 'NOT_ACTIVE'],
    ['already_decided', 'CONFLICT'],
  ] as const)(
    'maps repository outcome %s to OfferError %s',
    async (outcome, expectedCode) => {
      const { repository } = memoryRepository([
        {
          animalId: ANIMAL_ID,
          ownerUserId: owner.userId,
          offers: [ownOffer()],
        },
      ]);
      vi.mocked(repository.decideInquiry).mockResolvedValue({ kind: outcome });

      await expect(
        useCases(repository).offers.decideInquiry(
          owner,
          OFFER_ID,
          INQUIRY_ID,
          async () => ({ decision: 'REJECTED' }),
        ),
      ).rejects.toMatchObject({ code: expectedCode });
    },
  );
});
