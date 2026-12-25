import type { Connection } from 'mongoose';

export interface AnimalDocumentSize {
  animalId: string;
  bytes: number;
  photos: number;
  documentVersions: number;
  offers: number;
  inquiries: number;
}

const sizeOf = (path: string) => ({ $size: { $ifNull: [path, []] } });

/** Největší dokumenty zvířat podle `$bsonSize` (MongoDB dovolí nejvýš 16 MiB). Pouze čte. */
export async function largestAnimals(
  connection: Connection,
  limit = 20,
): Promise<AnimalDocumentSize[]> {
  return connection
    .collection('animals')
    .aggregate<AnimalDocumentSize>(
      [
        {
          $project: {
            _id: 0,
            animalId: { $toString: '$_id' },
            bytes: { $bsonSize: '$$ROOT' },
            photos: sizeOf('$photos'),
            documentVersions: sizeOf('$documents'),
            offers: sizeOf('$offers'),
            inquiries: {
              $sum: {
                $map: {
                  input: { $ifNull: ['$offers', []] },
                  in: sizeOf('$$this.inquiries'),
                },
              },
            },
          },
        },
        { $sort: { bytes: -1, animalId: 1 } },
        { $limit: limit },
      ],
      { allowDiskUse: true },
    )
    .toArray();
}
