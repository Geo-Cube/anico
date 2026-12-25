import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { environmentArgument, pulumi, secret } from './private-config.mjs';

function gh(args, input) {
  const result = spawnSync('gh', args, {
    input,
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.error || result.status !== 0)
    throw new Error('GitHub configuration failed; response suppressed');
  return result.stdout;
}
try {
  const repository = 'Geo-Cube/anico';
  const { environment, args } = environmentArgument();
  if (args.length) throw new Error('Unexpected arguments');
  const production = environment === 'prod';
  const branch = production ? 'main' : 'dev';
  const prefix = `repos/${repository}/environments/${environment}`;
  if (production) {
    // Schvalovatele nastavuje člověk. PUT by ochranu přepsal, proto se jen kontroluje.
    const current = JSON.parse(gh(['api', prefix]));
    if (
      !current.protection_rules?.some(
        (rule) => rule.type === 'required_reviewers' && rule.reviewers?.length,
      ) ||
      !current.deployment_branch_policy?.custom_branch_policies
    )
      throw new Error('Production environment needs reviewers and main only');
  } else
    gh(
      ['api', prefix, '--method', 'PUT', '--input', '-'],
      JSON.stringify({
        deployment_branch_policy: {
          protected_branches: false,
          custom_branch_policies: true,
        },
      }),
    );
  const policies = JSON.parse(
    gh(['api', `${prefix}/deployment-branch-policies`]),
  );
  if (
    policies.branch_policies.some(
      (x) => x.name !== branch || x.type !== 'branch',
    )
  )
    throw new Error('Unexpected GitHub deployment branch policy');
  if (!policies.branch_policies.length)
    gh(
      [
        'api',
        `${prefix}/deployment-branch-policies`,
        '--method',
        'POST',
        '--input',
        '-',
      ],
      JSON.stringify({ name: branch, type: 'branch' }),
    );
  const outputs = JSON.parse(
    pulumi([
      'stack',
      'output',
      '--stack',
      'shared',
      '--json',
      '--show-secrets',
    ]),
  );
  const credentials = secret(`${environment}DeploymentCredentials`);
  const metadata = JSON.parse(
    readFileSync(
      new URL(
        `../../.pulumi/${environment}-deployment/metadata.json`,
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const clientId = outputs[`${environment}DeployClientId`];
  const clientSecret = outputs[`${environment}DeployClientSecret`];
  const name = environment.toUpperCase();
  if (!clientId || !clientSecret || !credentials.token || !metadata.uuid)
    throw new Error('Incomplete private CI configuration');
  for (const [key, value] of Object.entries({
    [`COOLIFY_${name}_TOKEN`]: credentials.token,
    [`CF_${name}_DEPLOY_CLIENT_ID`]: clientId,
    [`CF_${name}_DEPLOY_CLIENT_SECRET`]: clientSecret,
  }))
    gh(
      ['secret', 'set', key, '--env', environment, '--repo', repository],
      value,
    );
  gh(
    [
      'variable',
      'set',
      `COOLIFY_${name}_SERVICE_UUID`,
      '--env',
      environment,
      '--repo',
      repository,
    ],
    metadata.uuid,
  );
  console.log(
    `GitHub environment ${environment} configured: ${branch} branch only, service identity and three encrypted secrets.`,
  );
} catch {
  console.error(
    'CI configuration failed; credentials and API responses suppressed. Production needs an existing GitHub environment prod with required reviewers and the custom branch policy main.',
  );
  process.exitCode = 1;
}
