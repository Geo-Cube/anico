import { describe, expect, it } from 'vitest';
import { getBreederContact } from '../../src/modules/breeders/application/get-breeder-contact.js';
import {
  breederContact,
  type Breeder,
} from '../../src/modules/breeders/domain/breeder.js';
import { inMemoryBreeders } from '../support/in-memory.js';

const verified: Breeder = {
  breederId: 'breeder-1',
  firstName: 'Olga',
  lastName: 'Vlastníková',
  emailAddress: 'olga@example.test',
  breedingStationName: 'Od Olgy',
  breedingStationNumber: 'SENTINEL-CISLO-STANICE',
  isVerified: true,
  verificationRequest: null,
};

describe('UC-10 kontakt chovatele', () => {
  it('shares only the four contact fields of a verified breeder', () => {
    expect(breederContact(verified)).toStrictEqual({
      firstName: 'Olga',
      lastName: 'Vlastníková',
      emailAddress: 'olga@example.test',
      breedingStationName: 'Od Olgy',
    });
  });

  it.each([
    ['not verified', { isVerified: false }],
    ['without first name', { firstName: null }],
    ['without last name', { lastName: null }],
    ['without e-mail', { emailAddress: null }],
    ['without station name', { breedingStationName: null }],
  ] as const)('shares nothing for a breeder %s', (_label, overrides) => {
    expect(breederContact({ ...verified, ...overrides })).toBeNull();
  });

  it('reads the stored profile after approval and nothing for an unknown breeder', async () => {
    const repository = inMemoryBreeders();
    await repository.provision({
      breederId: 'breeder-1',
      firstName: 'Olga',
      lastName: 'Vlastníková',
      emailAddress: 'olga@example.test',
    });
    const submitted = await repository.submitVerification('breeder-1', {
      firstName: 'Olga',
      lastName: 'Vlastníková',
      emailAddress: 'olga.stanice@example.test',
      breedingStationName: 'Od Olgy',
      breedingStationNumber: '42',
      breedingStationCertificate: { fileName: 'a.pdf', fileReference: 'f1' },
    });
    const find = getBreederContact(repository);
    expect(await find('breeder-1')).toBeNull();

    await repository.decideVerification(
      submitted!.verificationRequest!.requestId,
      {
        decision: 'APPROVED',
        revision: 1,
        reviewedBy: 'admin-1',
        reviewedAt: new Date(),
      },
    );

    expect(await find('breeder-1')).toStrictEqual({
      firstName: 'Olga',
      lastName: 'Vlastníková',
      emailAddress: 'olga.stanice@example.test',
      breedingStationName: 'Od Olgy',
    });
    expect(await find('unknown')).toBeNull();
  });
});
