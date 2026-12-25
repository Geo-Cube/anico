import type { Environment } from './environment.js';

/**
 * Klient = `Cf-Connecting-Ip`. Provoz přichází jen přes Cloudflare Tunnel a Cloudflare
 * hlavičku od klienta vždy přepíše. Vzdálená adresa by byla pro všechny stejná (cloudflared).
 * Požadavky bez hlavičky (interní kontroly z VPS) sdílejí jeden společný limit.
 */
const sourceCriterion = { requestHeaderName: 'Cf-Connecting-Ip' };

/** Prázdná hodnota v `customRequestHeaders` hlavičku z požadavku odstraní. */
const removeHeaders = (...names: string[]) => ({
  headers: {
    customRequestHeaders: Object.fromEntries(names.map((name) => [name, ''])),
  },
});

/**
 * Souborová konfigurace Traefiku. Traefik je společný pro dev i prod, proto má každé
 * prostředí vlastní prefix názvů. Limity mají samostatné počítadlo pro každý router.
 */
export function gatewayConfiguration(options: {
  environment: Environment;
  gatewayKey: string;
  /** Host auth-service dosažitelný z Traefiku, bez portu. */
  authHost: string;
  deployHostname: string;
  runtimeVersion: string;
}) {
  const production = options.environment === 'prod';
  const prefix = production ? 'anico-prod' : 'anico';
  const name = (suffix: string) => `${prefix}-${suffix}`;
  return {
    http: {
      routers: {
        [name('auth-runtime-ready')]: {
          rule: `Host(\`${options.deployHostname}\`) && Path(\`/__auth_ready\`) && Method(\`GET\`)`,
          entryPoints: ['http'],
          service: 'noop@internal',
          middlewares: [name('auth-runtime-version')],
        },
      },
      middlewares: {
        [name('auth-runtime-version')]: {
          headers: {
            customResponseHeaders: {
              'X-Anico-Gateway-Version': options.runtimeVersion,
              'Cache-Control': 'no-store',
            },
          },
        },
        // API: stránka načte najednou desítky fotografií, proto vyšší burst.
        [name('api-rate')]: {
          rateLimit: { average: 30, burst: 100, sourceCriterion },
        },
        [name('api-inflight')]: {
          inFlightReq: { amount: 40, sourceCriterion },
        },
        // Přihlášení a relace; auth-service má navíc vlastní minutový limit.
        [name('auth-rate')]: {
          rateLimit: { average: 5, burst: 20, sourceCriterion },
        },
        [name('auth-inflight')]: {
          inFlightReq: { amount: 10, sourceCriterion },
        },
        // Chráněné API: limity musí být před ověřením relace, jinak by je platila auth-service.
        [name('session')]: {
          chain: {
            middlewares: [
              name('api-rate'),
              name('api-inflight'),
              name('gateway-proof'),
              name('session-check'),
              name('gateway-clear'),
            ],
          },
        },
        // Veřejné /health a /ready doménových služeb.
        [name('public')]: {
          chain: {
            middlewares: [
              name('api-rate'),
              name('api-inflight'),
              name('client-clear'),
            ],
          },
        },
        // Veřejné cesty auth-service: cookie potřebují, hlavičky gateway od klienta ne.
        [name('auth-entry')]: {
          chain: {
            middlewares: [
              name('auth-rate'),
              name('auth-inflight'),
              name('identity-clear'),
            ],
          },
        },
        [name('client-clear')]: removeHeaders(
          'Cookie',
          'X-Anico-Gateway-Key',
          'X-Anico-Identity',
          'X-Anico-Development-Token',
        ),
        [name('identity-clear')]: removeHeaders(
          'X-Anico-Gateway-Key',
          'X-Anico-Identity',
          ...(production ? ['X-Anico-Development-Token'] : []),
        ),
        [name('gateway-proof')]: {
          headers: {
            customRequestHeaders: {
              'X-Anico-Gateway-Key': options.gatewayKey,
            },
          },
        },
        // Relační cookie patří jen auth-service; business backend dostává JWT.
        [name('gateway-clear')]: removeHeaders(
          'X-Anico-Gateway-Key',
          'X-Anico-Development-Token',
          'Cookie',
        ),
        [name('session-check')]: {
          forwardAuth: {
            address: `http://${options.authHost}:3000/internal/verify`,
            trustForwardHeader: false,
            authRequestHeaders: [
              'Cookie',
              'Origin',
              'X-CSRF-Token',
              'X-Anico-Gateway-Key',
              ...(production ? [] : ['X-Anico-Development-Token']),
            ],
            authResponseHeaders: ['X-Anico-Identity'],
            maxResponseBodySize: 8192,
          },
        },
      },
    },
  };
}
