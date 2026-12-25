import { randomUUID } from 'node:crypto';
import { UserDeletedEventSchema } from '@anico/shared-schemas';
import type { Connection } from 'mongoose';
import type { User } from '../domain/auth.js';
import type {
  AccountDeletionRepository,
  ClosedAccount,
} from '../domain/account-deletion.js';

/** Only the fields of `users` this repository works with. */
type StoredAccount = Pick<
  User,
  'userId' | 'status' | 'roles' | 'fixture' | 'testAccount' | 'deletionRequest'
> &
  Partial<Pick<ClosedAccount, 'deletion'>> & {
    _id: string;
    ownerSlot?: string;
  };

export function mongoAccountDeletionRepository(
  connection: Connection,
): AccountDeletionRepository {
  const db = connection.db!;
  const users = db.collection<StoredAccount>('users');
  return {
    async request(userId, request) {
      const eligible = {
        userId,
        status: 'active' as const,
        roles: { $ne: 'owner' as const },
        ownerSlot: { $exists: false },
        fixture: { $ne: true },
        testAccount: { $exists: false },
      };
      const stored = await users.updateOne(
        { ...eligible, deletionRequest: { $exists: false } },
        { $set: { deletionRequest: request } },
      );
      if (stored.modifiedCount === 1) return { status: 'requested', request };
      const user = await users.findOne({ userId });
      if (!user || user.status !== 'active') return { status: 'inactive' };
      if (user.roles.includes('owner') || user.ownerSlot)
        return { status: 'owner' };
      return user.deletionRequest
        ? { status: 'requested', request: user.deletionRequest }
        : { status: 'inactive' };
    },
    async cancel(userId) {
      const result = await users.updateOne(
        { userId, status: 'active' },
        { $unset: { deletionRequest: '' } },
      );
      return result.matchedCount === 1;
    },
    async closeNextDue(now) {
      const due = {
        'deletionRequest.scheduledFor': { $lte: now },
        roles: { $ne: 'owner' as const },
        ownerSlot: { $exists: false },
      };
      // Another worker or a cancellation may win any candidate; take the next.
      for (;;) {
        const user = await users.findOne(due, {
          projection: { userId: 1 },
          sort: { 'deletionRequest.scheduledFor': 1 },
        });
        if (!user) return null;
        const event = UserDeletedEventSchema.parse({
          eventId: randomUUID(),
          type: 'user.deleted',
          schemaVersion: 1,
          producer: 'auth-service',
          occurredAt: now.toISOString(),
          data: { userId: user.userId },
        });
        // Whole-document replacement: no personal field can be forgotten.
        const closedAccount: ClosedAccount = {
          userId: user.userId,
          status: 'deleted',
          roles: [],
          deletion: {
            id: event.eventId,
            type: event.type,
            status: 'pending',
            createdAt: now,
            event,
          },
        };
        const closed = await users.replaceOne(
          { _id: user._id, ...due },
          closedAccount,
        );
        if (closed.modifiedCount === 1) return user.userId;
      }
    },
    async countOverdue(limit) {
      const [due, unpublished] = await Promise.all([
        users.countDocuments({
          'deletionRequest.scheduledFor': { $lte: limit },
        }),
        users.countDocuments({
          'deletion.status': { $in: ['pending', 'failed'] },
          'deletion.createdAt': { $lte: limit },
        }),
      ]);
      return due + unpublished;
    },
    async removeSessions(userId) {
      await Promise.all([
        db.collection('sessions').deleteMany({
          $or: [{ userId }, { 'testAccount.actorUserId': userId }],
        }),
        db.collection('development_sessions').deleteMany({ userId }),
        db.collection('development_codes').deleteMany({ userId }),
        db.collection('login_attempts').deleteMany({ 'link.userId': userId }),
      ]);
    },
  };
}
