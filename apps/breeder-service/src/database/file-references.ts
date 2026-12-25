import type { ReferencedBucket } from './orphan-files.js';

export const REFERENCED_BUCKETS: readonly ReferencedBucket[] = [
  {
    name: 'breederCertificates',
    references: [
      {
        collection: 'breeders',
        path: 'verificationRequest.breedingStationCertificate.fileReference',
      },
      // rozpracované smazání účtu; soubory maže odběr `user.deleted`
      { collection: 'breeders', path: 'pendingFiles' },
    ],
  },
];
