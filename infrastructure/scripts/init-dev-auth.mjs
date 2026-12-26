import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv, parseArgs } from 'node:util';
import { environmentArgument, secret, setSecret } from './private-config.mjs';
import {
  readReleaseFiles,
  validateRelease,
} from '../../scripts/dev-deployment.mjs';
import {
  assertProductionProviders,
  reconcileAuthProviders,
  rotateSigningKey,
  rotationSteps,
} from '../src/dev-auth.ts';

const newSigningKey = () =>
  generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({
    type: 'pkcs8',
    format: 'pem',
  });

try {
  const { environment, args } = environmentArgument();
  const production = environment === 'prod';
  const key = `${environment}AuthCredentials`;
  const { values } = parseArgs({
    args,
    options: {
      'providers-stdin': { type: 'boolean', default: false },
      'rotate-signing-key': { type: 'string' },
      'release-directory': { type: 'string' },
      revision: { type: 'string' },
    },
    strict: true,
  });
  const rotation = values['rotate-signing-key'];
  if (
    (!production && (values['providers-stdin'] || rotation)) ||
    (rotation !== undefined && !rotationSteps.includes(rotation))
  )
    throw new Error('Unsupported option for this environment');
  // Produkční OIDC credentials se čtou jen ze stdin (řádky GOOGLE_CLIENT_ID=… atd.),
  // aby neskončily v historii shellu ani v souboru devu.
  const source = production
    ? values['providers-stdin']
      ? readFileSync(0, 'utf8')
      : ''
    : readFileSync(
        new URL('../../apps/auth-service/.env', import.meta.url),
        'utf8',
      );
  const env = parseEnv(source);
  let config = secret(key, true);
  const providers = reconcileAuthProviders(
    env,
    config && {
      google: config.google,
      microsoft: config.microsoft,
    },
  );
  if (production)
    assertProductionProviders(providers, secret('devAuthCredentials', true));
  if (!config) {
    config = {
      database: {
        username: `anico_auth_${environment}_app`,
        database: 'anico_auth',
        password: randomBytes(32).toString('hex'),
      },
      signingKey: newSigningKey(),
      gatewayKey: randomBytes(32).toString('base64url'),
    };
  }
  Object.assign(config, providers);
  if (rotation) config = rotateSigningKey(config, rotation, newSigningKey);
  if (values['release-directory'] || values.revision) {
    if (!values['release-directory'] || !values.revision)
      throw new Error('Both release arguments required');
    // Bootstrap release musí obsahovat všechny čtyři images (RELEASE_SERVICES).
    const references = readReleaseFiles(values['release-directory']);
    validateRelease(references, values.revision);
    config.bootstrapRelease = { revision: values.revision, references };
  }
  setSecret(key, config);
  console.log(
    `${environment} auth provider configuration and DB/signing/gateway secrets stored encrypted. Values hidden.${rotation ? ` Signing key rotation: ${rotation} stored.` : ''}`,
  );
} catch {
  console.error(
    'Auth initialization failed; private values suppressed. Check provider configuration and optional verified release artifacts.',
  );
  process.exitCode = 1;
}
