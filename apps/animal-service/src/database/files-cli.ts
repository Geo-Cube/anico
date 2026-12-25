import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { REFERENCED_BUCKETS } from './file-references.js';
import { filesOptions, requireFileCleanup } from './files-options.js';
import { largestAnimals } from './largest-animals.js';
import { cleanOrphanFiles, inventoryBucket } from './orphan-files.js';
import { DatabaseTaskError, databaseTarget } from './policy.js';

const connection = mongoose.createConnection();
try {
  const options = filesOptions(process.argv.slice(2));
  const uri =
    process.env.MONGODB_URI ??
    (process.env.MONGODB_URI_FILE
      ? (await readFile(process.env.MONGODB_URI_FILE, 'utf8')).trim()
      : undefined);
  if (!uri)
    throw new DatabaseTaskError(
      'MISSING_URI',
      'Set MONGODB_URI or MONGODB_URI_FILE; private values are never printed',
    );
  const target = databaseTarget(uri, process.env);
  // Reject an unconfirmed cleanup before connecting, not just before deleting.
  if (options.apply) requireFileCleanup(target, options.confirm);
  await connection.openUri(uri, {
    serverSelectionTimeoutMS: 10000,
    autoIndex: false,
    autoCreate: false,
  });
  if (options.command === 'inventory') {
    const buckets = [];
    for (const bucket of REFERENCED_BUCKETS)
      buckets.push(await inventoryBucket(connection, bucket));
    console.log(
      JSON.stringify(
        {
          database: target.database,
          buckets,
          largestAnimals: await largestAnimals(connection),
        },
        null,
        2,
      ),
    );
  } else {
    const buckets = [];
    for (const bucket of REFERENCED_BUCKETS)
      buckets.push(
        await cleanOrphanFiles(connection, bucket, { apply: options.apply }),
      );
    console.log(
      JSON.stringify(
        { database: target.database, dryRun: !options.apply, buckets },
        null,
        2,
      ),
    );
  }
} catch (error) {
  console.error(
    error instanceof DatabaseTaskError
      ? `${error.code}: ${error.message}`
      : 'DATABASE_TASK_FAILED: database operation failed; credentials and driver details suppressed',
  );
  process.exitCode = 1;
} finally {
  await connection.close().catch(() => undefined);
}
