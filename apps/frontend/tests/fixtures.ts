import {
  animalBreeds,
  type Animal,
  type OfferDetail,
} from '@anico/shared-schemas';
import { sessionFor } from './server';

export const animalId = '123456789012345678901234';
export const primaryPhotoId = '123456789012345678901235';
export const dogBreed = animalBreeds('dog')[0]!;

export function animalFixture(overrides: Partial<Animal> = {}): Animal {
  return {
    id: animalId,
    ownerUserId: sessionFor().identity.userId,
    species: 'dog',
    breedId: dogBreed.id,
    sex: 'male',
    name: 'Argo',
    birthDate: null,
    coatColor: null,
    weightKg: null,
    city: null,
    pedigreeNumber: null,
    microchipNumber: null,
    description: null,
    photos: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    documentsState: 'PENDING',
    ...overrides,
  };
}

export const offerId = '6740a1b2c3d4e5f601234567';
export const offerPhotoIds = [
  '6740a1b2c3d4e5f601234501',
  '6740a1b2c3d4e5f601234502',
] as const;

/** Aktivní cizí nabídka, ke které lze poslat poptávku (US-06/UC-07). */
export function offerFixture(
  overrides: Partial<OfferDetail> = {},
): OfferDetail {
  return {
    id: offerId,
    animalId,
    regionId: 'jihomoravsky',
    validFrom: '2026-11-18T15:30:00.000Z',
    validTo: null,
    message: 'Nabízím krytí.\nPodrobnosti domluvíme.',
    status: 'ACTIVE',
    animal: {
      name: 'Rex z Modrého údolí',
      species: 'dog',
      breedId: dogBreed.id,
      sex: 'male',
      birthDate: '2022-05-14',
      coatColor: null,
      weightKg: 31,
      city: 'Brno',
      pedigreeNumber: 'CZ 123456',
      microchipNumber: '203098100123456',
      description: null,
      photos: [
        { id: offerPhotoIds[0], isPrimary: true },
        { id: offerPhotoIds[1], isPrimary: false },
      ],
    },
    verification: {
      verified: true,
      documentTypes: ['PEDIGREE', 'BREEDING_APPROVAL'],
    },
    canSendInquiry: true,
    inquiryUnavailableReason: null,
    ...overrides,
  };
}
