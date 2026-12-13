import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import {
  configuration,
  secret,
  setSecret,
  privateFile,
} from './private-config.mjs';
import {
  composeForRelease,
  deployment,
  validateRelease,
} from '../../scripts/dev-deployment.mjs';
import {
  databaseCredentialsSchema,
  DEPLOYED_SERVICE_ACCOUNTS,
} from '../src/dev-database.ts';

try {
  if (
    configuration()['anico-foundation:devDeploymentEnabled']?.value !== 'true'
  ) {
    console.log(JSON.stringify({ enabled: false }));
    process.exit(0);
  }
  let credentials = secret('devDeploymentCredentials', true);
  if (!credentials) {
    credentials = { token: randomBytes(32).toString('hex') };
    setSecret('devDeploymentCredentials', credentials);
  }
  const release = secret('devAuthCredentials', true)?.bootstrapRelease;
  try {
    validateRelease(release?.references, release?.revision);
  } catch {
    // Obecná chyba níže skrývá detaily; tento pokyn neobsahuje žádné tajné hodnoty.
    console.error(
      'Register a verified four-image bootstrap release: npm run init:dev-auth -w @anico/infrastructure -- --release-directory <dir> --revision <sha>',
    );
    throw new Error('Missing bootstrap release');
  }
  privateFile(
    new URL('../../.pulumi/dev-deployment/input.json', import.meta.url),
    JSON.stringify({
      ...deployment,
      ...credentials,
      compose: composeForRelease(release.references, release.revision),
    }),
  );
  // Vyřazené sdílené URI nenechávej ležet v lokálních privátních vstupech.
  rmSync(new URL('../../.pulumi/dev-deployment/mongodb-uri', import.meta.url), {
    force: true,
  });
  // Vlastní DB účty animal-service a breeder-service.
  const services =
    databaseCredentialsSchema.parse(secret('devDatabaseCredentials'))
      .services ?? {};
  for (const name of Object.keys(DEPLOYED_SERVICE_ACCOUNTS)) {
    const account = services[name];
    if (!account)
      throw new Error('Run init:dev-database for deployed service accounts');
    privateFile(
      new URL(
        `../../.pulumi/dev-deployment/${name.replace(/-service$/, '')}-mongodb-uri`,
        import.meta.url,
      ),
      `mongodb://${account.username}:${account.password}@anico-dev-mongodb:27017/${account.database}?authSource=${account.database}\n`,
    );
  }
  // DSN backendů jako soubor (ne proměnná služby, tu by Coolify dal i frontendu).
  // Bez registrace prázdný soubor = SDK vypnuté.
  const backendDsn = secret('monitoringCredentials', true)?.backendDsn ?? '';
  if (typeof backendDsn !== 'string' || !/^(https?:\/\/\S+)?$/.test(backendDsn))
    throw new Error('Invalid backend DSN');
  privateFile(
    new URL('../../.pulumi/dev-deployment/sentry-dsn', import.meta.url),
    backendDsn,
  );
  console.log(JSON.stringify({ enabled: true }));
} catch {
  console.error(
    'Cannot prepare development deployment; private values suppressed.',
  );
  process.exitCode = 1;
}
