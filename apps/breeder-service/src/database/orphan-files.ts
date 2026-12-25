import { mongo, type Connection } from 'mongoose';
import { DatabaseTaskError } from './policy.js';

/** Mladší soubor může patřit k zápisu, který ještě běží nebo se právě dohledává. */
export const ORPHAN_MIN_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** GridFS bucket a všechna místa, odkud na jeho soubory vedou reference. */
export interface ReferencedBucket {
  name: string;
  references: readonly { collection: string; path: string }[];
}

export interface OrphanFile {
  id: string;
  uploadedAt: Date;
  ageDays: number;
  bytes: number;
  /** `chunks` = zbytek přerušeného nahrání nebo mazání bez záznamu souboru. */
  kind: 'file' | 'chunks';
}

export interface BucketInventory {
  bucket: string;
  files: number;
  bytes: number;
  orphans: OrphanFile[];
  /** Reference, ke kterým soubor chybí. */
  missing: string[];
}

function database(connection: Connection) {
  if (!connection.db)
    throw new DatabaseTaskError(
      'NOT_CONNECTED',
      'Database connection is not ready',
    );
  return connection.db;
}

/** Pouze čte. Názvy souborů jsou osobní údaj, proto ve výpisu nejsou. */
export async function inventoryBucket(
  connection: Connection,
  bucket: ReferencedBucket,
  now = new Date(),
): Promise<BucketInventory> {
  const db = database(connection);
  const stored = new Map<
    string,
    Pick<OrphanFile, 'uploadedAt' | 'bytes' | 'kind'>
  >();
  let bytes = 0;
  for await (const file of db
    .collection(`${bucket.name}.files`)
    .find({}, { projection: { uploadDate: 1, length: 1 } })) {
    stored.set(String(file._id), {
      uploadedAt: file.uploadDate,
      bytes: file.length,
      kind: 'file',
    });
    bytes += file.length;
  }
  const files = stored.size;
  for await (const chunks of db
    .collection(`${bucket.name}.chunks`)
    .aggregate<{ _id: mongo.ObjectId; bytes: number }>(
      [
        {
          $group: {
            _id: '$files_id',
            bytes: { $sum: { $binarySize: '$data' } },
          },
        },
      ],
      { allowDiskUse: true },
    )) {
    const id = String(chunks._id);
    if (!stored.has(id))
      stored.set(id, {
        uploadedAt: chunks._id.getTimestamp(),
        bytes: chunks.bytes,
        kind: 'chunks',
      });
  }
  // Reference až po souborech: soubor uložený mezitím se nejvýš neobjeví ve výpisu.
  const missing: string[] = [];
  const referenced = new Set<string>();
  for (const { collection, path } of bucket.references)
    for await (const row of db
      .collection(collection)
      .aggregate<{ references?: unknown }>([
        { $project: { _id: 0, references: `$${path}` } },
      ]))
      for (const reference of [row.references].flat(2))
        if (typeof reference === 'string') {
          referenced.add(reference);
          if (stored.get(reference)?.kind !== 'file') missing.push(reference);
        }
  return {
    bucket: bucket.name,
    files,
    bytes,
    orphans: [...stored]
      .filter(([id]) => !referenced.has(id))
      .map(([id, file]) => ({
        id,
        ...file,
        ageDays: Math.floor(
          (now.getTime() - file.uploadedAt.getTime()) / 86_400_000,
        ),
      })),
    missing,
  };
}

export interface OrphanCleanup {
  bucket: string;
  /** Osiřelé soubory starší než `ORPHAN_MIN_AGE_MS`. */
  candidates: OrphanFile[];
  deleted: number;
  /** Těsně před smazáním se našla reference; soubor zůstal. */
  keptReferenced: number;
}

/** Bez `apply` jen vypíše, co by smazal. */
export async function cleanOrphanFiles(
  connection: Connection,
  bucket: ReferencedBucket,
  options: { apply: boolean; now?: Date },
): Promise<OrphanCleanup> {
  const now = options.now ?? new Date();
  const db = database(connection);
  const { orphans } = await inventoryBucket(connection, bucket, now);
  const result: OrphanCleanup = {
    bucket: bucket.name,
    candidates: orphans.filter(
      (file) => now.getTime() - file.uploadedAt.getTime() >= ORPHAN_MIN_AGE_MS,
    ),
    deleted: 0,
    keptReferenced: 0,
  };
  if (!options.apply) return result;
  const storage = new mongo.GridFSBucket(db, { bucketName: bucket.name });
  for (const { id } of result.candidates) {
    const references = await Promise.all(
      bucket.references.map(({ collection, path }) =>
        db
          .collection(collection)
          .findOne({ [path]: id }, { projection: { _id: 1 } }),
      ),
    );
    if (references.some(Boolean)) {
      result.keptReferenced++;
      continue;
    }
    await storage.delete(new mongo.ObjectId(id)).catch((error: unknown) => {
      // u zbytku bez záznamu souboru ovladač chunky smaže a potom ohlásí chybějící soubor
      if (!(error instanceof Error && /file ?not ?found/i.test(error.message)))
        throw error;
    });
    result.deleted++;
  }
  return result;
}
