import type { ReferencedBucket } from './orphan-files.js';

export const REFERENCED_BUCKETS: readonly ReferencedBucket[] = [
  {
    // všechny verze dokladů, i historické
    name: 'animalDocuments',
    references: [
      { collection: 'animals', path: 'documents.file.fileReference' },
    ],
  },
  {
    name: 'animalPhotos',
    references: [{ collection: 'animals', path: 'photos.file.fileReference' }],
  },
  {
    name: 'animalPhotoVariants',
    references: [
      {
        collection: 'animals',
        path: 'photos.variants.thumbnail.fileReference',
      },
      { collection: 'animals', path: 'photos.variants.preview.fileReference' },
    ],
  },
];
