import { createHash, createPublicKey } from 'node:crypto';
import { z } from 'zod';

// Single-quoted dotenv values preserve #, $, backslashes and spaces literally.
// Reject delimiters/newlines instead of permitting provider.env injection.
const clientSecret = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[^\r\n\0']+$/);
const google = z.strictObject({
  clientId: z.string().regex(/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/),
  clientSecret,
});
const microsoft = z.strictObject({
  clientId: z.string().regex(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i),
  clientSecret,
});
const providersSchema = z.strictObject({
  google,
  microsoft: microsoft.optional(),
});
export type AuthProviders = z.infer<typeof providersSchema>;

export function reconcileAuthProviders(
  env: NodeJS.ProcessEnv,
  existing?: AuthProviders,
): AuthProviders {
  function credentials(prefix: string, fallback: unknown) {
    const clientId = env[`${prefix}_CLIENT_ID`];
    const secret = env[`${prefix}_CLIENT_SECRET`];
    if (clientId === undefined && secret === undefined) return fallback;
    return { clientId, clientSecret: secret };
  }
  const result = providersSchema.safeParse({
    google: credentials('GOOGLE', existing?.google),
    microsoft: credentials('MICROSOFT', existing?.microsoft),
  });
  if (!result.success)
    throw new Error(
      'Invalid or incomplete auth provider configuration; values hidden',
    );
  return result.data.microsoft ? result.data : { google: result.data.google };
}

export function authProviderEnvironment(providers: AuthProviders): string {
  const parsed = providersSchema.safeParse(providers);
  if (!parsed.success)
    throw new Error('Invalid auth provider configuration; values hidden');
  const lines = [
    `GOOGLE_CLIENT_ID='${parsed.data.google.clientId}'`,
    `GOOGLE_CLIENT_SECRET='${parsed.data.google.clientSecret}'`,
  ];
  if (parsed.data.microsoft) {
    lines.push(
      `MICROSOFT_CLIENT_ID='${parsed.data.microsoft.clientId}'`,
      `MICROSOFT_CLIENT_SECRET='${parsed.data.microsoft.clientSecret}'`,
    );
  }
  return lines.join('\n') + '\n';
}

/** Produkce potřebuje oba poskytovatele a vlastní OIDC registrace, ne ty z devu. */
export function assertProductionProviders(
  production: AuthProviders,
  development: Partial<AuthProviders> | undefined,
) {
  if (!production.microsoft)
    throw new Error('Production requires Google and Microsoft credentials');
  if (
    production.google.clientId === development?.google?.clientId ||
    production.microsoft.clientId === development?.microsoft?.clientId
  )
    throw new Error('Production must not reuse development OIDC clients');
}

export interface SigningKeys {
  signingKey: string;
  /** Připravený, ještě nepoužívaný klíč; veřejná část už je v sadě. */
  nextSigningKey?: string | undefined;
  /** Veřejná část předchozího klíče, dokud mohou platit jím podepsané tokeny. */
  previousPublicKey?: string | undefined;
}

const publicPem = (pem: string) =>
  createPublicKey(pem).export({ type: 'spki', format: 'pem' }).toString();

/** Veřejná JWKS sada ve stejném tvaru a se stejným `kid` jako `signer.ts` v auth-service. */
export function identityKeySet(keys: SigningKeys) {
  return {
    keys: [keys.signingKey, keys.nextSigningKey, keys.previousPublicKey]
      .filter((pem) => pem !== undefined)
      .map((pem) => {
        const spki = publicPem(pem);
        const { kty, crv, x, y } = createPublicKey(spki).export({
          format: 'jwk',
        });
        if (kty !== 'EC' || crv !== 'P-256')
          throw new Error('Identity signing requires a P-256 key');
        return {
          kty,
          crv,
          x,
          y,
          kid: createHash('sha256').update(spki).digest('base64url'),
          alg: 'ES256',
          use: 'sig',
        };
      }),
  };
}

export const rotationSteps = ['prepare', 'activate', 'finish'] as const;
export type RotationStep = (typeof rotationSteps)[number];

/**
 * Rotace bez výpadku: backendy musí nový veřejný klíč znát dřív, než jím auth-service
 * začne podepisovat, a starý až do vypršení posledního tokenu.
 */
export function rotateSigningKey<T extends SigningKeys>(
  config: T,
  step: RotationStep,
  generate: () => string,
): T {
  const { nextSigningKey, previousPublicKey, ...rest } = config;
  if (step === 'prepare') {
    if (nextSigningKey || previousPublicKey)
      throw new Error('A signing key rotation is already in progress');
    return { ...config, nextSigningKey: generate() };
  }
  if (step === 'activate') {
    if (!nextSigningKey) throw new Error('Prepare the next signing key first');
    return {
      ...rest,
      signingKey: nextSigningKey,
      previousPublicKey: publicPem(config.signingKey),
    } as unknown as T;
  }
  if (!previousPublicKey) throw new Error('Activate the new signing key first');
  return rest as unknown as T;
}
