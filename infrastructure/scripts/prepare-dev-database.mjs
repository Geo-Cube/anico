import { readFileSync, readdirSync, rmSync } from 'node:fs';
import {
  configuration,
  environmentArgument,
  secret,
  pulumi,
  privateFile,
} from './private-config.mjs';
import {
  devDatabaseSettingsSchema,
  databaseCredentialsSchema,
  prodDatabaseCredentialsSchema,
  prodDatabaseSettingsSchema,
  databaseProvisioningAccounts,
  discoverDatabaseServices,
} from '../src/dev-database.ts';

try {
  const { environment } = environmentArgument();
  const production = environment === 'prod';
  if (
    configuration()[`anico-foundation:${environment}DatabaseEnabled`]?.value !==
    'true'
  ) {
    console.log(JSON.stringify({ enabled: false }));
  } else {
    const settings = (
      production ? prodDatabaseSettingsSchema : devDatabaseSettingsSchema
    ).parse(
      JSON.parse(
        readFileSync(
          new URL(`../${environment}-database.json`, import.meta.url),
          'utf8',
        ),
      ),
    );
    const credentials = (
      production ? prodDatabaseCredentialsSchema : databaseCredentialsSchema
    ).parse(secret(`${environment}DatabaseCredentials`));
    const directory = new URL(
      `../../.pulumi/${environment}-database/`,
      import.meta.url,
    );
    privateFile(
      new URL('mongodb/root-username', directory),
      credentials.root.username,
    );
    privateFile(
      new URL('mongodb/root-password', directory),
      credentials.root.password,
    );
    const users = databaseProvisioningAccounts(
      credentials,
      discoverDatabaseServices(),
    );
    const auth = secret(`${environment}AuthCredentials`, true);
    if (!auth && production)
      throw new Error('Initialize production auth credentials first');
    if (auth) {
      if (
        auth.database?.username !== `anico_auth_${environment}_app` ||
        auth.database.database !== 'anico_auth' ||
        !/^[a-f0-9]{64}$/.test(auth.database.password)
      )
        throw new Error('Invalid auth account');
      users.push({ ...auth.database, active: true, databases: ['anico_auth'] });
    }
    privateFile(
      new URL('mongodb/users.json', directory),
      JSON.stringify(users),
    );
    // Produkční DB nemá tunel ani soukromé konfigurace vývojářů.
    if (production) {
      console.log(JSON.stringify({ enabled: true }));
      process.exit(0);
    }
    const token = pulumi([
      'stack',
      'output',
      'devDatabaseTunnelToken',
      '--stack',
      'shared',
      '--show-secrets',
    ]).trim();
    if (!/^[A-Za-z0-9+/=_-]{50,}$/.test(token))
      throw new Error('Missing tunnel token; run Pulumi up first');
    privateFile(new URL('tunnel/tunnel-token', directory), token);
    const clients = new URL('clients/', directory);
    privateFile(
      new URL('.managed', clients),
      'Private developer configurations; share each file only with its owner.\n',
    );
    for (const name of readdirSync(clients))
      if (
        name.endsWith('.env') &&
        !credentials.developers.some(
          (member) => member.active && `${member.login}.env` === name,
        )
      )
        rmSync(new URL(name, clients));
    for (const member of credentials.developers.filter(
      (value) => value.active,
    )) {
      const uri = `mongodb://${member.username}:${member.password}@127.0.0.1:${settings.localPort}/${member.database}?authSource=${member.database}`;
      privateFile(
        new URL(`${member.login}.env`, clients),
        `NODE_ENV=development\nLOG_LEVEL=debug\nPORT=3000\nMONGODB_URI=${uri}\n`,
      );
    }
    console.log(JSON.stringify({ enabled: true }));
  }
} catch {
  console.error(
    'Private database preparation failed. Check Pulumi configuration and tunnel output; values suppressed.',
  );
  process.exitCode = 1;
}
