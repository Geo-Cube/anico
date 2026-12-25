import type { Logger } from 'pino';
import { AuthError } from '../domain/auth.js';
import {
  DELETION_GRACE_MS,
  type AccountDeletionRepository,
} from '../domain/account-deletion.js';
import type { AuthenticatedSession, AuthService } from './auth.js';
import { workerLoop } from './worker-loop.js';

/** Request and cancellation by the signed-in user of a browser session. */
export function createAccountDeletionService(options: {
  auth: Pick<AuthService, 'requireRecentLogin'>;
  repository: AccountDeletionRepository;
  now?: () => Date;
}) {
  const { auth, repository } = options;
  const now = options.now ?? (() => new Date());
  return {
    async request({ user, session }: AuthenticatedSession) {
      if (session.testAccount)
        throw new AuthError(403, 'TEST_ACCOUNT_DELETION_FORBIDDEN');
      auth.requireRecentLogin(session);
      const requestedAt = now();
      const outcome = await repository.request(user.userId, {
        requestedAt,
        scheduledFor: new Date(requestedAt.getTime() + DELETION_GRACE_MS),
      });
      if (outcome.status === 'owner')
        throw new AuthError(409, 'OWNER_ACCOUNT_DELETION_FORBIDDEN');
      if (outcome.status === 'inactive')
        throw new AuthError(401, 'ACCOUNT_DISABLED');
      return outcome.request;
    },
    /** Keeping the account is the safe direction: no recent login needed. */
    async cancel({ user }: AuthenticatedSession) {
      if (!(await repository.cancel(user.userId)))
        throw new AuthError(401, 'ACCOUNT_DISABLED');
    },
  };
}
export type AccountDeletionService = ReturnType<
  typeof createAccountDeletionService
>;

/** Periodically closes accounts whose grace period has ended. */
export function accountClosingJob(options: {
  repository: AccountDeletionRepository;
  logger: Logger;
  now?: () => Date;
}) {
  const { repository, logger } = options;
  const now = options.now ?? (() => new Date());
  async function once() {
    const userId = await repository.closeNextDue(now());
    if (!userId) return false;
    // A closed account no longer authenticates; leftovers after a crash here
    // are unusable and expire by the TTL index within 24 hours.
    await repository.removeSessions(userId);
    logger.info('Account closed; user.deleted event stored');
    return true;
  }
  const loop = workerLoop({
    name: 'Account closing job',
    once,
    onError: () =>
      logger.error(
        'Account closing job failed; retrying, private details hidden',
      ),
    pauseMs: 60_000,
  });
  return { once, start: loop.start, stop: loop.stop };
}

const OVERDUE_MS = 60 * 60 * 1000;

/**
 * Reports deletions that did not reach the broker within an hour. The message is
 * repeated while the problem lasts; the server watchdog looks for its text.
 */
export function overdueDeletionMonitor(options: {
  repository: AccountDeletionRepository;
  logger: Logger;
  now?: () => Date;
}) {
  const { repository, logger } = options;
  const now = options.now ?? (() => new Date());
  async function once() {
    const count = await repository.countOverdue(
      new Date(now().getTime() - OVERDUE_MS),
    );
    if (count > 0) logger.error(`Account deletion overdue; ${count} accounts`);
    return false;
  }
  const loop = workerLoop({
    name: 'Overdue deletion monitor',
    once,
    onError: () => logger.error('Account deletion state unavailable'),
    pauseMs: 10 * 60_000,
  });
  return { once, start: loop.start, stop: loop.stop };
}
