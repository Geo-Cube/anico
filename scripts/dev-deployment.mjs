import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const infrastructure = (name) =>
  JSON.parse(
    readFileSync(new URL(`../infrastructure/${name}`, import.meta.url), 'utf8'),
  );
const foundation = infrastructure('environments.json');
const resourceLimits = infrastructure('resource-limits.json');

/**
 * Verze souborové konfigurace Traefiku (`infrastructure/src/gateway.ts`), kterou release
 * vyžaduje. Zvyš ji s každou změnou, bez níž by nové labely nefungovaly.
 */
export const GATEWAY_RUNTIME_VERSION = '5';

/** Vše, čím se liší dev a prod. Nic jiného v předpisu na prostředí nezávisí. */
export function deploymentFor(environment = 'dev') {
  if (!Object.hasOwn(foundation.environments, environment))
    throw new Error('Unknown deployment environment');
  const settings = foundation.environments[environment];
  const production = environment === 'prod';
  return {
    environment,
    production,
    hostname: settings.hostname,
    apiHostname: `deploy-${environment}.${foundation.domain}`,
    serviceName: `${settings.project}-applications`,
    description: `Managed by AniCo IaC: ${production ? 'production' : 'development'} applications`,
    root: `${foundation.rootDirectory}/${environment}`,
    router: settings.project,
    // Traefik je společný: názvy middleware prostředí se nesmí potkat.
    middleware: production ? 'anico-prod' : 'anico',
    networks: {
      app: settings.appNetwork,
      data: settings.dataNetwork,
      events: settings.eventsNetwork,
      ...(production ? { gateway: settings.gatewayNetwork } : {}),
    },
    origin: `https://${settings.hostname}`,
    issuer: `https://${settings.hostname}/api/auth`,
    audience: `anico-api-${environment}`,
    // Jméno auth-service, na které míří forwardAuth ve vyhrazené síti gateway.
    ...(production ? { gatewayAuthAlias: 'anico-prod-auth-gateway' } : {}),
  };
}

/** Release = vždy všechny čtyři images ze stejné revize. */
export const RELEASE_SERVICES = [
  'frontend',
  'auth-service',
  'animal-service',
  'breeder-service',
];

export function validateRelease(references, revision) {
  if (!/^[a-f0-9]{40}$/.test(revision))
    throw new Error('Invalid release revision');
  if (
    !Array.isArray(references) ||
    references.length !== RELEASE_SERVICES.length
  )
    throw new Error('All release image references are required');
  const images = {};
  for (const service of RELEASE_SERVICES) {
    const matches = references.filter((item) => item.service === service);
    const item = matches[0];
    if (
      matches.length !== 1 ||
      item.revision !== revision ||
      item.image !== `ghcr.io/geo-cube/anico-${service}` ||
      !/^sha256:[a-f0-9]{64}$/.test(item.digest)
    )
      throw new Error('Invalid or mixed release image references');
    images[service] = `${item.image}@${item.digest}`;
  }
  return images;
}

function limits(environment, component) {
  const { memoryMiB, cpus } = resourceLimits[environment][component];
  return { mem_limit: `${memoryMiB}m`, cpus };
}

/** Cesty auth-service dostupné z internetu; cokoli jiného končí na frontendu jako 404. */
function authRule({ hostname, production }) {
  const paths = [
    'Path(`/api/auth/providers`)',
    'Path(`/api/auth/session`)',
    'Path(`/api/auth/logout`)',
    'Path(`/api/auth/account/deletion`)',
    `PathRegexp(\`^/api/auth/login/(${production ? 'google|microsoft' : 'google|microsoft|apple'})(/callback)?$\`)`,
    'PathRegexp(`^/api/auth/connections/(google|microsoft)$`)',
    'PathRegexp(`^/api/auth/users/[a-f0-9-]{36}/admin$`)',
  ];
  // Dokumentace, vývojové přihlášení, testovací účty a JWKS pro lokální služby jen na devu.
  if (!production)
    paths.push(
      'Path(`/api/auth/docs`)',
      'Path(`/api/auth/docs/`)',
      'Path(`/api/auth/openapi.json`)',
      'PathRegexp(`^/api/auth/docs/(initializer[.]js|swagger-ui[.]css|swagger-ui-bundle[.]js|favicon-(16x16|32x32)[.]png)$`)',
      'Path(`/api/auth/.well-known/jwks.json`)',
      'PathRegexp(`^/api/auth/development/(authorize|consent|approve|token|identity|logout)$`)',
      'PathRegexp(`^/api/auth/test-accounts(/return|/[a-f0-9-]{36}/session)?$`)',
    );
  return `Host(\`${hostname}\`) && (${paths.join(' || ')})`;
}

export function composeForRelease(references, revision, environment = 'dev') {
  const target = deploymentFor(environment);
  const { production, router, middleware, networks } = target;
  const images = validateRelease(references, revision);
  const common = {
    restart: 'unless-stopped',
    read_only: true,
    tmpfs: ['/tmp:rw,noexec,nosuid,size=32m'],
    cap_drop: ['ALL'],
    security_opt: ['no-new-privileges:true'],
    stop_grace_period: '15s',
    logging: {
      driver: 'local',
      options: { 'max-size': '10m', 'max-file': '3' },
    },
  };
  const labels = (service, port) => ({
    'traefik.enable': 'true',
    'traefik.docker.network': networks.app,
    [`traefik.http.routers.${router}-${service}.entrypoints`]: 'http',
    [`traefik.http.routers.${router}-${service}.rule`]: `Host(\`${target.hostname}\`)`,
    [`traefik.http.routers.${router}-${service}.priority`]: '10',
    [`traefik.http.routers.${router}-${service}.service`]: `${router}-${service}`,
    [`traefik.http.services.${router}-${service}.loadbalancer.server.port`]:
      String(port),
    'com.anico.environment': environment,
    'com.anico.managed-by': 'coolify',
    'com.anico.revision': revision,
  });
  const healthy = { condition: 'service_healthy' };
  const compose = {
    services: {
      frontend: {
        ...common,
        ...limits(environment, 'frontend'),
        image: images.frontend,
        networks: ['app'],
        labels: {
          ...labels('frontend', 8080),
          // Statický web nepotřebuje relaci ani hlavičky gateway.
          [`traefik.http.routers.${router}-frontend.middlewares`]: `${middleware}-client-clear@file`,
        },
        // Manifest release je veřejný až ve chvíli, kdy jsou zdravé všechny backendy.
        depends_on: { auth: healthy, animal: healthy, breeder: healthy },
        volumes: [
          {
            type: 'bind',
            source: `./anico-release-${revision}.json`,
            target: `/usr/share/nginx/html/anico-release-${revision}.json`,
            read_only: true,
            content: JSON.stringify({ revision, images }),
          },
        ],
      },
    },
    secrets: {
      // DSN jen pro backendy: Coolify dává proměnné služby všem komponentám včetně frontendu.
      // Prázdný soubor = monitoring vypnutý.
      'sentry-dsn': {
        file: `${target.root}/applications/secrets/sentry-dsn`,
      },
    },
    networks: Object.fromEntries(
      Object.entries(networks).map(([key, name]) => [
        key,
        { external: true, name },
      ]),
    ),
  };
  const root = `${target.root}/auth/secrets/`;
  for (const name of [
    'mongodb-uri',
    'provider.env',
    'signing-key.pem',
    'gateway-key',
    'registration-broker.json',
  ])
    compose.secrets['auth-' + name.replaceAll('.', '-')] = {
      file: root + name,
    };
  compose.services.auth = {
    ...common,
    ...limits(environment, 'auth'),
    image: images['auth-service'],
    // Coolify zahodí síť bez parametrů v mapovém zápisu, proto má alias každá z nich.
    networks: production
      ? {
          app: { aliases: ['auth'] },
          data: { aliases: ['auth'] },
          events: { aliases: ['auth'] },
          gateway: { aliases: [target.gatewayAuthAlias] },
        }
      : ['app', 'data', 'events'],
    environment: {
      NODE_ENV: 'production',
      APP_ENV: environment,
      HOST: '0.0.0.0',
      PORT: '3000',
      AUTH_TRUSTED_PROXY_CIDRS_FILE: '/run/config/trusted-proxy-cidrs',
      LOG_LEVEL: 'info',
      SENTRY_RELEASE: revision,
      MIGRATE_ON_START: 'true',
      MONGODB_URI_FILE: '/run/secrets/auth-mongodb-uri',
      AUTH_PUBLIC_ORIGIN: target.origin,
      AUTH_ISSUER: target.issuer,
      AUTH_AUDIENCE: target.audience,
      AUTH_SIGNING_KEY_FILE: '/run/secrets/auth-signing-key-pem',
      AUTH_GATEWAY_KEY_FILE: '/run/secrets/auth-gateway-key',
      AUTH_PROVIDER_ENV_FILE: '/run/secrets/auth-provider-env',
      ...(production
        ? {}
        : {
            AUTH_DEVELOPMENT_ENABLED: 'true',
            AUTH_TEST_ACCOUNTS_ENABLED: 'true',
          }),
      AUTH_REGISTRATION_PUBLISHER_ENABLED: 'true',
      AUTH_REGISTRATION_BROKER_FILE:
        '/run/secrets/auth-registration-broker-json',
    },
    secrets: [
      ...Object.keys(compose.secrets)
        .filter((name) => name.startsWith('auth-'))
        .map((name) => ({ source: name, target: name })),
      { source: 'sentry-dsn', target: 'sentry-dsn' },
    ],
    volumes: [
      {
        type: 'bind',
        source: `${target.root}/auth/trusted-proxy-cidrs`,
        target: '/run/config/trusted-proxy-cidrs',
        read_only: true,
        bind: { create_host_path: false },
      },
    ],
    command: [
      'sh',
      '-c',
      'export SENTRY_DSN="$$(cat /run/secrets/sentry-dsn)"; exec node apps/auth-service/dist/server.js',
    ],
    labels: {
      ...labels('auth', 3000),
      ...(production ? { 'traefik.docker.network': networks.gateway } : {}),
      [`traefik.http.routers.${router}-auth.rule`]: authRule(target),
      [`traefik.http.routers.${router}-auth.priority`]: '200',
      [`traefik.http.routers.${router}-auth.middlewares`]: `${middleware}-auth-entry@file,${middleware}-auth-prefix`,
      [`traefik.http.middlewares.${middleware}-auth-prefix.stripprefix.prefixes`]:
        '/api/auth',
    },
  };
  addDomainServices(compose, images, common, revision, target);
  return compose;
}

/**
 * animal-service a breeder-service: vlastní DB účet a secret, identita z gateway
 * (`anico-session`), veřejné jen health/ready. Ověření chovatele přenáší broker
 * do lokální projekce animal-service, bez synchronního volání breeder-service.
 */
function addDomainServices(compose, images, common, revision, target) {
  const { environment, production, middleware: gateway } = target;
  if (production)
    // Jen veřejné klíče; backendy tak při ověřování identity nevolají auth-service.
    compose.secrets['identity-jwks'] = {
      file: `${target.root}/applications/identity-jwks.json`,
    };
  const domain = (name, workspace) => {
    const router = `${target.router}-${name}`;
    const prefix = `/api/${name}`;
    const middleware = `${router}-prefix`;
    compose.secrets[`${name}-mongodb-uri`] = {
      file: `${target.root}/applications/secrets/${name}-mongodb-uri`,
    };
    const broker = `${name}-verification-broker-json`;
    compose.secrets[broker] = {
      file: `${target.root}/applications/secrets/${name}-verification-broker.json`,
    };
    return {
      ...common,
      ...limits(environment, name),
      image: images[workspace],
      environment: {
        NODE_ENV: 'production',
        APP_ENV: environment,
        MIGRATE_ON_START: 'true',
        // DB CLI (`status`, `seed --shared`) v kontejneru čte URI ze souboru, server z exportu.
        MONGODB_URI_FILE: `/run/secrets/${name}-mongodb-uri`,
        HOST: '0.0.0.0',
        PORT: '3000',
        LOG_LEVEL: production ? 'info' : '${LOG_LEVEL:-debug}',
        SENTRY_RELEASE: revision,
        ...(production
          ? { AUTH_JWKS_FILE: '/run/secrets/identity-jwks' }
          : { AUTH_JWKS_URL: 'http://auth:3000/.well-known/jwks.json' }),
        AUTH_ISSUER: target.issuer,
        AUTH_AUDIENCE: target.audience,
        [`${name.toUpperCase()}_VERIFICATION_BROKER_FILE`]: `/run/secrets/${broker}`,
      },
      networks: ['app', 'data', 'events'],
      secrets: [
        { source: `${name}-mongodb-uri`, target: `${name}-mongodb-uri` },
        { source: broker, target: broker },
        ...(production
          ? [{ source: 'identity-jwks', target: 'identity-jwks' }]
          : []),
        { source: 'sentry-dsn', target: 'sentry-dsn' },
      ],
      command: [
        'sh',
        '-c',
        `export MONGODB_URI="$$(cat /run/secrets/${name}-mongodb-uri)"; export SENTRY_DSN="$$(cat /run/secrets/sentry-dsn)"; exec node apps/${workspace}/dist/server.js`,
      ],
      depends_on: { auth: { condition: 'service_healthy' } },
      labels: {
        'traefik.enable': 'true',
        'traefik.docker.network': target.networks.app,
        [`traefik.http.routers.${router}.entrypoints`]: 'http',
        [`traefik.http.routers.${router}.rule`]: `Host(\`${target.hostname}\`) && (Path(\`${prefix}\`) || PathPrefix(\`${prefix}/\`))`,
        [`traefik.http.routers.${router}.priority`]: '180',
        [`traefik.http.routers.${router}.service`]: router,
        [`traefik.http.routers.${router}.middlewares`]: `${gateway}-session@file,${middleware}`,
        [`traefik.http.routers.${router}-health.entrypoints`]: 'http',
        [`traefik.http.routers.${router}-health.rule`]: `Host(\`${target.hostname}\`) && (Path(\`${prefix}/health\`) || Path(\`${prefix}/ready\`))`,
        [`traefik.http.routers.${router}-health.priority`]: '190',
        [`traefik.http.routers.${router}-health.service`]: router,
        [`traefik.http.routers.${router}-health.middlewares`]: `${gateway}-public@file,${middleware}`,
        [`traefik.http.middlewares.${middleware}.stripprefix.prefixes`]: prefix,
        [`traefik.http.services.${router}.loadbalancer.server.port`]: '3000',
        'com.anico.environment': environment,
        'com.anico.managed-by': 'coolify',
        'com.anico.revision': revision,
      },
    };
  };
  compose.services.animal = domain('animal', 'animal-service');
  const breeder = domain('breeder', 'breeder-service');
  // Compose starts the new animal consumer before breeder migrations and v2 publishing.
  breeder.depends_on.animal = { condition: 'service_healthy' };
  compose.services.breeder = breeder;
}

/**
 * CI i ruční nasazení vyžadují artifacts všech služeb z RELEASE_SERVICES. Jiná komponenta
 * (např. `breeding-service` ze staršího releasu) znamená release, který tento checkout neumí
 * nasadit; tichým vynecháním by správce nasadil jiný release, než uložil.
 */
export function readReleaseFiles(directory) {
  const unknown = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => !RELEASE_SERVICES.includes(name));
  if (unknown.length)
    throw new Error(
      `Release contains components this checkout cannot deploy: ${unknown.join(', ')}; see docs/DEV-NASAZENI.md`,
    );
  return RELEASE_SERVICES.map((service) =>
    JSON.parse(
      readFileSync(`${directory}/${service}/image-reference.json`, 'utf8'),
    ),
  );
}

export async function deployRelease({
  environment = 'dev',
  references,
  revision,
  serviceId,
  token,
  clientId,
  clientSecret,
  fetchImpl = fetch,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  if (
    !/^[a-zA-Z0-9-]{8,100}$/.test(serviceId ?? '') ||
    !token ||
    !clientId ||
    !clientSecret
  )
    throw new Error('Missing deployment credentials or service identity');
  const target = deploymentFor(environment);
  const compose = composeForRelease(references, revision, environment);
  const headers = {
    Authorization: `Bearer ${token}`,
    'CF-Access-Client-Id': clientId,
    'CF-Access-Client-Secret': clientSecret,
    'Content-Type': 'application/json',
  };
  async function request(method, suffix = '', body) {
    const response = await fetchImpl(
      `https://${target.apiHostname}/api/v1/services/${serviceId}${suffix}`,
      {
        method,
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
    );
    if (!response.ok)
      throw new Error(
        `Coolify ${method} failed (HTTP ${response.status}); response hidden`,
      );
    return response.json();
  }
  // A reviewed runtime config must be present before a new auth release can
  // change running applications. Missing/legacy config leaves the old release up.
  const ready = await fetchImpl(`https://${target.apiHostname}/__auth_ready`, {
    headers: {
      'CF-Access-Client-Id': clientId,
      'CF-Access-Client-Secret': clientSecret,
    },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (ready.headers?.get('X-Anico-Gateway-Version') !== GATEWAY_RUNTIME_VERSION)
    throw new Error(
      'Auth gateway runtime is not ready; apply reviewed deploy:dev-auth before deployment',
    );
  await request('PATCH', '', {
    docker_compose_raw: Buffer.from(JSON.stringify(compose)).toString('base64'),
    instant_deploy: true,
  });
  // The accepted start request is not evidence of a healthy release.
  // Coolify keeps records of services removed from the compose (e.g. the former
  // `backend`) and only marks them `exited` once their container is gone.
  const expected = Object.fromEntries(
    Object.entries(compose.services).map(([name, service]) => [
      name,
      service.image,
    ]),
  );
  for (let attempt = 0; attempt < 48; attempt++) {
    const status = await request('GET');
    const applications = status.applications ?? [];
    let releaseMatches = false;
    try {
      const response = await fetchImpl(
        `https://${target.apiHostname}/__release/${revision}`,
        {
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (response.ok) {
        const release = await response.json();
        releaseMatches =
          release.revision === revision &&
          Object.entries(validateRelease(references, revision)).every(
            ([name, image]) => release.images?.[name] === image,
          );
      }
    } catch {
      /* The new frontend may still be starting. */
    }
    const servicesHealthy = Object.entries(expected).every(([name, image]) => {
      const matches = applications.filter((app) => app.name === name);
      return (
        matches.length === 1 &&
        matches[0].status === 'running:healthy' &&
        matches[0].image === image
      );
    });
    const staleStopped = applications
      .filter((app) => !(app.name in expected))
      .every((app) => String(app.status ?? '').startsWith('exited'));
    if (releaseMatches && servicesHealthy && staleStopped) {
      console.log(`${environment} release ${revision} is healthy.`);
      return;
    }
    await wait(5_000);
  }
  throw new Error(
    'Deployment did not become healthy in time; inspect Coolify logs',
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      options: { environment: { type: 'string', default: 'dev' } },
    });
    const { environment } = deploymentFor(values.environment);
    const name = environment.toUpperCase();
    await deployRelease({
      environment,
      references: readReleaseFiles(positionals[0]),
      revision: process.env.GITHUB_SHA,
      serviceId: process.env[`COOLIFY_${name}_SERVICE_UUID`],
      token: process.env[`COOLIFY_${name}_TOKEN`],
      clientId: process.env[`CF_${name}_DEPLOY_CLIENT_ID`],
      clientSecret: process.env[`CF_${name}_DEPLOY_CLIENT_SECRET`],
    });
  } catch {
    console.error(
      'Deployment failed. Inspect Coolify status; credentials and API responses suppressed.',
    );
    process.exitCode = 1;
  }
}
