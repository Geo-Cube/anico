import { describe, expect, it, vi } from 'vitest';
import type { ActiveOfferSource } from '../../src/modules/offers/domain/ports.js';
import {
  NOW,
  stranger,
  record,
  memoryRepository,
  useCases,
} from '../support/offer-fakes.js';

describe('UC05 listActive use case', () => {
  const source = (
    id: string,
    documents: ActiveOfferSource['animal']['documents'] = [],
  ): ActiveOfferSource => ({
    offer: record({ id }),
    animal: {
      name: 'Luna',
      species: 'dog',
      breedId: 'aljassky-malamut',
      sex: 'female',
      birthDate: null,
      city: null,
      primaryPhotoId: null,
      documents,
    },
  });
  const withRows = (rows: ActiveOfferSource[]) => {
    const { repository } = memoryRepository();
    vi.mocked(repository.findActive).mockResolvedValue(rows);
    return repository;
  };

  it('UC05-U-1 passes the filter and one server time to the repository', async () => {
    const repository = withRows([]);
    const now = vi.fn(() => NOW);
    const filter = {
      species: 'dog' as const,
      regionId: 'praha' as const,
      limit: 5,
      before: 'a'.repeat(24),
    };
    await useCases(repository, { now }).offers.listActive(stranger, filter);
    expect(repository.findActive).toHaveBeenCalledExactlyOnceWith(filter, NOW);
    expect(now).toHaveBeenCalledTimes(1);
  });

  it('UC05-PAG-3 returns the last id as cursor only for a full page', async () => {
    const ids = ['1', '2', '3'].map((digit) => digit.repeat(24));
    const rows = ids.map((id) => source(id));
    const { offers } = useCases(withRows(rows));

    expect((await offers.listActive(stranger, { limit: 3 })).nextCursor).toBe(
      ids[2],
    );
    expect(
      (await offers.listActive(stranger, { limit: 4 })).nextCursor,
    ).toBeNull();
    const empty = await useCases(withRows([])).offers.listActive(stranger, {
      limit: 1,
    });
    expect(empty).toEqual({ items: [], nextCursor: null });
  });

  it('UC05-VER-1 derives verification from current APPROVED versions and drops the documents', async () => {
    const { offers } = useCases(
      withRows([
        source('1'.repeat(24), [
          {
            documentType: 'BREEDING_APPROVAL',
            isCurrent: true,
            assessmentStatus: 'APPROVED',
          },
          {
            documentType: 'PEDIGREE',
            isCurrent: false,
            assessmentStatus: 'APPROVED',
          },
          {
            documentType: 'HEALTH_RESULTS',
            isCurrent: true,
            assessmentStatus: 'PENDING',
          },
        ]),
        source('2'.repeat(24), [
          {
            documentType: 'PEDIGREE',
            isCurrent: true,
            assessmentStatus: 'REJECTED',
          },
        ]),
      ]),
    );

    const { items } = await offers.listActive(stranger, { limit: 20 });
    expect(items.map((item) => item.verification)).toEqual([
      { verified: true, documentTypes: ['BREEDING_APPROVAL'] },
      { verified: false, documentTypes: [] },
    ]);
    for (const item of items)
      expect(item.animal).not.toHaveProperty('documents');
  });
});
