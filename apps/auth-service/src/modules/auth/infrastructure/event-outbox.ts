import type { Connection } from 'mongoose';
import type { EventOutbox, OutboxClaim } from '../domain/event-outbox.js';

/** Event stored under `field` of the user document, with its delivery state. */
function mongoEventOutbox(
  connection: Connection,
  field: 'registration' | 'deletion',
): EventOutbox {
  const users = connection.db!.collection('users');
  const filter = (claim: OutboxClaim) => ({
    userId: claim.userId,
    [`${field}.id`]: claim.eventId,
    [`${field}.status`]: 'pending',
    [`${field}.delivery.lockToken`]: claim.lockToken,
  });
  const unlock = {
    [`${field}.delivery.lockToken`]: '',
    [`${field}.delivery.lockedUntil`]: '',
  };
  return {
    async claim(now, leaseUntil, lockToken) {
      const user = await users.findOneAndUpdate(
        {
          fixture: { $ne: true },
          [`${field}.status`]: 'pending',
          [`${field}.event`]: { $exists: true },
          $and: [
            {
              $or: [
                { [`${field}.delivery.nextAttemptAt`]: { $exists: false } },
                { [`${field}.delivery.nextAttemptAt`]: { $lte: now } },
              ],
            },
            {
              $or: [
                { [`${field}.delivery.lockedUntil`]: { $exists: false } },
                { [`${field}.delivery.lockedUntil`]: { $lte: now } },
              ],
            },
          ],
        },
        {
          $set: {
            [`${field}.delivery.lockToken`]: lockToken,
            [`${field}.delivery.lockedUntil`]: leaseUntil,
          },
          $inc: { [`${field}.delivery.attempts`]: 1 },
        },
        { sort: { [`${field}.createdAt`]: 1 }, returnDocument: 'after' },
      );
      return user
        ? {
            userId: user.userId,
            eventId: user[field].id,
            lockToken,
            attempts: user[field].delivery.attempts,
            event: user[field].event,
          }
        : null;
    },
    async published(claim, now) {
      const result = await users.updateOne(filter(claim), {
        $set: {
          [`${field}.status`]: 'published',
          [`${field}.delivery.publishedAt`]: now,
        },
        $unset: {
          ...unlock,
          [`${field}.delivery.nextAttemptAt`]: '',
          [`${field}.delivery.lastError`]: '',
        },
      });
      return result.modifiedCount === 1;
    },
    async retry(claim, nextAttemptAt) {
      await users.updateOne(filter(claim), {
        $set: {
          [`${field}.delivery.nextAttemptAt`]: nextAttemptAt,
          [`${field}.delivery.lastError`]: 'publish_failed',
        },
        $unset: unlock,
      });
    },
    async invalid(claim) {
      await users.updateOne(filter(claim), {
        $set: {
          [`${field}.status`]: 'failed',
          [`${field}.delivery.lastError`]: 'invalid_event',
        },
        $unset: unlock,
      });
    },
  };
}

export const mongoRegistrationOutbox = (connection: Connection) =>
  mongoEventOutbox(connection, 'registration');
export const mongoDeletionOutbox = (connection: Connection) =>
  mongoEventOutbox(connection, 'deletion');
