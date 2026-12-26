import { environmentArgument, pulumi, secret } from './private-config.mjs';
import { readFileSync } from 'node:fs';
import {
  deployRelease,
  readReleaseFiles,
} from '../../scripts/dev-deployment.mjs';

try {
  const {
    environment,
    args: [revision, directory],
  } = environmentArgument();
  const references = readReleaseFiles(directory);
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
  const metadata = JSON.parse(
    readFileSync(
      new URL(
        `../../.pulumi/${environment}-deployment/metadata.json`,
        import.meta.url,
      ),
      'utf8',
    ),
  );
  await deployRelease({
    environment,
    references,
    revision,
    serviceId: metadata.uuid,
    token: secret(`${environment}DeploymentCredentials`).token,
    clientId: outputs[`${environment}DeployClientId`],
    clientSecret: outputs[`${environment}DeployClientSecret`],
  });
} catch {
  console.error(
    'Release deployment failed; credentials and API responses suppressed. Inspect Coolify.',
  );
  process.exitCode = 1;
}
