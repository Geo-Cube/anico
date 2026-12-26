import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as pulumi from '@pulumi/pulumi';
import { unwrapMockSecrets } from './mock-secrets.js';

test('CI Access token of each environment is accepted only on its own deployment hostname', async () => {
  const resources: pulumi.runtime.MockResourceArgs[] = [];
  await pulumi.runtime.setMocks(
    {
      newResource(args) {
        resources.push({ ...args, inputs: unwrapMockSecrets(args.inputs) });
        return {
          id: args.name + '-id',
          state: {
            ...args.inputs,
            aud: args.name + '-aud',
            clientId: 'mock-id',
            clientSecret: 'mock-secret',
          },
        };
      },
      call() {
        throw new Error('Unexpected lookup');
      },
    },
    'anico-foundation',
    'test',
    true,
  );
  const { configureDevDeploymentAccess } =
    await import('../src/dev-deployment-access.js');
  const cloud = {
    enabled: true,
    accountId: 'a'.repeat(32),
    zoneId: 'b'.repeat(32),
    teamName: 'anico-test',
  };
  const plans = [
    configureDevDeploymentAccess(cloud, 'test-tunnel'),
    configureDevDeploymentAccess(cloud, 'test-tunnel', 'prod'),
  ];
  await new Promise<void>((resolve) =>
    pulumi
      .all(plans.flatMap((plan) => [plan.application.id, plan.dns.id]))
      .apply(() => resolve()),
  );
  const production = resources.find(
    (x) => x.name === 'anico-prod-deploy-access',
  )!;
  assert.equal(production.inputs.domain, 'deploy-prod.anico.online');
  assert.deepEqual(production.inputs.policies[0].includes, [
    { serviceToken: { tokenId: 'anico-prod-deploy-token-id' } },
  ]);
  const app = resources.find((x) => x.name === 'anico-dev-deploy-access')!;
  assert.equal(app.inputs.domain, 'deploy-dev.anico.online');
  assert.equal(app.inputs.policies[0].decision, 'non_identity');
  assert.deepEqual(app.inputs.policies[0].includes, [
    { serviceToken: { tokenId: 'anico-dev-deploy-token-id' } },
  ]);
  assert.equal(
    resources.filter((x) => x.type.endsWith(':ZeroTrustAccessApplication'))
      .length,
    2,
  );
  const dns = resources.find((x) => x.name === 'anico-dns-dev-deploy')!;
  assert.equal(dns.inputs.proxied, true);
  assert.equal(dns.inputs.content, 'test-tunnel.cfargotunnel.com');
});
