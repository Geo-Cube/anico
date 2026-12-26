import { z } from 'zod';

const variableName = z.string().regex(/^[A-Z_][A-Z0-9_]*$/);
const variables = z.record(variableName, z.string().max(16_384));
const logLevel = z.enum([
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
]);
// Proměnné, které už sdílené prostředí nesmí obsahovat; configure:applications je smaže.
// SENTRY_DSN dostávají jen backendy jako soubor (configure:dev-deployment), sdílená
// proměnná by se přes Coolify dostala i do frontendu; jako override se odmítne.
// MONGODB_URI žádná aplikace nečte (každá služba má vlastní DB secret soubor);
// starší uložené applicationVariables ji mohou obsahovat, proto se při čtení zahodí.
export const RETIRED_APPLICATION_VARIABLES = [
  'SENTRY_DSN',
  'MONGODB_URI',
] as const;
const environment = z.object({
  sourceBranch: z.string().min(1),
  logLevel,
});

export const applicationSettingsSchema = z.object({
  projectName: z.literal('AniCo'),
  managedDescription: z.literal(
    'Managed by AniCo Ansible: application environments',
  ),
  environments: z.object({ dev: environment, prod: environment }).strict(),
  images: z.object({
    frontend: z.literal('ghcr.io/geo-cube/anico-frontend'),
  }),
});

export const applicationVariablesSchema = z
  .object({ dev: variables.default({}), prod: variables.default({}) })
  .strict();

export function prepareApplicationEnvironments(
  rawSettings: unknown,
  rawVariables: unknown = {},
) {
  const settings = applicationSettingsSchema.parse(rawSettings);
  const overrides = applicationVariablesSchema.parse(rawVariables);
  const environments = Object.fromEntries(
    (['dev', 'prod'] as const).map((name) => {
      const defaults = settings.environments[name];
      const values: Record<string, string> = {
        NODE_ENV: 'production',
        APP_ENV: name,
        LOG_LEVEL: defaults.logLevel,
        ...Object.fromEntries(
          Object.entries(overrides[name]).filter(
            ([key]) => key !== 'MONGODB_URI',
          ),
        ),
      };
      // The dev environment also runs optimized production images.
      z.literal('production').parse(values.NODE_ENV);
      z.literal(name).parse(values.APP_ENV);
      logLevel.parse(values.LOG_LEVEL);
      for (const key of RETIRED_APPLICATION_VARIABLES)
        if (key in values)
          throw new Error(
            `${key} is not an application variable; the GlitchTip backend DSN is delivered as a secret file by configure:dev-deployment`,
          );
      // Test accounts and local development login must never reach production.
      for (const key of [
        'AUTH_TEST_ACCOUNTS_ENABLED',
        'AUTH_DEVELOPMENT_ENABLED',
      ])
        if (name !== 'dev' && values[key] !== undefined)
          throw new Error(`${key} is allowed only in dev`);
      return [
        name,
        {
          sourceBranch: defaults.sourceBranch,
          variables: values,
          retiredVariables: [...RETIRED_APPLICATION_VARIABLES],
        },
      ];
    }),
  );
  return {
    projectName: settings.projectName,
    managedDescription: settings.managedDescription,
    environments,
  };
}
