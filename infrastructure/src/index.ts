import * as hcloud from '@pulumi/hcloud';
import * as pulumi from '@pulumi/pulumi';
import { foundationConfigSchema } from './config.js';
import { configureCloudflare } from './cloudflare.js';
import { accessMembersSchema, type AccessMembers } from './access.js';
import { readFileSync } from 'node:fs';
import {
  databaseCredentialsSchema,
  type DatabaseCredentials,
} from './dev-database.js';
import { configureDevDatabaseAccess } from './dev-database-access.js';
import { configureMonitoringAccess } from './monitoring-access.js';

const config = new pulumi.Config();
const settings = foundationConfigSchema.parse({
  serverId: config.requireNumber('serverId'),
  sshCidrs: config.requireObject<string[]>('sshCidrs'),
  sshPort: config.getNumber('sshPort'),
  attachFirewall: config.getBoolean('attachFirewall'),
});

// Lookup only: this program cannot create, rebuild, resize or delete the server.
const server = hcloud.getServerOutput({ id: settings.serverId });

const firewall = new hcloud.Firewall(
  'anico-foundation',
  {
    name: `anico-${pulumi.getStack()}`,
    labels: { project: 'anico', managed_by: 'pulumi' },
    rules: [
      {
        direction: 'in',
        protocol: 'tcp',
        port: String(settings.sshPort),
        sourceIps: settings.sshCidrs,
        description: 'SSH from administrators only',
      },
      {
        direction: 'in',
        protocol: 'icmp',
        sourceIps: ['0.0.0.0/0', '::/0'],
        description: 'Network diagnostics and path MTU discovery',
      },
    ],
  },
  { protect: true },
);

// Attach only after SSH CIDRs/port have been verified. HTTP will use Tunnel.
const attachment = settings.attachFirewall
  ? new hcloud.FirewallAttachment(
      'anico-foundation',
      {
        firewallId: firewall.id.apply(Number),
        serverIds: [server.id],
      },
      { protect: true },
    )
  : undefined;

export const serverId = server.id;
export const serverName = server.name;
export const serverIpv4 = server.ipv4Address;
export const firewallId = firewall.id;
export const firewallAttached = settings.attachFirewall;
export const attachmentId = attachment?.id ?? null;

const cloudflareSettings = config.getObject<{ enabled?: boolean }>(
  'cloudflare',
);
const githubEnabled = config.getBoolean('githubEnabled') ?? false;
const hasGitHubCredentials =
  config.get('githubClientId') !== undefined ||
  config.getSecret('githubClientSecret') !== undefined;
const edge = cloudflareSettings?.enabled
  ? configureCloudflare(
      cloudflareSettings,
      undefined,
      githubEnabled || hasGitHubCredentials
        ? {
            enabled: githubEnabled,
            only: config.getBoolean('githubOnly') ?? false,
            clientId: config.require('githubClientId'),
            clientSecret: config.requireSecret('githubClientSecret'),
          }
        : undefined,
      config.requireSecretObject<AccessMembers>('accessMembers'),
      config.getBoolean('devDeploymentApiEnabled') ?? false,
      config.getBoolean('prodDeploymentApiEnabled') ?? false,
    )
  : undefined;
export const tunnelId = edge?.tunnel.id ?? null;
export const tunnelToken = edge?.token ?? null;
export const githubIdentityProviderId = edge?.github?.id ?? null;
export const devDeployClientId = edge?.deployment
  ? pulumi.secret(edge.deployment.token.clientId)
  : null;
export const devDeployClientSecret = edge?.deployment
  ? pulumi.secret(edge.deployment.token.clientSecret)
  : null;
export const prodDeployClientId = edge?.prodDeployment
  ? pulumi.secret(edge.prodDeployment.token.clientId)
  : null;
export const prodDeployClientSecret = edge?.prodDeployment
  ? pulumi.secret(edge.prodDeployment.token.clientSecret)
  : null;

const databaseEnabled = config.getBoolean('devDatabaseEnabled') ?? false;
if (databaseEnabled && (!edge?.github || !githubEnabled))
  throw new Error('Developer database access requires configured GitHub login');
const databaseEdge = databaseEnabled
  ? configureDevDatabaseAccess(
      cloudflareSettings,
      JSON.parse(
        readFileSync(new URL('../dev-database.json', import.meta.url), 'utf8'),
      ),
      edge!.github!.id,
      config
        .requireSecretObject<DatabaseCredentials>('devDatabaseCredentials')
        .apply((raw) =>
          databaseCredentialsSchema
            .parse(raw)
            .developers.filter((member) => member.active)
            .map((member) => member.email),
        ),
    )
  : undefined;
export const devDatabaseTunnelId = databaseEdge?.tunnel.id ?? null;
export const devDatabaseTunnelToken = databaseEdge?.token ?? null;

const monitoringEnabled = config.getBoolean('monitoringEnabled') ?? false;
if (monitoringEnabled && (!edge?.github || !githubEnabled))
  throw new Error('Monitoring access requires configured GitHub login');
// GlitchTip UI zatím vidí stejní lidé jako dev prostředí (`accessMembers.developerEmails`).
// Až sem půjdou produkční data, přístup vyžaduje samostatné rozhodnutí.
const monitoringEdge = monitoringEnabled
  ? configureMonitoringAccess(
      cloudflareSettings,
      JSON.parse(
        readFileSync(new URL('../monitoring.json', import.meta.url), 'utf8'),
      ),
      edge!.github!.id,
      config
        .requireSecretObject<AccessMembers>('accessMembers')
        .apply((raw) => accessMembersSchema.parse(raw).developerEmails),
    )
  : undefined;
export const monitoringTunnelId = monitoringEdge?.tunnel.id ?? null;
export const monitoringTunnelToken = monitoringEdge?.token ?? null;
