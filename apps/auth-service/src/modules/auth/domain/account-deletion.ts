import type { UserDeletedEvent } from '@anico/shared-schemas';

/** Time during which the user may still change their mind. */
export const DELETION_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export interface DeletionRequest {
  requestedAt: Date;
  scheduledFor: Date;
}

/** What remains of a closed account: the pseudonymous id and its outbox event. */
export interface ClosedAccount {
  userId: string;
  status: 'deleted';
  roles: [];
  deletion: {
    id: string;
    type: 'user.deleted';
    status: 'pending' | 'published' | 'failed';
    createdAt: Date;
    event: UserDeletedEvent;
  };
}

export type DeletionRequestOutcome =
  | { status: 'requested'; request: DeletionRequest }
  | { status: 'owner' }
  | { status: 'inactive' };

export interface AccountDeletionRepository {
  /** Idempotent: a repeated request keeps the original schedule. */
  request(
    userId: string,
    request: DeletionRequest,
  ): Promise<DeletionRequestOutcome>;
  /** `false` when the account is already closed. Idempotent otherwise. */
  cancel(userId: string): Promise<boolean>;
  /**
   * Closes one due account in a single document write (personal data and
   * identities out, `user.deleted` event in) and returns its id. A concurrent
   * cancellation and closing exclude each other.
   */
  closeNextDue(now: Date): Promise<string | null>;
  /** Accounts due or closed before `limit` whose `user.deleted` is not in the broker yet. */
  countOverdue(limit: Date): Promise<number>;
  /** Removes sessions, delegated sessions and login attempts of the user. */
  removeSessions(userId: string): Promise<void>;
}
