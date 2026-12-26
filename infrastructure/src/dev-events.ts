import { z } from 'zod';
// Jen typ: soubor načítá i lokální launcher v čistém Node, který `.js` nepřeloží na `.ts`.
import type { Environment } from './environment.js';

export const devEventsCredentialsSchema = z.strictObject({
  adminPassword: z.string().regex(/^[a-f0-9]{64}$/),
  publisherPassword: z.string().regex(/^[a-f0-9]{64}$/),
  breederPublisherPassword: z.string().regex(/^[a-f0-9]{64}$/),
  animalConsumerPassword: z.string().regex(/^[a-f0-9]{64}$/),
});
export type DevEventsCredentials = z.infer<typeof devEventsCredentialsSchema>;

export const eventsSettingsSchema = (environment: Environment) =>
  z.strictObject({
    project: z.literal(`anico-${environment}-events`),
    containerName: z.literal(`anico-${environment}-events`),
    network: z.literal(`anico-${environment}-events`),
    volume: z.literal(`anico-${environment}-events-data`),
    rootDirectory: z.literal(`/srv/anico/${environment}/events`),
    image: z.string().regex(/^nats:2\.15\.2-alpine@sha256:[a-f0-9]{64}$/),
  });
export type EventsSettings = z.infer<ReturnType<typeof eventsSettingsSchema>>;

/** Práva jednoho durable pull consumeru: další zpráva, potvrzení a vlastní stav. */
const consumerAccess = (stream: string, consumer: string) => [
  `$JS.API.CONSUMER.MSG.NEXT.${stream}.${consumer}`,
  `$JS.ACK.${stream}.${consumer}.>`,
  `$JS.API.CONSUMER.INFO.${stream}.${consumer}`,
];

/**
 * Dev i prod mají vlastní broker se stejnými streamy, subjecty a účty; název prostředí
 * v subjectu (`anico.dev.…`) je součást kontraktu zpráv, ne označení brokeru.
 */
export function devEventsConfiguration(
  credentials: DevEventsCredentials,
  environment: Environment = 'dev',
) {
  const c = devEventsCredentialsSchema.parse(credentials);
  return {
    server_name: `anico-${environment}-events`,
    listen: '0.0.0.0:4222',
    http: '127.0.0.1:8222',
    max_payload: 16384,
    max_connections: 32,
    jetstream: {
      store_dir: '/data',
      max_mem_store: 16777216,
      max_file_store: 335544320,
      sync_interval: 'always',
    },
    authorization: {
      users: [
        {
          user: 'events-admin',
          password: c.adminPassword,
          permissions: {
            publish: { allow: ['>'] },
            subscribe: { allow: ['>'] },
          },
        },
        {
          user: 'auth-publisher',
          password: c.publisherPassword,
          permissions: {
            publish: {
              allow: [
                'anico.dev.auth.user.registered.v1',
                'anico.dev.auth.user.deleted.v1',
              ],
            },
            subscribe: { allow: ['_INBOX.auth-publisher.>'] },
          },
        },
        {
          // publisher ověření; zároveň odpovídá na dotazy na kontakt (UC-10, ADR-0010):
          // odebírá jen dotazový subject a smí poslat jednu odpověď na inbox tazatele
          user: 'breeder-publisher',
          password: c.breederPublisherPassword,
          permissions: {
            publish: {
              allow: [
                'anico.dev.breeder.verified.v1',
                ...consumerAccess(
                  'ANICO_USER_DELETIONS',
                  'breeder-user-deletions',
                ),
              ],
            },
            subscribe: {
              allow: [
                '_INBOX.breeder-publisher.>',
                'anico.dev.breeder.contact.get.v1',
              ],
            },
            allow_responses: { max: 1, expires: '5s' },
          },
        },
        {
          // odběr ověření; zároveň se ptá na kontakt (UC-10), odpověď čte ve vlastním inboxu
          user: 'animal-consumer',
          password: c.animalConsumerPassword,
          permissions: {
            publish: {
              allow: [
                ...consumerAccess(
                  'ANICO_BREEDER_VERIFICATIONS',
                  'animal-verified-breeders',
                ),
                'anico.dev.breeder.contact.get.v1',
                ...consumerAccess(
                  'ANICO_USER_DELETIONS',
                  'animal-user-deletions',
                ),
              ],
            },
            subscribe: { allow: ['_INBOX.animal-consumer.>'] },
          },
        },
      ],
    },
  };
}

const DAY = 86_400_000_000_000;

/**
 * Registrace a ověření nesou e-maily a jména. Po žádosti o smazání účtu běží sedmidenní
 * lhůta, ve které ještě mohou vzniknout; 7 + 21 dní se vejde do slíbených 30.
 */
export const devRegistrationStream = {
  name: 'ANICO_AUTH_REGISTRATIONS',
  subjects: ['anico.dev.auth.user.registered.v1'],
  storage: 'file' as const,
  retention: 'limits' as const,
  discard: 'new' as const,
  num_replicas: 1,
  max_bytes: 134217728,
  max_age: 21 * DAY,
  max_msgs: -1,
  max_msg_size: 16384,
  duplicate_window: 120000000000,
  deny_delete: true,
  deny_purge: true,
};

export const devBreederVerificationStream = {
  ...devRegistrationStream,
  name: 'ANICO_BREEDER_VERIFICATIONS',
  subjects: ['anico.dev.breeder.verified.v1'],
};

/** Událost nese jen `userId`; delší platnost chrání před výpadkem odběratele. */
export const devUserDeletionStream = {
  ...devRegistrationStream,
  name: 'ANICO_USER_DELETIONS',
  subjects: ['anico.dev.auth.user.deleted.v1'],
  max_bytes: 67108864,
  max_age: 30 * DAY,
};

export const devAnimalVerificationConsumer = {
  durable_name: 'animal-verified-breeders',
  filter_subject: 'anico.dev.breeder.verified.v1',
  deliver_policy: 'all' as const,
  ack_policy: 'explicit' as const,
  ack_wait: 30000000000,
  max_deliver: -1,
  max_ack_pending: 100,
};

export const devBreederDeletionConsumer = {
  ...devAnimalVerificationConsumer,
  durable_name: 'breeder-user-deletions',
  filter_subject: 'anico.dev.auth.user.deleted.v1',
};

export const devAnimalDeletionConsumer = {
  ...devBreederDeletionConsumer,
  durable_name: 'animal-user-deletions',
};

/** Vše, co má v brokeru existovat, v pořadí zakládání. */
export const eventStreams = [
  { stream: devRegistrationStream, consumers: [] },
  {
    stream: devBreederVerificationStream,
    consumers: [devAnimalVerificationConsumer],
  },
  {
    stream: devUserDeletionStream,
    consumers: [devBreederDeletionConsumer, devAnimalDeletionConsumer],
  },
];

/** Compose definice brokeru; hesla jsou jen v souboru `server.json`. */
export function eventsCompose(
  settings: EventsSettings,
  environment: Environment,
  limits: { mem_limit: string; cpus: number },
) {
  const labels = {
    'com.anico.environment': environment,
    'com.anico.managed-by': 'ansible',
  };
  return {
    services: {
      broker: {
        image: settings.image,
        container_name: settings.containerName,
        ...limits,
        user: '1000:1000',
        restart: 'unless-stopped',
        read_only: true,
        cap_drop: ['ALL'],
        security_opt: ['no-new-privileges:true'],
        command: ['--config', '/etc/nats/server.json'],
        networks: ['events'],
        volumes: [
          settings.rootDirectory + '/server.json:/etc/nats/server.json:ro',
          'data:/data',
        ],
        stop_grace_period: '20s',
        labels,
        logging: {
          driver: 'local',
          options: { 'max-size': '10m', 'max-file': '3' },
        },
        healthcheck: {
          test: [
            'CMD',
            'wget',
            '-q',
            '-O',
            '/dev/null',
            'http://127.0.0.1:8222/healthz?js-enabled-only=true',
          ],
          interval: '10s',
          timeout: '3s',
          retries: 5,
        },
      },
    },
    networks: { events: { external: true, name: settings.network } },
    volumes: { data: { name: settings.volume, labels } },
  };
}
