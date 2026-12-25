import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import {
  configuration,
  environmentArgument,
  secret,
  setSecret,
  privateFile,
} from './private-config.mjs';
import {
  composeForRelease,
  deploymentFor,
  validateRelease,
} from '../../scripts/dev-deployment.mjs';
import {
  databaseCredentialsSchema,
  deployedServiceAccounts,
  prodDatabaseCredentialsSchema,
} from '../src/dev-database.ts';

try {
  const { environment } = environmentArgument();
  const { serviceName, description, production } = deploymentFor(environment);
  const directory = new URL(
    `../../.pulumi/${environment}-deployment/`,
    import.meta.url,
  );
  if (
    configuration()[`anico-foundation:${environment}DeploymentEnabled`]
      ?.value !== 'true'
  ) {
    console.log(JSON.stringify({ enabled: false }));
    process.exit(0);
  }
  let credentials = secret(`${environment}DeploymentCredentials`, true);
  if (!credentials) {
    credentials = { token: randomBytes(32).toString('hex') };
    setSecret(`${environment}DeploymentCredentials`, credentials);
  }
  const release = secret(
    `${environment}AuthCredentials`,
    true,
  )?.bootstrapRelease;
  try {
    validateRelease(release?.references, release?.revision);
  } catch {
    // Obecná chyba níže skrývá detaily; tento pokyn neobsahuje žádné tajné hodnoty.
    console.error(
      `Register a verified four-image bootstrap release: npm run init:dev-auth -w @anico/infrastructure -- --environment ${environment} --release-directory <dir> --revision <sha>`,
    );
    throw new Error('Missing bootstrap release');
  }
  privateFile(
    new URL('input.json', directory),
    JSON.stringify({
      environment,
      serviceName,
      description,
      ...credentials,
      compose: composeForRelease(
        release.references,
        release.revision,
        environment,
      ),
    }),
  );
  // Vyřazené sdílené URI nenechávej ležet v lokálních privátních vstupech.
  rmSync(new URL('mongodb-uri', directory), { force: true });
  // Vlastní DB účty animal-service a breeder-service.
  const services =
    (production
      ? prodDatabaseCredentialsSchema
      : databaseCredentialsSchema
    ).parse(secret(`${environment}DatabaseCredentials`)).services ?? {};
  for (const name of Object.keys(deployedServiceAccounts(environment))) {
    const account = services[name];
    if (!account)
      throw new Error('Run init:dev-database for deployed service accounts');
    privateFile(
      new URL(`${name.replace(/-service$/, '')}-mongodb-uri`, directory),
      `mongodb://${account.username}:${account.password}@anico-${environment}-mongodb:27017/${account.database}?authSource=${account.database}\n`,
    );
  }
  // DSN backendů jako soubor (ne proměnná služby, tu by Coolify dal i frontendu).
  // Bez registrace prázdný soubor = SDK vypnuté.
  // GlitchTip je jen v síti devu; prod do rozhodnutí o přístupu k datům nic neposílá.
  const backendDsn = production
    ? ''
    : (secret('monitoringCredentials', true)?.backendDsn ?? '');
  if (typeof backendDsn !== 'string' || !/^(https?:\/\/\S+)?$/.test(backendDsn))
    throw new Error('Invalid backend DSN');
  privateFile(new URL('sentry-dsn', directory), backendDsn);
  console.log(JSON.stringify({ enabled: true }));
} catch {
  console.error('Cannot prepare the deployment; private values suppressed.');
  process.exitCode = 1;
}
