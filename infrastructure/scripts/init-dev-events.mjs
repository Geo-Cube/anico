import { randomBytes } from 'node:crypto';
import { environmentArgument, secret, setSecret } from './private-config.mjs';
import { devEventsCredentialsSchema } from '../src/dev-events.ts';
try {
  const { environment, args } = environmentArgument();
  if (args.length) throw new Error('Unexpected arguments');
  const key = `${environment}EventsCredentials`;
  const existing = secret(key, true);
  const credentials = devEventsCredentialsSchema.parse({
    ...(existing ?? {
      adminPassword: randomBytes(32).toString('hex'),
      publisherPassword: randomBytes(32).toString('hex'),
    }),
    breederPublisherPassword:
      existing?.breederPublisherPassword ?? randomBytes(32).toString('hex'),
    animalConsumerPassword:
      existing?.animalConsumerPassword ?? randomBytes(32).toString('hex'),
  });
  if (JSON.stringify(credentials) !== JSON.stringify(existing))
    setSecret(key, credentials);
  console.log(
    `${environment} event credentials stored encrypted; existing credentials preserved, values hidden.`,
  );
} catch {
  console.error('Event initialization failed; private values hidden');
  process.exitCode = 1;
}
