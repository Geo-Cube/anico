import { z } from 'zod';
import { IdentitySchema } from './identity.js';

export const AuthProviderSchema = z.enum(['google', 'microsoft', 'apple']);

export const ProvidersResponseSchema = z.strictObject({
  providers: z.array(AuthProviderSchema),
});

/** Real account that switched into a dev test account and may return to it. */
export const TestAccountActorSchema = z.strictObject({
  userId: z.uuid(),
  givenName: z.string().max(200).nullable(),
  familyName: z.string().max(200).nullable(),
});

/** Pending request to delete the account; it can be cancelled until the account closes. */
export const AccountDeletionSchema = z.strictObject({
  requestedAt: z.iso.datetime(),
  /** The account closes for good soon after this moment. */
  scheduledFor: z.iso.datetime(),
});

export const SessionSchema = z.strictObject({
  identity: IdentitySchema,
  /** Full name for display only, when the provider sent no name parts. Never split it. */
  displayName: z.string().min(1).max(200).optional(),
  csrfToken: z.string().min(1),
  expiresAt: z.iso.datetime(),
  linkedProviders: z.array(AuthProviderSchema),
  canManageAccounts: z.boolean(),
  /** Dev only: admin/owner may create and switch into test accounts. */
  canUseTestAccounts: z.boolean().optional(),
  /** Present while a test account session was opened by this real account. */
  testAccountActor: TestAccountActorSchema.optional(),
  /** Present while the deletion of the account is requested (browser sessions only). */
  accountDeletion: AccountDeletionSchema.optional(),
});

export const TestAccountSchema = z.strictObject({
  identity: IdentitySchema,
  createdAt: z.iso.datetime(),
  createdBy: z.uuid(),
});

export const TestAccountsResponseSchema = z.strictObject({
  accounts: z.array(TestAccountSchema),
});

/** Without e-mail the service generates a unique address in the reserved .test domain. */
export const CreateTestAccountSchema = z.strictObject({
  givenName: z.string().trim().min(1).max(100),
  familyName: z.string().trim().min(1).max(100),
  email: z.email().max(254).optional(),
  admin: z.boolean().optional(),
});

export const ConnectionStartResponseSchema = z.strictObject({
  url: z.url({ protocol: /^https$/ }),
});

const pathCharacters = /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@/]*$/;
const queryCharacters = /^[A-Za-z0-9\-._~!$&'()*+,;=:@/?%]*$/;
const dotSegment = /(?:^|\/)\.{1,2}(?:\/|$)/;
const invalidEscape = /%(?![0-9A-Fa-f]{2})/;
const apiPath = /^\/api(?:\/|$)/i;

/**
 * In-app path the browser may return to after login. Only plain ASCII paths
 * on this origin qualify: no scheme, host, backslash, fragment, dot segment,
 * encoded path separator or API route. Anything else is rejected, not fixed up.
 */
export function isSafeReturnPath(value: string): boolean {
  if (value.length > 160) return false;
  const queryStart = value.indexOf('?');
  const path = queryStart === -1 ? value : value.slice(0, queryStart);
  const query = queryStart === -1 ? '' : value.slice(queryStart + 1);
  return (
    pathCharacters.test(path) &&
    !path.includes('//') &&
    !dotSegment.test(path) &&
    !apiPath.test(path) &&
    queryCharacters.test(query) &&
    !invalidEscape.test(query)
  );
}

export const SafeReturnPathSchema = z
  .string()
  .refine(isSafeReturnPath, 'Invalid return path');

/** Closed set of public login failure codes; never provider text or details. */
export const LoginErrorCodeSchema = z.enum([
  'LOGIN_CANCELLED',
  'LOGIN_EXPIRED',
  'LOGIN_FAILED',
  'ACCOUNT_DISABLED',
  'IDENTITY_ALREADY_LINKED',
  'RECENT_LOGIN_REQUIRED',
  'PROVIDER_UNAVAILABLE',
]);

export type AuthProvider = z.infer<typeof AuthProviderSchema>;
export type ProvidersResponse = z.infer<typeof ProvidersResponseSchema>;
export type AccountDeletion = z.infer<typeof AccountDeletionSchema>;
export type Session = z.infer<typeof SessionSchema>;
export type ConnectionStartResponse = z.infer<
  typeof ConnectionStartResponseSchema
>;
export type SafeReturnPath = z.infer<typeof SafeReturnPathSchema>;
export type LoginErrorCode = z.infer<typeof LoginErrorCodeSchema>;
export type TestAccountActor = z.infer<typeof TestAccountActorSchema>;
export type TestAccount = z.infer<typeof TestAccountSchema>;
export type TestAccountsResponse = z.infer<typeof TestAccountsResponseSchema>;
export type CreateTestAccountInput = z.infer<typeof CreateTestAccountSchema>;
