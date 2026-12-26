import { createHash, createPublicKey, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  test as base,
  expect,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { importPKCS8, SignJWT } from 'jose';
import { MongoClient } from 'mongodb';
import {
  createSession,
  seedUser,
  SESSION_COOKIE,
  type SeededSession,
  type SeedRole,
} from '../../stack/sessions.ts';
import { pdfFile } from './files.ts';
export { expect };

/** Hodnoty, které globalSetup předává workerům přes `process.env`. */
export function stackEnv(name: string) {
  const value = process.env[name];
  if (!value)
    throw new Error(`Chybí ${name}; spouštějte testy přes \`playwright test\``);
  return value;
}

export interface Identity {
  userId: string;
  givenName: string | null;
  familyName: string | null;
  email: string | null;
  roles: Array<'breeder' | 'admin' | 'owner'>;
}

/**
 * Platně podepsaná identita (stejný klíč, kid, issuer a audience jako
 * auth-service). Slouží jen k ověření, že ji gateway z klientského požadavku
 * zahodí.
 */
export async function forgeIdentityToken(identity: Identity) {
  const pem = await readFile(stackEnv('E2E_SIGNING_KEY_FILE'), 'utf8');
  const spki = createPublicKey(pem)
    .export({ type: 'spki', format: 'pem' })
    .toString();
  return new SignJWT({ identity })
    .setProtectedHeader({
      alg: 'ES256',
      typ: 'anico-identity+jwt',
      kid: createHash('sha256').update(spki).digest('base64url'),
    })
    .setSubject(identity.userId)
    .setIssuer(stackEnv('E2E_ISSUER'))
    .setAudience(stackEnv('E2E_AUDIENCE'))
    .setIssuedAt()
    .setExpirationTime('30s')
    .setJti(randomUUID())
    .sign(await importPKCS8(pem, 'ES256'));
}

const logDirectory = join(import.meta.dirname, '..', '..', 'stack-logs');

/** Volání API přes gateway s relací účtu; mutace nesou Origin a CSRF jako frontend. */
export type GatewayApi = (
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: FormData | Record<string, unknown>,
) => Promise<Response>;

function gatewayApi(baseURL: string, session: SeededSession): GatewayApi {
  return (method, path, body) =>
    fetch(`${baseURL}${path}`, {
      method,
      headers: {
        cookie: `${SESSION_COOKIE}=${session.token}`,
        ...(method === 'GET'
          ? {}
          : {
              origin: new URL(baseURL).origin,
              'x-csrf-token': session.csrfToken,
            }),
        ...(body && !(body instanceof FormData)
          ? { 'content-type': 'application/json' }
          : {}),
      },
      ...(body === undefined
        ? {}
        : { body: body instanceof FormData ? body : JSON.stringify(body) }),
    });
}

/** Chovatel připravený bez UI testovacích účtů; `page` už má načtený přehled. */
export interface SeededBreeder {
  page: Page;
  fullName: string;
  email: string;
  /** Název stanice ze žádosti o ověření (u `verified: false` se nepodává). */
  stationName: string;
  userId: string;
  api: GatewayApi;
}

/** Kontext prohlížeče s relační cookie; nastavení odpovídá projektu Playwrightu. */
async function signedInContext(
  options: {
    browser: Browser;
    baseURL: string;
    locale: string | undefined;
    timezoneId: string | undefined;
    viewport: { width: number; height: number } | null;
    hasTouch?: boolean;
  },
  session: SeededSession,
) {
  const { browser, baseURL, locale, timezoneId, viewport, hasTouch } = options;
  const context = await browser.newContext({
    baseURL,
    viewport,
    ...(hasTouch ? { hasTouch } : {}),
    ...(locale ? { locale } : {}),
    ...(timezoneId ? { timezoneId } : {}),
  });
  await context.addCookies([
    {
      name: SESSION_COOKIE,
      value: session.token,
      url: baseURL,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
  return context;
}

export const test = base.extend<
  {
    /**
     * Nový prohlížečový kontext s vlastní relací seedovaného účtu
     * (`owner` = vlastník, `admin` = administrátor).
     */
    signIn: (role: SeedRole) => Promise<Page>;
    /**
     * Nový chovatel v DB auth s vlastní relací. `verified` (výchozí) projde žádostí
     * a schválením přes skutečná API breeder-service a čeká na projekci v animal-service.
     * Tok ověření přes UI testuje `overeni-chovatele.spec.ts`; jinde je to jen příprava
     * a nezatěžuje limitované endpointy auth.
     */
    seedBreeder: (options: {
      familyName: string;
      verified?: boolean;
    }) => Promise<SeededBreeder>;
    serviceLogsOnFailure: void;
  },
  { authDatabase: MongoClient }
>({
  baseURL: async ({}, use) => use(stackEnv('E2E_BASE_URL')),
  authDatabase: [
    async ({}, use) => {
      const client = await MongoClient.connect(
        stackEnv('E2E_AUTH_DATABASE_URI'),
      );
      await use(client);
      await client.close();
    },
    { scope: 'worker' },
  ],
  signIn: async (
    { browser, authDatabase, baseURL, locale, timezoneId, viewport },
    use,
  ) => {
    const contexts: BrowserContext[] = [];
    await use(async (role) => {
      const session = await createSession(
        authDatabase,
        stackEnv(role === 'owner' ? 'E2E_OWNER_USER_ID' : 'E2E_ADMIN_USER_ID'),
      );
      const context = await signedInContext(
        { browser, baseURL: baseURL!, locale, timezoneId, viewport },
        session,
      );
      contexts.push(context);
      return context.newPage();
    });
    for (const context of contexts) await context.close();
  },
  seedBreeder: async (
    { browser, authDatabase, baseURL, locale, timezoneId, viewport, hasTouch },
    use,
  ) => {
    const contexts: BrowserContext[] = [];
    await use(async ({ familyName, verified = true }) => {
      const givenName = 'Jana';
      const family = `${familyName} ${randomUUID().slice(0, 8)}`;
      const stationName = `Stanice ${family}`;
      const user = await seedUser(authDatabase, {
        givenName,
        familyName: family,
        roles: ['breeder'],
      });
      const session = await createSession(authDatabase, user.userId);
      const api = gatewayApi(baseURL!, session);
      if (verified) {
        const certificate = pdfFile('osvedceni.pdf', `Osvedceni ${family}`);
        const form = new FormData();
        form.append('firstName', givenName);
        form.append('lastName', family);
        form.append('emailAddress', user.email);
        form.append('breedingStationName', stationName);
        form.append('breedingStationNumber', `CZ-${randomUUID().slice(0, 8)}`);
        form.append(
          'breedingStationCertificate',
          new Blob([new Uint8Array(certificate.buffer)], {
            type: certificate.mimeType,
          }),
          certificate.name,
        );
        const submitted = await api(
          'POST',
          '/api/breeder/breeders/me/verification-request',
          form,
        );
        expect(submitted.status).toBe(201);
        const { verificationRequest } = (await submitted.json()) as {
          verificationRequest: { id: string; revision: number };
        };
        const admin = gatewayApi(
          baseURL!,
          await createSession(authDatabase, stackEnv('E2E_ADMIN_USER_ID')),
        );
        const decided = await admin(
          'POST',
          `/api/breeder/verification-requests/${verificationRequest.id}/decision`,
          { decision: 'APPROVED', revision: verificationRequest.revision },
        );
        expect(decided.status).toBe(200);
        await expect
          .poll(async () => (await api('GET', '/api/animal/animals')).status, {
            message: 'animal-service má přijmout breeder.verified přes NATS',
          })
          .toBe(200);
      }
      const context = await signedInContext(
        { browser, baseURL: baseURL!, locale, timezoneId, viewport, hasTouch },
        session,
      );
      contexts.push(context);
      const page = await context.newPage();
      await page.goto('/');
      return {
        page,
        fullName: `${givenName} ${family}`,
        email: user.email,
        stationName,
        userId: user.userId,
        api,
      };
    });
    for (const context of contexts) await context.close();
  },
  // Při selhání přiloží konec logů služeb (pino JSON) k výsledku testu.
  serviceLogsOnFailure: [
    async ({}, use, testInfo) => {
      await use();
      if (testInfo.status === testInfo.expectedStatus) return;
      for (const file of await readdir(logDirectory).catch(() => [])) {
        const lines = (await readFile(join(logDirectory, file), 'utf8')).split(
          '\n',
        );
        await testInfo.attach(file, {
          body: lines.slice(-300).join('\n'),
          contentType: 'text/plain',
        });
      }
    },
    { auto: true },
  ],
});
