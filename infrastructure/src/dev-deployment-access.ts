import * as cloudflare from '@pulumi/cloudflare';
import * as pulumi from '@pulumi/pulumi';
import { cloudflareConfigSchema } from './access.js';
import type { Environment } from './environment.js';

export const deployHostname = (environment: Environment) =>
  `deploy-${environment}.anico.online`;

export function configureDevDeploymentAccess(
  raw: unknown,
  tunnelId: pulumi.Input<string>,
  environment: Environment = 'dev',
) {
  const label = environment === 'dev' ? 'development' : 'production';
  const hostname = deployHostname(environment);
  const version =
    new pulumi.Config().getNumber(`${environment}DeployTokenVersion`) ?? 0;
  const settings = cloudflareConfigSchema.parse(raw);
  const token = new cloudflare.ZeroTrustAccessServiceToken(
    `anico-${environment}-deploy-token`,
    {
      accountId: settings.accountId,
      name: `AniCo ${environment} deployment CI`,
      duration: '8760h',
      ...(version > 0
        ? {
            clientSecretVersion: version,
            previousClientSecretExpiresAt: new pulumi.Config().require(
              `${environment}DeployPreviousSecretExpiresAt`,
            ),
          }
        : {}),
    },
    { protect: true, additionalSecretOutputs: ['clientId', 'clientSecret'] },
  );
  const application = new cloudflare.ZeroTrustAccessApplication(
    `anico-${environment}-deploy-access`,
    {
      accountId: settings.accountId,
      name: `AniCo ${label} deployment API`,
      domain: hostname,
      type: 'self_hosted',
      appLauncherVisible: false,
      policies: [
        {
          name: `${environment === 'dev' ? 'Development' : 'Production'} CI only`,
          decision: 'non_identity',
          precedence: 1,
          includes: [{ serviceToken: { tokenId: token.id } }],
        },
      ],
    },
    { protect: true },
  );
  const dns = new cloudflare.DnsRecord(
    `anico-dns-${environment}-deploy`,
    {
      zoneId: settings.zoneId,
      name: hostname,
      type: 'CNAME',
      content: pulumi.interpolate`${tunnelId}.cfargotunnel.com`,
      proxied: true,
      ttl: 1,
      comment: 'Managed by AniCo Pulumi',
    },
    { protect: true, dependsOn: [application] },
  );
  return { token, application, dns };
}
