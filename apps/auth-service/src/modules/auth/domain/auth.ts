import type {
  AuthProvider,
  Identity,
  Role,
  UserRegisteredEvent,
} from '@anico/shared-schemas';
import type { DeletionRequest } from './account-deletion.js';
export type Provider = AuthProvider;
export interface ExternalIdentity {
  provider: Provider;
  issuer: string;
  subject: string;
  givenName: string | null;
  familyName: string | null;
  /** Full name, present only when the provider sent neither name part. */
  displayName?: string;
  email: string | null;
}
export interface User extends Identity {
  /** `deleted` = closed account without personal data (`ClosedAccount`). */
  status: 'active' | 'disabled' | 'deleted';
  /** Only for showing the account until the provider sends the name parts. */
  displayName?: string;
  fixture?: boolean;
  /** Dev-only account created by an admin/owner; it has no provider identity. */
  testAccount?: { createdBy: string; createdAt: Date };
  registration?: {
    id: string;
    type: 'user.registered';
    status: 'pending' | 'published' | 'failed';
    createdAt: Date;
    event?: UserRegisteredEvent;
  };
  /** Pending request of the user; the account closes after `scheduledFor`. */
  deletionRequest?: DeletionRequest;
}
export interface Session {
  userId: string;
  csrfToken: string;
  expiresAt: Date;
  authenticatedAt?: Date;
  /**
   * Dev-only test account session opened by a real admin/owner. The actor's own
   * session stays valid and is identified only by its hash.
   */
  testAccount?: { actorUserId: string; returnSessionHash: string };
}
export interface LoginAttempt {
  provider: Provider;
  state: string;
  nonce: string;
  verifier: string;
  browserHash: string;
  expiresAt: Date;
  link?: { userId: string; sessionHash: string };
  returnTo?: string;
  /**
   * Hashes of the sessions a successful login replaces, recorded when it starts:
   * a cross-site form_post callback (Apple) does not carry their Lax cookies.
   */
  replaces?: string[];
}
export interface AuthRepository {
  register(identity: ExternalIdentity): Promise<User>;
  user(userId: string): Promise<User | null>;
  linkedProviders(userId: string): Promise<Provider[]>;
  linkIdentity(userId: string, identity: ExternalIdentity): Promise<User>;
  createSession(hash: string, session: Session): Promise<void>;
  session(hash: string, now: Date): Promise<Session | null>;
  revoke(hash: string): Promise<void>;
  saveAttempt(hash: string, attempt: LoginAttempt): Promise<void>;
  consumeAttempt(
    hash: string,
    browserHash: string,
    now: Date,
  ): Promise<LoginAttempt | null>;
  setAdmin(
    actorId: string,
    userId: string,
    admin: boolean,
  ): Promise<User | null>;
}
export interface ProviderClient {
  authorize(input: {
    state: string;
    nonce: string;
    verifier: string;
    callback: string;
    prompt?: 'select_account';
  }): Promise<string>;
  exchange(input: {
    state: string;
    nonce: string;
    verifier: string;
    callback: string;
    response: URL | Request;
  }): Promise<ExternalIdentity>;
}
export class AuthError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    /** Callback failures of an account-linking attempt return to the account page. */
    public readonly flow: 'login' | 'link' = 'login',
  ) {
    super(code);
  }
}
export function initialRoles(): Role[] {
  return ['breeder'];
}
