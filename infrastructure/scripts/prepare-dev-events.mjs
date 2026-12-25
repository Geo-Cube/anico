import { readFileSync } from 'node:fs';
import { environmentArgument, secret, privateFile } from './private-config.mjs';
import {
  devEventsConfiguration,
  devEventsCredentialsSchema,
  eventsCompose,
  eventsSettingsSchema,
} from '../src/dev-events.ts';
import { containerLimits } from '../src/environment.ts';
try {
  const { environment } = environmentArgument();
  const value = secret(`${environment}EventsCredentials`, true);
  if (!value) {
    console.log(JSON.stringify({ enabled: false }));
    process.exit(0);
  }
  const c = devEventsCredentialsSchema.parse(value);
  const settings = eventsSettingsSchema(environment).parse(
    JSON.parse(
      readFileSync(
        new URL(`../${environment}-events.json`, import.meta.url),
        'utf8',
      ),
    ),
  );
  const server = `nats://${settings.containerName}:4222`;
  const root = new URL(`../../.pulumi/${environment}-events/`, import.meta.url);
  privateFile(
    new URL('server.json', root),
    JSON.stringify(devEventsConfiguration(c, environment)),
  );
  privateFile(
    new URL('publisher.json', root),
    JSON.stringify({
      server,
      user: 'auth-publisher',
      password: c.publisherPassword,
    }),
  );
  for (const [file, user, password] of [
    [
      'breeder-verification-broker.json',
      'breeder-publisher',
      c.breederPublisherPassword,
    ],
    [
      'animal-verification-broker.json',
      'animal-consumer',
      c.animalConsumerPassword,
    ],
  ]) {
    privateFile(
      new URL(file, root),
      JSON.stringify({
        server,
        user,
        password,
      }),
    );
  }
  privateFile(
    new URL('compose.json', root),
    JSON.stringify(
      eventsCompose(
        settings,
        environment,
        containerLimits(environment, 'events'),
      ),
    ),
  );
  console.log(JSON.stringify({ enabled: true }));
} catch {
  console.error('Event preparation failed; private values hidden');
  process.exitCode = 1;
}
