import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gatewayConfiguration } from '../src/gateway.js';

const configuration = (environment: 'dev' | 'prod') => {
  const { http } = gatewayConfiguration({
    environment,
    gatewayKey: 'secret-gateway-value',
    authHost: `auth-${environment}`,
    deployHostname: `deploy-${environment}.anico.online`,
    runtimeVersion: '5',
  });
  return http as {
    routers: Record<string, { middlewares: string[] }>;
    middlewares: Record<string, any>;
  };
};

test('session chain limits the client before auth-service is asked', () => {
  for (const [environment, prefix] of [
    ['dev', 'anico'],
    ['prod', 'anico-prod'],
  ] as const) {
    const { middlewares } = configuration(environment);
    const steps: string[] = middlewares[`${prefix}-session`].chain.middlewares;
    const check = steps.findIndex((name) => middlewares[name].forwardAuth);
    for (const limiter of ['rateLimit', 'inFlightReq']) {
      const index = steps.findIndex((name) => middlewares[name][limiter]);
      assert.ok(index >= 0 && index < check, limiter);
      assert.deepEqual(middlewares[steps[index]!][limiter].sourceCriterion, {
        requestHeaderName: 'Cf-Connecting-Ip',
      });
    }
    assert.ok(
      middlewares[`${prefix}-auth-entry`].chain.middlewares.some(
        (name: string) => middlewares[name].rateLimit,
      ),
    );
  }
});

test('all chains refer to defined middlewares and environments share no name', () => {
  const dev = configuration('dev');
  const prod = configuration('prod');
  for (const { routers, middlewares } of [dev, prod])
    for (const names of [
      ...Object.values(routers).map((router) => router.middlewares),
      ...Object.values(middlewares).flatMap((item) =>
        item.chain ? [item.chain.middlewares] : [],
      ),
    ])
      for (const name of names) assert.ok(middlewares[name], name);
  const names = ({ routers, middlewares }: typeof dev) => [
    ...Object.keys(routers),
    ...Object.keys(middlewares),
  ];
  assert.deepEqual(
    names(dev).filter((name) => names(prod).includes(name)),
    [],
  );
});

test('cookie and gateway headers are removed outside auth-service', () => {
  const { middlewares } = configuration('prod');
  const removed = (name: string) =>
    Object.entries(
      middlewares[`anico-prod-${name}`].headers.customRequestHeaders,
    )
      .filter(([, value]) => value === '')
      .map(([key]) => key);
  assert.deepEqual(removed('client-clear').sort(), [
    'Cookie',
    'X-Anico-Development-Token',
    'X-Anico-Gateway-Key',
    'X-Anico-Identity',
  ]);
  assert.ok(!removed('identity-clear').includes('Cookie'));
  assert.ok(removed('gateway-clear').includes('Cookie'));
  // Vývojový token produkce ani nepředává k ověření.
  assert.ok(
    !middlewares[
      'anico-prod-session-check'
    ].forwardAuth.authRequestHeaders.includes('X-Anico-Development-Token'),
  );
});
