import { describe, expect, it, vi } from 'vitest';
import { AuthorizationError } from '@anico/auth';
import { testIdentity } from '@anico/auth/testing';
import { type OfferStatus } from '@anico/shared-schemas';
import { OfferError } from '../../src/modules/offers/domain/errors.js';
import type { OfferDetailAnimal } from '../../src/modules/offers/domain/ports.js';
import { type AnimalPhoto } from '../../src/modules/animal/domain/entity.js';
import {
  NOW,
  at,
  HOUR,
  owner,
  stranger,
  ANIMAL_ID,
  record,
  memoryRepository,
  detailAnimal,
  storedPhoto,
  readAll,
  useCases,
  STATUS_FIELDS,
  STATUSES,
  OFFER_ID,
  third,
} from '../support/offer-fakes.js';

describe('UC06 detail use case', () => {
  const foreign = (status: OfferStatus = 'ACTIVE') =>
    record({ id: OFFER_ID, ...STATUS_FIELDS[status] });
  const seeded = (status: OfferStatus = 'ACTIVE') =>
    memoryRepository([
      {
        animalId: ANIMAL_ID,
        ownerUserId: owner.userId,
        offers: [foreign(status)],
      },
    ]);

  it('UC06-ACC: 401 without identity, 403 when unverified, 503 when verification fails; the repository is untouched', async () => {
    const { repository } = seeded();
    const untouched = () => {
      for (const fn of Object.values(repository))
        expect(fn).not.toHaveBeenCalled();
    };
    const calls = {
      detail: (
        offers: ReturnType<typeof useCases>['offers'],
        actor?: typeof owner,
      ) => offers.detail(actor, OFFER_ID),
      openPhoto: (
        offers: ReturnType<typeof useCases>['offers'],
        actor?: typeof owner,
      ) => offers.openPhoto(actor, OFFER_ID, 'a'.repeat(24)),
    };
    for (const call of Object.values(calls)) {
      const anonymous = useCases(repository);
      const e401 = await call(anonymous.offers).catch((e: unknown) => e);
      expect(e401).toBeInstanceOf(AuthorizationError);
      expect(e401).toMatchObject({ status: 401 });
      expect(anonymous.verification.isVerified).not.toHaveBeenCalled();

      const unverified = useCases(repository, {
        isVerified: async () => false,
      });
      await expect(call(unverified.offers, stranger)).rejects.toMatchObject({
        status: 403,
      });
      expect(unverified.verification.isVerified).toHaveBeenCalledWith(
        stranger.userId,
      );

      const broken = useCases(repository, {
        isVerified: async () => {
          throw new Error('projection read failed');
        },
      });
      await expect(call(broken.offers, stranger)).rejects.toMatchObject({
        status: 503,
      });
      untouched();
    }
  });

  it('answers 404 Offer not found for a nonexistent offer', async () => {
    const { repository } = seeded();
    await expect(
      useCases(repository).offers.detail(stranger, 'c'.repeat(24)),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'Offer not found' });
  });

  it('UC06-VIS-3: a foreign reader gets the same 404 for a SCHEDULED offer as for a nonexistent one', async () => {
    const { repository } = seeded('SCHEDULED');
    const { offers } = useCases(repository);
    const hidden = await offers
      .detail(stranger, OFFER_ID)
      .catch((e: unknown) => e);
    const missing = await offers
      .detail(stranger, 'c'.repeat(24))
      .catch((e: unknown) => e);
    expect(hidden).toBeInstanceOf(OfferError);
    expect(hidden).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Offer not found',
    });
    expect(hidden).toEqual(missing);
  });

  it.each(['WITHDRAWN', 'EXPIRED'] as const)(
    'UC06-VIS-3: a foreign reader of a %s offer gets NOT_ACTIVE without offer data',
    async (status) => {
      const { repository } = seeded(status);
      const error = await useCases(repository)
        .offers.detail(stranger, OFFER_ID)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(OfferError);
      expect(error).toMatchObject({
        code: 'NOT_ACTIVE',
        message: 'Offer is no longer active',
      });
      expect((error as OfferError).details).toBeUndefined();
    },
  );

  it.each(STATUSES)(
    'a foreign reader gets 404 for a %s offer of an unverified owner',
    async (status) => {
      const { repository } = seeded(status);
      const { offers, verification } = useCases(repository, {
        isVerified: async (userId) => userId !== owner.userId,
      });
      await expect(offers.detail(stranger, OFFER_ID)).rejects.toMatchObject({
        code: 'NOT_FOUND',
        message: 'Offer not found',
      });
      expect(verification.isVerified).toHaveBeenCalledWith(owner.userId);
    },
  );

  it('answers 503 when the owner of a foreign offer cannot be verified', async () => {
    const { repository } = seeded();
    await expect(
      useCases(repository, {
        isVerified: async (userId) => {
          if (userId === owner.userId) throw new Error('projection down');
          return true;
        },
      }).offers.detail(stranger, OFFER_ID),
    ).rejects.toMatchObject({
      code: 'VERIFICATION_UNAVAILABLE',
      message: 'Breeder verification unavailable',
    });
  });

  it('does not verify the owner when the owner reads their own offer', async () => {
    const { repository } = seeded();
    const { offers, verification } = useCases(repository);
    await offers.detail(owner, OFFER_ID);
    expect(verification.isVerified).toHaveBeenCalledTimes(1);
    expect(verification.isVerified).toHaveBeenCalledWith(owner.userId);
  });

  it.each(STATUSES)(
    'UC06-VIS-1/INQ-1: the owner sees their %s offer with OWN_OFFER',
    async (status) => {
      const { repository } = seeded(status);
      const view = await useCases(repository).offers.detail(owner, OFFER_ID);
      expect(view).toMatchObject({
        status,
        canSendInquiry: false,
        inquiryUnavailableReason: 'OWN_OFFER',
      });
      expect(view.offer.id).toBe(OFFER_ID);
    },
  );

  it('UC06-VIS-2/INQ-3: a foreign reader sees an ACTIVE offer and may send an inquiry', async () => {
    const { repository } = seeded();
    const view = await useCases(repository).offers.detail(stranger, OFFER_ID);
    expect(view).toMatchObject({
      status: 'ACTIVE',
      canSendInquiry: true,
      inquiryUnavailableReason: null,
      verification: { verified: false, documentTypes: [] },
    });
  });

  it('reads the offer once with the reader id and one clock reading', async () => {
    const { repository } = seeded();
    const now = vi.fn(() => NOW);
    await useCases(repository, { now }).offers.detail(stranger, OFFER_ID);
    expect(repository.findDetail).toHaveBeenCalledTimes(1);
    expect(repository.findDetail).toHaveBeenCalledWith(
      OFFER_ID,
      stranger.userId,
    );
    expect(now).toHaveBeenCalledTimes(1);
    for (const name of [
      'load',
      'findOwned',
      'findForInquiry',
      'findPhoto',
    ] as const)
      expect(repository[name]).not.toHaveBeenCalled();
  });

  it('derives the status from the injected clock', async () => {
    const { repository } = seeded();
    const offers = (now: Date) =>
      useCases(repository, { now: () => now }).offers;
    await expect(offers(NOW).detail(stranger, OFFER_ID)).resolves.toMatchObject(
      {
        status: 'ACTIVE',
      },
    );
    await expect(
      offers(at(HOUR)).detail(stranger, OFFER_ID),
    ).resolves.toMatchObject({ status: 'ACTIVE' });
    await expect(
      useCases(
        memoryRepository([
          {
            animalId: ANIMAL_ID,
            ownerUserId: owner.userId,
            offers: [record({ id: OFFER_ID, validTo: at(HOUR) })],
          },
        ]).repository,
        { now: () => at(HOUR) },
      ).offers.detail(stranger, OFFER_ID),
    ).rejects.toMatchObject({ code: 'NOT_ACTIVE' });
  });

  it('UC06-INQ-4: only the reader’s own PENDING inquiry blocks a new one', async () => {
    const { repository, storedInquiries } = seeded();
    storedInquiries.push(
      { offerId: OFFER_ID, senderBreederId: third.userId, status: 'PENDING' },
      {
        offerId: OFFER_ID,
        senderBreederId: stranger.userId,
        status: 'PENDING',
      },
    );
    const { offers } = useCases(repository);
    expect(await offers.detail(stranger, OFFER_ID)).toMatchObject({
      canSendInquiry: false,
      inquiryUnavailableReason: 'INQUIRY_PENDING',
    });
    const other = testIdentity({ roles: ['breeder'] });
    expect(await offers.detail(other, OFFER_ID)).toMatchObject({
      canSendInquiry: true,
      inquiryUnavailableReason: null,
    });
    expect(await offers.detail(third, OFFER_ID)).toMatchObject({
      inquiryUnavailableReason: 'INQUIRY_PENDING',
    });
  });

  it('UC06-INQ-5: an EXPIRED inquiry of the reader does not block', async () => {
    const { repository, storedInquiries } = seeded();
    storedInquiries.push({
      offerId: OFFER_ID,
      senderBreederId: stranger.userId,
      status: 'EXPIRED',
    });
    expect(
      await useCases(repository).offers.detail(stranger, OFFER_ID),
    ).toMatchObject({ canSendInquiry: true, inquiryUnavailableReason: null });
  });

  it('UC06-VER-1: documents become only a verification summary and never leave in the view', async () => {
    const { repository, detailAnimals } = seeded();
    detailAnimals.set(
      ANIMAL_ID,
      detailAnimal({
        photos: [
          { id: 'a'.repeat(24), isPrimary: false },
          { id: 'b'.repeat(24), isPrimary: true },
        ],
        documents: [
          {
            documentType: 'HEALTH_RESULTS',
            isCurrent: true,
            assessmentStatus: 'APPROVED',
          },
          {
            documentType: 'PEDIGREE',
            isCurrent: true,
            assessmentStatus: 'PENDING',
          },
          {
            documentType: 'BREEDING_APPROVAL',
            isCurrent: true,
            assessmentStatus: 'REJECTED',
          },
        ],
      }),
    );
    const view = await useCases(repository).offers.detail(stranger, OFFER_ID);
    expect(view.verification).toEqual({
      verified: true,
      documentTypes: ['HEALTH_RESULTS'],
    });
    expect(view.animal).not.toHaveProperty('documents');
    expect(view.animal.photos).toEqual([
      { id: 'a'.repeat(24), isPrimary: false },
      { id: 'b'.repeat(24), isPrimary: true },
    ]);
    expect(view).not.toHaveProperty('documents');
  });

  it('does not assemble the view for an ended foreign offer', async () => {
    const { repository, detailAnimals } = seeded('WITHDRAWN');
    // poškozená data zvířete by při skládání pohledu spadla na TypeError, ne na NOT_ACTIVE
    detailAnimals.set(ANIMAL_ID, {
      ...detailAnimal(),
      documents: undefined,
    } as unknown as OfferDetailAnimal);
    await expect(
      useCases(repository).offers.detail(stranger, OFFER_ID),
    ).rejects.toMatchObject({ code: 'NOT_ACTIVE' });
  });
});

describe('UC06 openPhoto use case', () => {
  const PHOTO_ID = 'a'.repeat(24);
  const setup = (
    status: OfferStatus = 'ACTIVE',
    photo: AnimalPhoto | null = storedPhoto(PHOTO_ID),
  ) => {
    const memory = memoryRepository([
      {
        animalId: ANIMAL_ID,
        ownerUserId: owner.userId,
        offers: [record({ id: OFFER_ID, ...STATUS_FIELDS[status] })],
      },
    ]);
    if (photo) memory.photoRecords.set(ANIMAL_ID, [photo]);
    return { ...memory, ...useCases(memory.repository) };
  };

  it('UC06-FIL-1/3: never opens the original; without size serves the preview JPEG of an ACTIVE foreign offer', async () => {
    const { offers, photos, photoVariants, resizer, repository } = setup();

    const preview = await offers.openPhoto(stranger, OFFER_ID, PHOTO_ID);
    expect(await readAll(preview.stream)).toBe(`preview-${PHOTO_ID}`);
    expect(preview.file.contentType).toBe('image/jpeg');

    const thumbnail = await offers.openPhoto(
      stranger,
      OFFER_ID,
      PHOTO_ID,
      'thumbnail',
    );
    expect(await readAll(thumbnail.stream)).toBe(`thumbnail-${PHOTO_ID}`);
    expect(thumbnail.file.contentType).toBe('image/jpeg');
    expect(photoVariants.open).toHaveBeenCalledWith(`thumbnail-${PHOTO_ID}`);
    expect(photos.open).not.toHaveBeenCalled();
    expect(resizer.variants).not.toHaveBeenCalled();
    expect(repository.findPhoto).toHaveBeenCalledWith(OFFER_ID, PHOTO_ID);
  });

  it('resizes the original of a photo without variants instead of serving it', async () => {
    const { offers, photoVariants, resizer } = setup(
      'ACTIVE',
      storedPhoto(PHOTO_ID, { variants: null }),
    );
    for (const size of [undefined, 'thumbnail', 'preview'] as const) {
      const opened = await offers.openPhoto(stranger, OFFER_ID, PHOTO_ID, size);
      const expected = `${size ?? 'preview'}-of-original-${PHOTO_ID}`;
      expect(await readAll(opened.stream)).toBe(expected);
      expect(opened.size).toBe(expected.length);
      expect(opened.file.contentType).toBe('image/jpeg');
    }
    expect(resizer.variants).toHaveBeenCalledTimes(3);
    expect(photoVariants.open).not.toHaveBeenCalled();
  });

  it('fails instead of serving an original that cannot be resized', async () => {
    const { offers, resizer } = setup(
      'ACTIVE',
      storedPhoto(PHOTO_ID, { variants: null }),
    );
    resizer.variants.mockResolvedValueOnce(null as never);
    await expect(
      offers.openPhoto(stranger, OFFER_ID, PHOTO_ID),
    ).rejects.toThrow('Stored photo cannot be resized');
  });

  it.each(STATUSES)(
    'UC06-FIL-1: the owner opens the preview of a photo of their %s offer',
    async (status) => {
      const { offers } = setup(status);
      const opened = await offers.openPhoto(owner, OFFER_ID, PHOTO_ID);
      expect(await readAll(opened.stream)).toBe(`preview-${PHOTO_ID}`);
    },
  );

  it.each(['SCHEDULED', 'WITHDRAWN', 'EXPIRED'] as const)(
    'UC06-FIL-2: a %s offer of someone else answers 404 and no storage is opened',
    async (status) => {
      const { offers, photos, photoVariants } = setup(status);
      for (const size of [undefined, 'thumbnail', 'preview'] as const)
        await expect(
          offers.openPhoto(stranger, OFFER_ID, PHOTO_ID, size),
        ).rejects.toMatchObject({
          code: 'NOT_FOUND',
          message: 'Offer not found',
        });
      expect(photos.open).not.toHaveBeenCalled();
      expect(photoVariants.open).not.toHaveBeenCalled();
    },
  );

  it('UC06-FIL-2: the missing photo of an invisible offer does not reveal the offer', async () => {
    const { offers } = setup('WITHDRAWN', null);
    await expect(
      offers.openPhoto(stranger, OFFER_ID, PHOTO_ID),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'Offer not found' });
  });

  it('UC06-FIL-4: a nonexistent offer is 404 Offer not found, a missing photo 404 Photo not found without opening storage', async () => {
    const { offers, photos, photoVariants } = setup();
    await expect(
      offers.openPhoto(stranger, 'c'.repeat(24), PHOTO_ID),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'Offer not found' });
    await expect(
      offers.openPhoto(stranger, OFFER_ID, 'b'.repeat(24), 'thumbnail'),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'Photo not found' });
    expect(photos.open).not.toHaveBeenCalled();
    expect(photoVariants.open).not.toHaveBeenCalled();
  });

  it('does not use the clock more than once and reads the offer with one query', async () => {
    const memory = memoryRepository([
      {
        animalId: ANIMAL_ID,
        ownerUserId: owner.userId,
        offers: [record({ id: OFFER_ID })],
      },
    ]);
    memory.photoRecords.set(ANIMAL_ID, [storedPhoto(PHOTO_ID)]);
    const now = vi.fn(() => NOW);
    await useCases(memory.repository, { now }).offers.openPhoto(
      stranger,
      OFFER_ID,
      PHOTO_ID,
    );
    expect(now).toHaveBeenCalledTimes(1);
    expect(memory.repository.findPhoto).toHaveBeenCalledTimes(1);
  });
});
