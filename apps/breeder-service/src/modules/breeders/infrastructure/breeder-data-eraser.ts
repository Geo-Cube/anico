import type { Connection } from 'mongoose';
import type { BreederDataEraser } from '../domain/ports.js';

interface Tombstone {
  breederId: string;
  deletedAt: Date;
  /** Soubory, jejichž smazání ještě není potvrzené. */
  pendingFiles?: string[];
}

/**
 * Náhrobek nahrazuje dokument chovatele v téže kolekci: smazání i ochrana proti opětovnému
 * založení (unikátní `breederId`) jsou tak jeden atomický zápis bez transakce.
 */
export function mongoBreederDataEraser(
  connection: Connection,
): BreederDataEraser {
  const breeders = connection.db!.collection<Tombstone>('breeders');
  return {
    async erase(breederId, now) {
      const certificate =
        '$verificationRequest.breedingStationCertificate.fileReference';
      const tombstone = await breeders.findOneAndUpdate(
        { breederId },
        [
          {
            $replaceWith: {
              _id: '$_id',
              breederId: '$breederId',
              deletedAt: { $ifNull: ['$deletedAt', now] },
              pendingFiles: {
                $setUnion: [
                  { $ifNull: ['$pendingFiles', []] },
                  {
                    $cond: [
                      { $eq: [{ $type: certificate }, 'string'] },
                      [certificate],
                      [],
                    ],
                  },
                ],
              },
            },
          },
        ],
        { upsert: true, returnDocument: 'after' },
      );
      return tombstone?.pendingFiles ?? [];
    },
    async filesErased(breederId) {
      await breeders.updateOne(
        { breederId, deletedAt: { $exists: true } },
        { $unset: { pendingFiles: '' } },
      );
    },
  };
}
