import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const deployment = {
  hostname: 'dev.anico.online',
  apiHostname: 'deploy-dev.anico.online',
  serviceName: 'anico-dev-applications',
  description: 'Managed by AniCo IaC: development applications',
};

/** Dev release = vždy všechny čtyři images ze stejné revize. */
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

export function composeForRelease(references, revision) {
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
    'traefik.docker.network': 'anico-dev-app',
    [`traefik.http.routers.anico-dev-${service}.entrypoints`]: 'http',
    [`traefik.http.routers.anico-dev-${service}.rule`]: `Host(\`${deployment.hostname}\`)`,
    [`traefik.http.routers.anico-dev-${service}.priority`]: '10',
    [`traefik.http.routers.anico-dev-${service}.service`]: `anico-dev-${service}`,
    [`traefik.http.services.anico-dev-${service}.loadbalancer.server.port`]:
      String(port),
    'com.anico.environment': 'dev',
    'com.anico.managed-by': 'coolify',
    'com.anico.revision': revision,
  });
  const healthy = { condition: 'service_healthy' };
  const compose = {
    services: {
      frontend: {
        ...common,
        image: images.frontend,
        networks: ['app'],
        labels: labels('frontend', 8080),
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
        file: '/srv/anico/dev/applications/secrets/sentry-dsn',
      },
    },
    networks: {
      app: { external: true, name: 'anico-dev-app' },
      data: { external: true, name: 'anico-dev-data' },
      events: { external: true, name: 'anico-dev-events' },
    },
  };
  const root = '/srv/anico/dev/auth/secrets/';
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
    image: images['auth-service'],
    networks: ['app', 'data', 'events'],
    environment: {
      NODE_ENV: 'production',
      APP_ENV: 'dev',
      HOST: '0.0.0.0',
      PORT: '3000',
      AUTH_TRUSTED_PROXY_CIDRS_FILE: '/run/config/trusted-proxy-cidrs',
      LOG_LEVEL: 'info',
      SENTRY_RELEASE: revision,
      MIGRATE_ON_START: 'true',
      MONGODB_URI_FILE: '/run/secrets/auth-mongodb-uri',
      AUTH_PUBLIC_ORIGIN: 'https://dev.anico.online',
      AUTH_ISSUER: 'https://dev.anico.online/api/auth',
      AUTH_AUDIENCE: 'anico-api-dev',
      AUTH_SIGNING_KEY_FILE: '/run/secrets/auth-signing-key-pem',
      AUTH_GATEWAY_KEY_FILE: '/run/secrets/auth-gateway-key',
      AUTH_PROVIDER_ENV_FILE: '/run/secrets/auth-provider-env',
      AUTH_DEVELOPMENT_ENABLED: 'true',
      AUTH_TEST_ACCOUNTS_ENABLED: 'true',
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
        source: '/srv/anico/dev/auth/trusted-proxy-cidrs',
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
      'traefik.http.routers.anico-dev-auth.rule':
        'Host(`dev.anico.online`) && (Path(`/api/auth/docs`) || Path(`/api/auth/docs/`) || Path(`/api/auth/openapi.json`) || PathRegexp(`^/api/auth/docs/(initializer[.]js|swagger-ui[.]css|swagger-ui-bundle[.]js|favicon-(16x16|32x32)[.]png)$`) || Path(`/api/auth/providers`) || Path(`/api/auth/session`) || Path(`/api/auth/logout`) || Path(`/api/auth/.well-known/jwks.json`) || PathRegexp(`^/api/auth/login/(google|microsoft|apple)(/callback)?$`) || PathRegexp(`^/api/auth/development/(authorize|consent|approve|token|identity|logout)$`) || PathRegexp(`^/api/auth/connections/(google|microsoft)$`) || PathRegexp(`^/api/auth/users/[a-f0-9-]{36}/admin$`) || PathRegexp(`^/api/auth/test-accounts(/return|/[a-f0-9-]{36}/session)?$`))',
      'traefik.http.routers.anico-dev-auth.priority': '200',
      'traefik.http.routers.anico-dev-auth.middlewares': 'anico-auth-prefix',
      'traefik.http.middlewares.anico-auth-prefix.stripprefix.prefixes':
        '/api/auth',
    },
  };
  addDomainServices(compose, images, common, revision);
  return compose;
}

/**
 * animal-service a breeder-service: vlastní DB účet a secret, identita z gateway
 * (`anico-session`), veřejné jen health/ready. Ověření chovatele přenáší broker
 * do lokální projekce animal-service, bez synchronního volání breeder-service.
 */
function addDomainServices(compose, images, common, revision) {
  const domain = (name, workspace) => {
    const router = `anico-dev-${name}`;
    const prefix = `/api/${name}`;
    const middleware = `anico-dev-${name}-prefix`;
    compose.secrets[`${name}-mongodb-uri`] = {
      file: `/srv/anico/dev/applications/secrets/${name}-mongodb-uri`,
    };
    const broker = `${name}-verification-broker-json`;
    compose.secrets[broker] = {
      file: `/srv/anico/dev/applications/secrets/${name}-verification-broker.json`,
    };
    return {
      ...common,
      image: images[workspace],
      environment: {
        NODE_ENV: 'production',
        APP_ENV: 'dev',
        MIGRATE_ON_START: 'true',
        // DB CLI (`status`, `seed --shared`) v kontejneru čte URI ze souboru, server z exportu.
        MONGODB_URI_FILE: `/run/secrets/${name}-mongodb-uri`,
        HOST: '0.0.0.0',
        PORT: '3000',
        LOG_LEVEL: '${LOG_LEVEL:-debug}',
        SENTRY_RELEASE: revision,
        AUTH_JWKS_URL: 'http://auth:3000/.well-known/jwks.json',
        AUTH_ISSUER: 'https://dev.anico.online/api/auth',
        AUTH_AUDIENCE: 'anico-api-dev',
        [`${name.toUpperCase()}_VERIFICATION_BROKER_FILE`]: `/run/secrets/${broker}`,
      },
      networks: ['app', 'data', 'events'],
      secrets: [
        { source: `${name}-mongodb-uri`, target: `${name}-mongodb-uri` },
        { source: broker, target: broker },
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
        'traefik.docker.network': 'anico-dev-app',
        [`traefik.http.routers.${router}.entrypoints`]: 'http',
        [`traefik.http.routers.${router}.rule`]: `Host(\`${deployment.hostname}\`) && (Path(\`${prefix}\`) || PathPrefix(\`${prefix}/\`))`,
        [`traefik.http.routers.${router}.priority`]: '180',
        [`traefik.http.routers.${router}.service`]: router,
        [`traefik.http.routers.${router}.middlewares`]: `anico-session@file,${middleware}`,
        [`traefik.http.routers.${router}-health.entrypoints`]: 'http',
        [`traefik.http.routers.${router}-health.rule`]: `Host(\`${deployment.hostname}\`) && (Path(\`${prefix}/health\`) || Path(\`${prefix}/ready\`))`,
        [`traefik.http.routers.${router}-health.priority`]: '190',
        [`traefik.http.routers.${router}-health.service`]: router,
        [`traefik.http.routers.${router}-health.middlewares`]: middleware,
        [`traefik.http.middlewares.${middleware}.stripprefix.prefixes`]: prefix,
        [`traefik.http.services.${router}.loadbalancer.server.port`]: '3000',
        'com.anico.environment': 'dev',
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
  const compose = composeForRelease(references, revision);
  const headers = {
    Authorization: `Bearer ${token}`,
    'CF-Access-Client-Id': clientId,
    'CF-Access-Client-Secret': clientSecret,
    'Content-Type': 'application/json',
  };
  async function request(method, suffix = '', body) {
    const response = await fetchImpl(
      `https://${deployment.apiHostname}/api/v1/services/${serviceId}${suffix}`,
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
  const ready = await fetchImpl(
    `https://${deployment.apiHostname}/__auth_ready`,
    {
      headers: {
        'CF-Access-Client-Id': clientId,
        'CF-Access-Client-Secret': clientSecret,
      },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    },
  );
  if (ready.headers?.get('X-Anico-Gateway-Version') !== '4')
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
        `https://${deployment.apiHostname}/__release/${revision}`,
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
      console.log(`Development release ${revision} is healthy.`);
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
    const revision = process.env.GITHUB_SHA;
    await deployRelease({
      references: readReleaseFiles(process.argv[2]),
      revision,
      serviceId: process.env.COOLIFY_DEV_SERVICE_UUID,
      token: process.env.COOLIFY_DEV_TOKEN,
      clientId: process.env.CF_DEV_DEPLOY_CLIENT_ID,
      clientSecret: process.env.CF_DEV_DEPLOY_CLIENT_SECRET,
    });
  } catch {
    console.error(
      'Development deployment failed. Inspect Coolify status; credentials and API responses suppressed.',
    );
    process.exitCode = 1;
  }
}
