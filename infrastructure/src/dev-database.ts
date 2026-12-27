import { z } from 'zod';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Environment } from './environment.js';

const serviceName = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*-service$/);

export function discoverDatabaseServices(
  root = fileURLToPath(new URL('../../', import.meta.url)),
): string[] {
  const registry = join(root, 'infrastructure/dev-database-services.json');
  const services = existsSync(registry)
    ? z
        .array(serviceName)
        .min(1)
        .parse(JSON.parse(readFileSync(registry, 'utf8')))
    : [];
  if (new Set(services).size !== services.length)
    throw new Error('Duplicate registered database service');
  for (const directory of readdirSync(join(root, 'apps'), {
    withFileTypes: true,
  })) {
    if (!directory.isDirectory() || directory.name.startsWith('.')) continue;
    let manifest: { name?: string; dependencies?: Record<string, string> };
    try {
      manifest = JSON.parse(
        readFileSync(
          join(root, 'apps', directory.name, 'package.json'),
          'utf8',
        ),
      );
    } catch {
      throw new Error(
        'Every app must have a valid package manifest before database provisioning',
      );
    }
    if (!manifest.dependencies?.mongoose) continue;
    const name = serviceName.parse(directory.name);
    if (manifest.name !== `@anico/${name}`)
      throw new Error(
        'Database service workspace does not match its directory',
      );
    if (!services.includes(name)) services.push(name);
  }
  return services.sort();
}

export function databaseProvisioningAccounts(
  credentials: DatabaseCredentials,
  rawServices: string[],
) {
  const services = z.array(serviceName).min(1).parse(rawServices);
  if (new Set(services).size !== services.length)
    throw new Error('Database services must be unique');
  return [
    ...credentials.developers.map(({ email: _email, ...member }) => {
      const suffix = member.login.toLowerCase().replaceAll('-', '_');
      // Osobní účet se přihlašuje do své `anico_breeding_<login>`; k ní patří
      // pracovní DB každé registrované služby.
      const databases = [
        ...new Set([
          member.database,
          ...services.map(
            (name) =>
              `anico_${name.replace(/-service$/, '').replaceAll('-', '_')}_${suffix}`,
          ),
        ]),
      ].sort();
      if (databases.some((name) => Buffer.byteLength(name) > 63))
        throw new Error('Personal database identifier exceeds MongoDB limits');
      return { ...member, databases };
    }),
    ...Object.values(credentials.services ?? {}).map((service) => ({
      ...service,
      databases: [service.database],
    })),
  ];
}

export const devDatabaseSettingsSchema = z.strictObject({
  hostname: z.literal('db-dev.anico.online'),
  project: z.literal('anico-dev-database'),
  containerName: z.literal('anico-dev-mongodb'),
  volume: z.literal('anico-dev-mongodb'),
  dataNetwork: z.literal('anico-dev-data'),
  egressNetwork: z.literal('anico-dev-app'),
  rootDirectory: z.literal('/srv/anico/dev/database'),
  image: z.string().regex(/^mongo:8\.0@sha256:[a-f0-9]{64}$/),
  localPort: z.number().int().min(1024).max(65535),
  wiredTigerCacheGB: z.number().min(0.25).max(1),
  perThreadAllocator: z.boolean(),
});
export const databaseMemberSchema = z.strictObject({
  login: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/),
  email: z.email().trim().toLowerCase(),
});
export const databaseMembersSchema = z
  .array(databaseMemberSchema)
  .min(1)
  .superRefine((members, context) => {
    if (
      new Set(members.map((member) => member.login.toLowerCase())).size !==
      members.length
    )
      context.addIssue({ code: 'custom', message: 'Duplicate database login' });
    if (new Set(members.map((member) => member.email)).size !== members.length)
      context.addIssue({
        code: 'custom',
        message: 'Duplicate database identity',
      });
  });

/** Produkční DB nemá přístup zvenku: žádný tunel, hostname ani lokální port. */
export const prodDatabaseSettingsSchema = z.strictObject({
  project: z.literal('anico-prod-database'),
  containerName: z.literal('anico-prod-mongodb'),
  volume: z.literal('anico-prod-mongodb'),
  dataNetwork: z.literal('anico-prod-data'),
  rootDirectory: z.literal('/srv/anico/prod/database'),
  image: devDatabaseSettingsSchema.shape.image,
  wiredTigerCacheGB: devDatabaseSettingsSchema.shape.wiredTigerCacheGB,
  // MongoDB 8.0 na jádru serveru bez něj nenastartuje (SERVER-121912, SERVER-136848).
  perThreadAllocator: z.literal(true),
});
const password = z.string().regex(/^[a-f0-9]{64}$/);
const developerAccount = z.strictObject({
  login: databaseMemberSchema.shape.login,
  email: databaseMemberSchema.shape.email,
  username: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/),
  database: z.string().regex(/^anico_breeding_[a-z0-9_]+$/),
  password,
  active: z.boolean(),
});
/** Nasazené doménové služby: v každém prostředí vlastní DB a účet každé služby. */
export const deployedServiceAccounts = (environment: Environment) =>
  ({
    'animal-service': {
      username: `anico_animal_${environment}_app`,
      database: 'anico_animal',
    },
    'breeder-service': {
      username: `anico_breeder_${environment}_app`,
      database: 'anico_breeder',
    },
  }) as const;
type DeployedService = keyof ReturnType<typeof deployedServiceAccounts>;
const deployedServices = Object.keys(deployedServiceAccounts('dev')) as [
  DeployedService,
  ...DeployedService[],
];
const serviceAccount = z.strictObject({
  username: z.string().regex(/^anico_[a-z]+_(?:dev|prod)_app$/),
  database: z.string().regex(/^anico_[a-z]+$/),
  password,
});
const credentialsSchemaFor = (environment: Environment) =>
  z.preprocess(
    // Uložené credentials mohou obsahovat vyřazený účet ukázkové služby (`app`);
    // čtení ho zahodí, další `init:dev-database` zapíše už jen aktuální tvar.
    (raw) => {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
        return raw;
      const { app: _app, ...current } = raw as Record<string, unknown>;
      return current;
    },
    z
      .strictObject({
        version: z.literal(1),
        root: z.strictObject({ username: z.literal('anico_root'), password }),
        // Starší konfigurace pole nemá; doplní ho další `init:dev-database`.
        services: z
          .partialRecord(z.enum(deployedServices), serviceAccount)
          .optional(),
        developers: z.array(developerAccount),
      })
      .superRefine((credentials, context) => {
        if (environment === 'prod' && credentials.developers.length)
          context.addIssue({
            code: 'custom',
            message: 'Production has no developer accounts',
          });
        const services = Object.entries(credentials.services ?? {});
        const accounts = [
          ...services.map(([, value]) => value),
          ...credentials.developers,
        ];
        if (
          new Set(accounts.map((a) => a.database)).size !== accounts.length ||
          new Set(accounts.map((a) => a.username)).size !== accounts.length ||
          new Set([
            credentials.root.password,
            ...accounts.map((a) => a.password),
          ]).size !==
            accounts.length + 1
        )
          context.addIssue({
            code: 'custom',
            message: 'Database accounts must be independent',
          });
        for (const [name, value] of services) {
          const expected =
            deployedServiceAccounts(environment)[name as DeployedService];
          if (
            value.username !== expected.username ||
            value.database !== expected.database
          )
            context.addIssue({
              code: 'custom',
              message: 'Unexpected deployed service account',
            });
        }
        for (const member of credentials.developers) {
          const suffix = member.login.toLowerCase().replaceAll('-', '_');
          if (
            member.username !== `dev_${suffix}` ||
            member.database !== `anico_breeding_${suffix}`
          )
            context.addIssue({
              code: 'custom',
              message: 'Workspace does not match its owner',
            });
        }
      }),
  );
export const databaseCredentialsSchema = credentialsSchemaFor('dev');
export const prodDatabaseCredentialsSchema = credentialsSchemaFor('prod');
export type DatabaseCredentials = z.infer<typeof databaseCredentialsSchema>;

export function reconcileDatabaseCredentials(
  rawMembers: unknown,
  rawExisting: unknown,
  generatePassword: () => string,
): DatabaseCredentials {
  const members = databaseMembersSchema.parse(rawMembers);
  const existing =
    rawExisting === undefined
      ? undefined
      : databaseCredentialsSchema.parse(rawExisting);
  const developers = (existing?.developers ?? []).map((member) => ({
    ...member,
    active: false,
  }));
  for (const member of members) {
    const previous = developers.find(
      (value) => value.login.toLowerCase() === member.login.toLowerCase(),
    );
    if (previous) {
      previous.email = member.email;
      previous.active = true;
    } else {
      const suffix = member.login.toLowerCase().replaceAll('-', '_');
      developers.push({
        ...member,
        username: `dev_${suffix}`,
        database: `anico_breeding_${suffix}`,
        password: generatePassword(),
        active: true,
      });
    }
  }
  return databaseCredentialsSchema.parse({
    ...sharedAccounts('dev', existing, generatePassword),
    developers,
  });
}

function sharedAccounts(
  environment: Environment,
  existing: DatabaseCredentials | undefined,
  generatePassword: () => string,
) {
  return {
    version: 1,
    root: existing?.root ?? {
      username: 'anico_root',
      password: generatePassword(),
    },
    services: Object.fromEntries(
      deployedServices.map((name) => [
        name,
        existing?.services?.[name] ?? {
          ...deployedServiceAccounts(environment)[name],
          password: generatePassword(),
        },
      ]),
    ),
  };
}

/** Produkční účty; opakované spuštění zachová hesla. */
export function reconcileProdDatabaseCredentials(
  rawExisting: unknown,
  generatePassword: () => string,
): DatabaseCredentials {
  const existing =
    rawExisting === undefined
      ? undefined
      : prodDatabaseCredentialsSchema.parse(rawExisting);
  return prodDatabaseCredentialsSchema.parse({
    ...sharedAccounts('prod', existing, generatePassword),
    developers: [],
  });
}
