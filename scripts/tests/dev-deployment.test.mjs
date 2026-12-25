import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { identitySigner } from '../../apps/auth-service/src/modules/auth/infrastructure/signer.ts';
import { identityKeySet } from '../../infrastructure/src/dev-auth.ts';
import {
  composeForRelease,
  deploymentFor,
  deployRelease,
  GATEWAY_RUNTIME_VERSION,
  readReleaseFiles,
  validateRelease,
} from '../dev-deployment.mjs';

const revision = 'a'.repeat(40);
const references = [
  'frontend',
  'auth-service',
  'animal-service',
  'breeder-service',
].map((service, i) => ({
  service,
  image: `ghcr.io/geo-cube/anico-${service}`,
  digest: `sha256:${String(i).repeat(64)}`,
  revision,
}));

/** Záznamy služeb, jak je vrací Coolify `GET /services/{uuid}` pro zdravý release. */
function healthyApplications() {
  const compose = composeForRelease(references, revision);
  return Object.entries(compose.services).map(([name, service]) => ({
    name,
    image: service.image,
    status: 'running:healthy',
  }));
}

function coolifyStub(applicationsPerPoll, requests = []) {
  const images = validateRelease(references, revision);
  let polls = 0;
  return async (url, options) => {
    requests.push({ url, ...options });
    if (url.endsWith('/__auth_ready'))
      return {
        headers: new Headers({
          'X-Anico-Gateway-Version': GATEWAY_RUNTIME_VERSION,
        }),
      };
    if (url.includes('/__release/'))
      return { ok: true, json: async () => ({ revision, images }) };
    if (options.method !== 'GET') return { ok: true, json: async () => ({}) };
    const applications =
      applicationsPerPoll[Math.min(polls++, applicationsPerPoll.length - 1)];
    return { ok: true, json: async () => ({ applications }) };
  };
}

const credentials = {
  serviceId: 'example-service-id',
  token: 'private-token',
  clientId: 'private-client-id',
  clientSecret: 'private-client-secret',
};

test('release requires all approved repositories, matching revision and digests', () => {
  assert.equal(Object.keys(validateRelease(references, revision)).length, 4);
  for (const invalid of [
    references.slice(0, 3),
    references.filter((item) => item.service !== 'auth-service'),
    [...references.slice(0, 3), references[0]],
    [...references, { ...references[0], service: 'unknown-service' }],
    [references[0], references[0]],
    references.map((x) => ({ ...x, revision: 'b'.repeat(40) })),
    references.map((x) => ({ ...x, image: 'ghcr.io/attacker/image' })),
    references.map((x) => ({ ...x, digest: 'latest' })),
  ])
    assert.throws(() => validateRelease(invalid, revision));
});

test('dev compose keeps secrets out of images/frontend and publishes no ports or prod networks', () => {
  const compose = composeForRelease(references, revision);
  assert.deepEqual(compose.services.frontend.networks, ['app']);
  assert.deepEqual(Object.keys(compose.services).sort(), [
    'animal',
    'auth',
    'breeder',
    'frontend',
  ]);
  assert.deepEqual(compose.services.frontend.depends_on, {
    auth: { condition: 'service_healthy' },
    animal: { condition: 'service_healthy' },
    breeder: { condition: 'service_healthy' },
  });
  assert.deepEqual(compose.services.auth.networks, ['app', 'data', 'events']);
  assert.equal(compose.networks.events.name, 'anico-dev-events');
  assert.equal(
    compose.services.auth.environment.AUTH_REGISTRATION_PUBLISHER_ENABLED,
    'true',
  );
  assert.equal(
    compose.services.auth.environment.AUTH_REGISTRATION_BROKER_FILE,
    '/run/secrets/auth-registration-broker-json',
  );
  assert.equal(compose.services.auth.environment.NATS_PASSWORD, undefined);
  assert.equal(compose.services.frontend.environment, undefined);
  for (const service of Object.values(compose.services)) {
    assert.equal(service.ports, undefined);
    assert.equal(service.build, undefined);
    assert.equal(service.read_only, true);
    assert.deepEqual(service.cap_drop, ['ALL']);
    assert.match(service.image, /@sha256:[a-f0-9]{64}$/);
  }
  assert.doesNotMatch(
    JSON.stringify(compose),
    /anico-prod|admin\.anico|mongodb:\/\//,
  );
  assert.equal(compose.services.frontend.secrets, undefined);
  assert.equal(compose.secrets['mongodb-uri'], undefined);
  // DSN jen jako soubor pro backendy; frontend ho nesmí dostat ani přes env.
  assert.equal(
    compose.secrets['sentry-dsn'].file,
    '/srv/anico/dev/applications/secrets/sentry-dsn',
  );
  assert.equal(compose.services.frontend.environment?.SENTRY_DSN, undefined);
  for (const name of ['auth', 'animal', 'breeder']) {
    const service = compose.services[name];
    assert.equal(service.environment.SENTRY_DSN, undefined);
    assert.equal(service.environment.SENTRY_RELEASE, revision);
    assert.ok(
      service.secrets.some(
        (item) => item.source === 'sentry-dsn' && item.target === 'sentry-dsn',
      ),
    );
    assert.match(
      service.command[2],
      /^export .*SENTRY_DSN="\$\$\(cat \/run\/secrets\/sentry-dsn\)"; exec node apps\/[a-z-]+\/dist\/server\.js$/,
    );
  }
  assert.match(
    compose.services.auth.command[2],
    /exec node apps\/auth-service\/dist\/server\.js$/,
  );
});

test('deployment updates only the designated service and verifies healthy matching images', async () => {
  const requests = [];
  const images = validateRelease(references, revision);
  await deployRelease({
    references,
    revision,
    ...credentials,
    fetchImpl: coolifyStub([healthyApplications()], requests),
  });
  assert.deepEqual(
    requests.map((x) => x.method),
    [undefined, 'PATCH', 'GET', undefined],
  );
  assert.ok(
    requests.every(
      (x) =>
        x.url.includes('/__release/') ||
        x.url.endsWith('/__auth_ready') ||
        x.url.startsWith(
          'https://deploy-dev.anico.online/api/v1/services/example-service-id',
        ),
    ),
  );
  assert.ok(requests.every((x) => x.redirect === 'error'));
  const body = JSON.parse(requests[1].body);
  assert.equal(body.instant_deploy, true);
  const compose = JSON.parse(Buffer.from(body.docker_compose_raw, 'base64'));
  assert.equal(compose.services.frontend.image, images.frontend);
  assert.doesNotMatch(requests[1].body, /private-token|private-client-secret/);
});

test('transition from the five-service release tolerates the removed backend record once it has exited', async () => {
  const requests = [];
  const waits = [];
  const stale = (status) => ({
    name: 'backend',
    image: `ghcr.io/geo-cube/anico-breeding-service@sha256:${'9'.repeat(64)}`,
    status,
  });
  await deployRelease({
    references,
    revision,
    ...credentials,
    // Coolify ponechá záznam odebrané služby a na `exited` ho přepne až kontrola kontejnerů.
    fetchImpl: coolifyStub(
      [
        [...healthyApplications(), stale('running:healthy')],
        [...healthyApplications(), stale('exited')],
      ],
      requests,
    ),
    wait: async (ms) => waits.push(ms),
  });
  assert.equal(requests.filter((x) => x.method === 'GET').length, 2);
  assert.deepEqual(waits, [5_000]);
});

test('deployment fails while a service outside the release keeps running', async () => {
  let waits = 0;
  await assert.rejects(
    deployRelease({
      references,
      revision,
      ...credentials,
      fetchImpl: coolifyStub([
        [
          ...healthyApplications(),
          { name: 'backend', image: 'x', status: 'running:healthy' },
        ],
      ]),
      wait: async () => waits++,
    }),
    /did not become healthy/,
  );
  assert.equal(waits, 48);
});

test('deployment requires each release service by name with its own image', async () => {
  const swapped = healthyApplications();
  [swapped[0].image, swapped[1].image] = [swapped[1].image, swapped[0].image];
  await assert.rejects(
    deployRelease({
      references,
      revision,
      ...credentials,
      fetchImpl: coolifyStub([swapped]),
      wait: async () => {},
    }),
    /did not become healthy/,
  );
});

test('release directory with a component unknown to this checkout is refused, not silently skipped', () => {
  const directory = mkdtempSync(join(tmpdir(), 'anico-release-'));
  try {
    for (const reference of references) {
      mkdirSync(join(directory, reference.service));
      writeFileSync(
        join(directory, reference.service, 'image-reference.json'),
        JSON.stringify(reference),
      );
    }
    assert.deepEqual(readReleaseFiles(directory), references);
    mkdirSync(join(directory, 'breeding-service'));
    assert.throws(() => readReleaseFiles(directory), /breeding-service/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('failed API responses do not expose response bodies or credentials', async () => {
  await assert.rejects(
    deployRelease({
      references,
      revision,
      serviceId: 'example-service-id',
      token: 'private-token',
      clientId: 'private-id',
      clientSecret: 'private-secret',
      fetchImpl: async (url) =>
        url.endsWith('/__auth_ready')
          ? {
              headers: new Headers({
                'X-Anico-Gateway-Version': GATEWAY_RUNTIME_VERSION,
              }),
            }
          : {
              ok: false,
              status: 403,
              json: async () => ({ secret: 'sensitive-response-value' }),
            },
    }),
    (error) =>
      /HTTP 403/.test(error.message) &&
      !/private-token|sensitive-response-value/.test(error.message),
  );
});

test('auth release guards API access and mounts provider secrets only into auth', () => {
  const compose = composeForRelease(references, revision);
  assert.match(
    compose.services.auth.labels['traefik.http.routers.anico-dev-auth.rule'],
    /connections/,
  );
  assert.doesNotMatch(
    compose.services.auth.labels['traefik.http.routers.anico-dev-auth.rule'],
    /internal\/verify/,
  );
  assert.equal(
    compose.services.auth.environment.AUTH_PUBLIC_ORIGIN,
    'https://dev.anico.online',
  );
  assert.equal(
    compose.services.auth.environment.AUTH_AUDIENCE,
    'anico-api-dev',
  );
  assert.equal(
    compose.services.auth.environment.GOOGLE_CLIENT_SECRET,
    undefined,
  );
  // Žádný catch-all `/api` router ani kořenové `/api/health|ready`.
  const routers = Object.values(compose.services).flatMap((service) =>
    Object.entries(service.labels).filter(([key]) => key.endsWith('.rule')),
  );
  for (const [key, rule] of routers)
    if (!key.includes('anico-dev-frontend'))
      assert.match(rule, /\/api\/(auth|animal|breeder)/);
  assert.doesNotMatch(
    JSON.stringify(compose),
    /anico-dev-api-|Path\(`\/api`\)/,
  );
  const authRule =
    compose.services.auth.labels['traefik.http.routers.anico-dev-auth.rule'];
  assert.doesNotMatch(authRule, /PathPrefix|internal/);
  assert.ok(
    compose.services.auth.secrets.every(
      (secret) =>
        secret.source.startsWith('auth-') || secret.source === 'sentry-dsn',
    ),
  );
  for (const name of ['frontend', 'animal', 'breeder'])
    assert.ok(
      (compose.services[name].secrets ?? []).every(
        (secret) => !secret.source.startsWith('auth-'),
      ),
    );
});

test('domain release routes animal and breeder behind the session gateway with own DB secrets', () => {
  const compose = composeForRelease(references, revision);
  for (const name of ['animal', 'breeder']) {
    const service = compose.services[name];
    const router = `traefik.http.routers.anico-dev-${name}`;
    assert.equal(
      service.image,
      references.find((item) => item.service === `${name}-service`).image +
        '@' +
        references.find((item) => item.service === `${name}-service`).digest,
    );
    assert.deepEqual(service.networks, ['app', 'data', 'events']);
    assert.deepEqual(service.secrets, [
      { source: `${name}-mongodb-uri`, target: `${name}-mongodb-uri` },
      {
        source: `${name}-verification-broker-json`,
        target: `${name}-verification-broker-json`,
      },
      { source: 'sentry-dsn', target: 'sentry-dsn' },
    ]);
    assert.equal(
      compose.secrets[`${name}-mongodb-uri`].file,
      `/srv/anico/dev/applications/secrets/${name}-mongodb-uri`,
    );
    assert.equal(service.environment.MONGODB_URI, undefined);
    assert.equal(service.environment.AUTH_AUDIENCE, 'anico-api-dev');
    assert.equal(service.environment.APP_ENV, 'dev');
    assert.equal(service.environment.SENTRY_DSN, undefined);
    assert.match(
      service.command[2],
      /export SENTRY_DSN="\$\$\(cat \/run\/secrets\/sentry-dsn\)"; exec node/,
    );
    assert.equal(service.environment.SENTRY_RELEASE, revision);
    assert.equal(service.environment.MIGRATE_ON_START, 'true');
    assert.equal(
      service.environment.MONGODB_URI_FILE,
      `/run/secrets/${name}-mongodb-uri`,
    );
    assert.equal(
      service.environment[`${name.toUpperCase()}_VERIFICATION_BROKER_FILE`],
      `/run/secrets/${name}-verification-broker-json`,
    );
    assert.equal(
      compose.secrets[`${name}-verification-broker-json`].file,
      `/srv/anico/dev/applications/secrets/${name}-verification-broker.json`,
    );
    assert.equal(service.environment.NATS_PASSWORD, undefined);
    assert.deepEqual(service.depends_on, {
      auth: { condition: 'service_healthy' },
      ...(name === 'breeder' && { animal: { condition: 'service_healthy' } }),
    });
    // Chráněné API jen přes ověřenou relaci; health/ready bez ní, ale nad přísnějším prefixem.
    assert.equal(
      service.labels[`${router}.middlewares`],
      `anico-session@file,anico-dev-${name}-prefix`,
    );
    assert.match(service.labels[`${router}.rule`], new RegExp(`/api/${name}/`));
    assert.equal(
      service.labels[`${router}-health.middlewares`],
      `anico-public@file,anico-dev-${name}-prefix`,
    );
    assert.doesNotMatch(service.labels[`${router}-health.rule`], /PathPrefix/);
    assert.ok(
      Number(service.labels[`${router}.priority`]) >
        Number(
          compose.services.frontend.labels[
            'traefik.http.routers.anico-dev-frontend.priority'
          ],
        ),
    );
    assert.equal(
      service.labels['com.anico.revision'],
      compose.services.frontend.labels['com.anico.revision'],
    );
  }
  assert.match(
    compose.services.frontend.volumes[0].content,
    /anico-animal-service@sha256/,
  );
});

test('deployment refuses legacy gateway runtime before any API mutation', async () => {
  const requests = [];
  await assert.rejects(
    deployRelease({
      references,
      revision,
      serviceId: 'example-service-id',
      token: 'private-token',
      clientId: 'private-id',
      clientSecret: 'private-secret',
      fetchImpl: async (url, options) => {
        requests.push({ url, ...options });
        return { headers: new Headers() };
      },
    }),
    /gateway runtime is not ready/,
  );
  assert.equal(requests.length, 1);
  assert.ok(requests[0].url.endsWith('/__auth_ready'));
  assert.equal(requests[0].headers.Authorization, undefined);
});

/** Názvy routerů, služeb a middleware, které compose zakládá v Traefiku. */
const traefikNames = (compose) =>
  new Set(
    Object.values(compose.services).flatMap((service) =>
      Object.keys(service.labels)
        .map((key) => /^traefik\.http\.(\w+\.[^.]+)\./.exec(key)?.[1])
        .filter(Boolean),
    ),
  );

test('prod compose has no dev or test features, networks, secrets or routes', () => {
  const compose = composeForRelease(references, revision, 'prod');
  const serialized = JSON.stringify(compose);
  assert.doesNotMatch(
    serialized,
    /anico-dev|\/srv\/anico\/dev|dev\.anico|anico-api-dev|_DEVELOPMENT_|TEST_ACCOUNTS|JWKS_URL|apple/,
  );
  assert.doesNotMatch(
    serialized,
    /docs|openapi|development|test-accounts|jwks\.json\`|internal\/verify/,
  );
  assert.deepEqual(
    Object.values(compose.networks).map(({ name }) => name),
    [
      'anico-prod-app',
      'anico-prod-data',
      'anico-prod-events',
      'anico-prod-gateway',
    ],
  );
  for (const { file } of Object.values(compose.secrets))
    assert.match(file, /^\/srv\/anico\/prod\//);
  for (const [name, service] of Object.entries(compose.services)) {
    assert.equal(service.ports, undefined);
    assert.equal(service.labels['com.anico.environment'], 'prod');
    if (name === 'frontend') continue;
    assert.equal(service.environment.APP_ENV, 'prod');
    assert.equal(service.environment.LOG_LEVEL, 'info');
    assert.equal(
      service.environment.AUTH_ISSUER,
      'https://anico.online/api/auth',
    );
    assert.equal(service.environment.AUTH_AUDIENCE, 'anico-api-prod');
  }
  assert.throws(() => composeForRelease(references, revision, 'staging'));
});

test('prod gateway reaches auth in a dedicated network and backends use pinned public keys', () => {
  const { services, secrets } = composeForRelease(references, revision, 'prod');
  assert.deepEqual(services.auth.networks.gateway, {
    aliases: [deploymentFor('prod').gatewayAuthAlias],
  });
  // Coolify sítě s hodnotou null z mapového zápisu tiše zahodí.
  for (const network of Object.values(services.auth.networks))
    assert.ok(network.aliases.length);
  assert.equal(
    services.auth.labels['traefik.docker.network'],
    'anico-prod-gateway',
  );
  for (const name of ['frontend', 'animal', 'breeder'])
    assert.ok(!services[name].networks.includes('gateway'));
  assert.equal(
    secrets['identity-jwks'].file,
    '/srv/anico/prod/applications/identity-jwks.json',
  );
  for (const name of ['animal', 'breeder']) {
    assert.equal(
      services[name].environment.AUTH_JWKS_FILE,
      '/run/secrets/identity-jwks',
    );
    assert.ok(
      services[name].secrets.some(({ target }) => target === 'identity-jwks'),
    );
    assert.equal(
      services[name].labels[
        `traefik.http.routers.anico-prod-${name}.middlewares`
      ],
      `anico-prod-session@file,anico-prod-${name}-prefix`,
    );
  }
});

test('dev and prod never share a Traefik router, service or middleware name', () => {
  const dev = traefikNames(composeForRelease(references, revision));
  const prod = traefikNames(composeForRelease(references, revision, 'prod'));
  assert.equal(dev.size, prod.size);
  assert.deepEqual(
    [...dev].filter((name) => prod.has(name)),
    [],
  );
});

test('every public router drops client gateway headers; only auth keeps the session cookie', () => {
  for (const [environment, prefix] of [
    ['dev', 'anico'],
    ['prod', 'anico-prod'],
  ]) {
    const { services } = composeForRelease(references, revision, environment);
    const chain = (service, router) =>
      services[service].labels[
        `traefik.http.routers.anico-${environment}-${router}.middlewares`
      ].split(',')[0];
    assert.equal(chain('frontend', 'frontend'), `${prefix}-client-clear@file`);
    assert.equal(chain('auth', 'auth'), `${prefix}-auth-entry@file`);
    for (const name of ['animal', 'breeder']) {
      assert.equal(chain(name, name), `${prefix}-session@file`);
      assert.equal(chain(name, `${name}-health`), `${prefix}-public@file`);
    }
  }
});

test('prod release targets only its own API and refuses a mixed revision before any request', async () => {
  const requests = [];
  const images = validateRelease(references, revision);
  const run = (items) =>
    deployRelease({
      environment: 'prod',
      references: items,
      revision,
      ...credentials,
      fetchImpl: coolifyStub([healthyApplications()], requests),
      wait: async () => {},
    });
  const mixed = structuredClone(references);
  mixed[2].revision = 'b'.repeat(40);
  await assert.rejects(run(mixed), /mixed release/);
  assert.equal(requests.length, 0);
  await run(references);
  assert.ok(
    requests.every((x) =>
      x.url.startsWith('https://deploy-prod.anico.online/'),
    ),
  );
  const { docker_compose_raw: raw } = JSON.parse(
    requests.find((x) => x.method === 'PATCH').body,
  );
  const compose = JSON.parse(Buffer.from(raw, 'base64'));
  assert.equal(compose.services.auth.image, images['auth-service']);
  assert.equal(compose.services.auth.environment.APP_ENV, 'prod');
});

test('published key set matches the keys auth-service signs with', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'anico-jwks-'));
  try {
    const signingKey = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
    }).privateKey.export({ type: 'pkcs8', format: 'pem' });
    const file = join(directory, 'signing-key.pem');
    writeFileSync(file, signingKey, { mode: 0o600 });
    const signer = await identitySigner(file, 'https://issuer', 'audience');
    assert.deepEqual(identityKeySet({ signingKey }), signer.jwks);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
