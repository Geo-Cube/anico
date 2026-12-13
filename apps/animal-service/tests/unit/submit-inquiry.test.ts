import { describe, expect, it, vi } from 'vitest';
import { type CreateInquiryInput } from '@anico/shared-schemas';
import { type OfferRecord } from '../../src/modules/offers/domain/offer.js';
import {
  NOW,
  at,
  HOUR,
  owner,
  stranger,
  ANIMAL_ID,
  animal,
  record,
  memoryRepository,
  useCases,
} from '../support/offer-fakes.js';

describe('UC-07 submit inquiry', () => {
  const activeForeignOffer = () =>
    record({
      id: 'e'.repeat(24),
      ownerUserId: stranger.userId,
      validFrom: at(-HOUR),
      validTo: null,
    });

  it.each([
    'missing',
    'transferred-to-sender',
    'transferred',
    'withdrawn',
    'duplicate',
  ] as const)(
    'UC07-CON-3 classifies a rejected conditional write: %s',
    async (outcome) => {
      const foreign = activeForeignOffer();
      const { repository } = memoryRepository([
        {
          animalId: ANIMAL_ID,
          ownerUserId: stranger.userId,
          offers: [foreign],
        },
      ]);
      const before = (await repository.findForInquiry(foreign.id))!;
      const after =
        outcome === 'missing'
          ? null
          : {
              ...before,
              ownerUserId:
                outcome === 'transferred-to-sender'
                  ? owner.userId
                  : outcome === 'transferred'
                    ? 'new-owner'
                    : before.ownerUserId,
              offer:
                outcome === 'withdrawn'
                  ? { ...before.offer, withdrawn: true }
                  : before.offer,
            };
      vi.mocked(repository.findForInquiry)
        .mockReset()
        .mockResolvedValueOnce(before)
        .mockResolvedValueOnce(after);
      vi.mocked(repository.appendInquiry).mockResolvedValue(false);
      const error =
        outcome === 'withdrawn'
          ? {
              code: 'CONFLICT',
              message: 'Offer is no longer active',
              details: { current: { id: foreign.id, status: 'WITHDRAWN' } },
            }
          : outcome === 'duplicate'
            ? { code: 'CONFLICT', message: 'Inquiry is already pending' }
            : { code: 'NOT_FOUND', message: 'Offer not found' };
      await expect(
        useCases(repository).offers.submitInquiry(
          owner,
          foreign.id,
          async () => ({ message: 'Mám zájem' }),
        ),
      ).rejects.toMatchObject(error);
    },
  );

  it('stores a PENDING inquiry for an active foreign offer', async () => {
    const foreign = activeForeignOffer();
    const { repository, animals } = memoryRepository([
      {
        animalId: ANIMAL_ID,
        ownerUserId: stranger.userId,
        offers: [foreign],
      },
    ]);
    const readInput = vi.fn(async (): Promise<CreateInquiryInput> => ({
      message: 'Zajímá mě krytí',
    }));

    const submitted = await useCases(repository).offers.submitInquiry(
      owner,
      foreign.id,
      readInput,
    );

    expect(submitted).toMatchObject({
      inquiry: {
        offerId: foreign.id,
        senderBreederId: owner.userId,
        message: 'Zajímá mě krytí',
        status: 'PENDING',
        submittedAt: NOW,
      },
      animalName: animal.name,
      regionId: foreign.regionId,
    });
    expect(readInput).toHaveBeenCalledTimes(1);
    expect(repository.appendInquiry).toHaveBeenCalledTimes(1);
    expect(
      (
        animals.get(ANIMAL_ID)!.offers[0] as OfferRecord & {
          inquiries: unknown[];
        }
      ).inquiries,
    ).toHaveLength(1);
  });

  it('rejects an own offer, inactive offer and duplicate pending inquiry', async () => {
    const own = record({ id: '1'.repeat(24), ownerUserId: owner.userId });
    const ownRepository = memoryRepository([
      { animalId: ANIMAL_ID, ownerUserId: owner.userId, offers: [own] },
    ]);
    await expect(
      useCases(ownRepository.repository).offers.submitInquiry(
        owner,
        own.id,
        async () => ({ message: 'Ahoj' }),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const expired = record({
      id: '2'.repeat(24),
      ownerUserId: stranger.userId,
      validTo: at(-1),
    });
    const expiredRepository = memoryRepository([
      { animalId: ANIMAL_ID, ownerUserId: stranger.userId, offers: [expired] },
    ]);
    await expect(
      useCases(expiredRepository.repository).offers.submitInquiry(
        owner,
        expired.id,
        async () => ({ message: 'Ahoj' }),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const foreign = activeForeignOffer();
    const duplicateRepository = memoryRepository([
      { animalId: ANIMAL_ID, ownerUserId: stranger.userId, offers: [foreign] },
    ]);
    const duplicateUseCases = useCases(duplicateRepository.repository);
    await duplicateUseCases.offers.submitInquiry(
      owner,
      foreign.id,
      async () => ({
        message: 'První',
      }),
    );
    await expect(
      duplicateUseCases.offers.submitInquiry(owner, foreign.id, async () => ({
        message: 'Druhá',
      })),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('rejects an unverified offer owner without writing', async () => {
    const foreign = activeForeignOffer();
    const { repository } = memoryRepository([
      { animalId: ANIMAL_ID, ownerUserId: stranger.userId, offers: [foreign] },
    ]);
    const result = useCases(repository, {
      isVerified: async (userId) => userId === owner.userId,
    }).offers.submitInquiry(owner, foreign.id, async () => ({
      message: 'Ahoj',
    }));

    await expect(result).rejects.toMatchObject({
      code: 'NOT_VERIFIED',
      message: 'Offer owner is not verified',
    });
    expect(repository.appendInquiry).not.toHaveBeenCalled();
  });

  it('answers 503 without writing when the offer owner cannot be verified', async () => {
    const foreign = activeForeignOffer();
    const { repository } = memoryRepository([
      { animalId: ANIMAL_ID, ownerUserId: stranger.userId, offers: [foreign] },
    ]);
    const result = useCases(repository, {
      isVerified: async (userId) => {
        if (userId === stranger.userId) throw new Error('projection down');
        return true;
      },
    }).offers.submitInquiry(owner, foreign.id, async () => ({
      message: 'Ahoj',
    }));

    await expect(result).rejects.toMatchObject({
      code: 'VERIFICATION_UNAVAILABLE',
      message: 'Breeder verification unavailable',
    });
    expect(repository.appendInquiry).not.toHaveBeenCalled();
  });

  it('reports an inactive offer (409) before checking its owner', async () => {
    const withdrawn = record({
      id: '3'.repeat(24),
      ownerUserId: stranger.userId,
      withdrawn: true,
    });
    const { repository } = memoryRepository([
      {
        animalId: ANIMAL_ID,
        ownerUserId: stranger.userId,
        offers: [withdrawn],
      },
    ]);
    const isVerified = vi.fn(async (userId: string) => userId === owner.userId);

    await expect(
      useCases(repository, { isVerified }).offers.submitInquiry(
        owner,
        withdrawn.id,
        async () => ({ message: 'Ahoj' }),
      ),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Offer is no longer active',
      details: { current: { id: withdrawn.id, status: 'WITHDRAWN' } },
    });
    expect(isVerified).not.toHaveBeenCalledWith(stranger.userId);
    expect(repository.appendInquiry).not.toHaveBeenCalled();
  });
});

describe('UC-07 sent inquiry confirmation', () => {
  const foreignOffer = (overrides: Partial<OfferRecord> = {}) =>
    record({ id: 'e'.repeat(24), ownerUserId: stranger.userId, ...overrides });

  async function submitted(clock: { now: Date }) {
    const offer = foreignOffer({ validTo: at(HOUR) });
    const { repository } = memoryRepository([
      { animalId: ANIMAL_ID, ownerUserId: stranger.userId, offers: [offer] },
    ]);
    const { offers } = useCases(repository, { now: () => clock.now });
    const sent = await offers.submitInquiry(owner, offer.id, async () => ({
      message: 'Mám zájem',
    }));
    return { repository, offers, offer, inquiryId: sent.inquiry.id };
  }

  it('returns the PENDING inquiry to its sender, filtered by sender in the repository', async () => {
    const { repository, offers, offer, inquiryId } = await submitted({
      now: NOW,
    });
    expect(await offers.sentInquiry(owner, offer.id, inquiryId)).toMatchObject({
      inquiry: {
        id: inquiryId,
        offerId: offer.id,
        senderBreederId: owner.userId,
        message: 'Mám zájem',
      },
      status: 'PENDING',
      animalName: animal.name,
      regionId: offer.regionId,
    });
    expect(repository.findSentInquiry).toHaveBeenCalledWith(
      offer.id,
      inquiryId,
      owner.userId,
    );
  });

  it('reads a PENDING inquiry of an ended offer as EXPIRED', async () => {
    const clock = { now: NOW };
    const { offers, offer, inquiryId } = await submitted(clock);
    clock.now = at(2 * HOUR);
    expect(await offers.sentInquiry(owner, offer.id, inquiryId)).toMatchObject({
      status: 'EXPIRED',
    });
  });

  it('answers 404 Inquiry not found to anyone but the sender and for a wrong offer', async () => {
    const { offers, offer, inquiryId } = await submitted({ now: NOW });
    for (const [actor, offerId, id] of [
      [stranger, offer.id, inquiryId],
      [owner, 'f'.repeat(24), inquiryId],
      [owner, offer.id, 'a'.repeat(24)],
    ] as const)
      await expect(
        offers.sentInquiry(actor, offerId, id),
      ).rejects.toMatchObject({
        code: 'NOT_FOUND',
        message: 'Inquiry not found',
      });
  });
});
