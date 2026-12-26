import { createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { environmentArgument, secret, privateFile } from './private-config.mjs';
import {
  deploymentFor,
  GATEWAY_RUNTIME_VERSION,
} from '../../scripts/dev-deployment.mjs';
import { authProviderEnvironment, identityKeySet } from '../src/dev-auth.ts';
import { gatewayConfiguration } from '../src/gateway.ts';
try {
  const { environment } = environmentArgument();
  const target = deploymentFor(environment);
  const c = secret(`${environment}AuthCredentials`, true);
  if (!c) {
    console.log(JSON.stringify({ enabled: false }));
    process.exit(0);
  }
  if (
    c.database?.username !== `anico_auth_${environment}_app` ||
    c.database.database !== 'anico_auth' ||
    !/^[a-f0-9]{64}$/.test(c.database.password) ||
    !/^[A-Za-z0-9_-]{43}$/.test(c.gatewayKey)
  )
    throw new Error('Invalid auth secrets');
  createPrivateKey(c.signingKey);
  const providerEnv = authProviderEnvironment({
    google: c.google,
    microsoft: c.microsoft,
  });
  const root = new URL(`../../.pulumi/${environment}-auth/`, import.meta.url);
  privateFile(
    new URL('mongodb-uri', root),
    `mongodb://${c.database.username}:${c.database.password}@anico-${environment}-mongodb:27017/anico_auth?authSource=anico_auth\n`,
  );
  privateFile(new URL('provider.env', root), providerEnv);
  privateFile(new URL('signing-key.pem', root), c.signingKey);
  privateFile(new URL('gateway-key', root), c.gatewayKey + '\n');
  if (target.production)
    privateFile(
      new URL('identity-jwks.json', root),
      JSON.stringify(identityKeySet(c)),
    );
  // Dev míří na kontejner spravované služby, prod na jméno ve vyhrazené síti gateway.
  let authHost = target.gatewayAuthAlias;
  if (!authHost) {
    const { uuid } = JSON.parse(
      readFileSync(
        new URL('../../.pulumi/dev-deployment/metadata.json', import.meta.url),
        'utf8',
      ),
    );
    if (!/^[a-zA-Z0-9-]{8,100}$/.test(uuid))
      throw new Error('Missing managed service');
    authHost = `auth-${uuid}`;
  }
  privateFile(
    new URL('gateway.json', root),
    JSON.stringify(
      gatewayConfiguration({
        environment,
        gatewayKey: c.gatewayKey,
        authHost,
        deployHostname: target.apiHostname,
        runtimeVersion: GATEWAY_RUNTIME_VERSION,
      }),
    ),
  );
  console.log(JSON.stringify({ enabled: true }));
} catch {
  console.error(
    'Auth preparation failed; private values suppressed. Check encrypted config and existing deployment metadata.',
  );
  process.exitCode = 1;
}
