import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';
import * as Sentry from '@sentry/node';
import type { ErrorEvent, Log } from '@sentry/node';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import {
  captureServerError,
  closeObservability,
  initObservability,
  scrubEvent,
  scrubLog,
} from '../../src/observability.js';

/**
 * Chyba vzniklá mimo tělo testu: SDK k rámcům zásobníku přikládá okolní řádky zdrojového
 * kódu, které by jinak obsahovaly literály tajemství z ostatních volání v testu.
 */
const serverFailure = (secret: string) =>
  new Promise<Error>((resolve) =>
    setImmediate(() => resolve(new TypeError(`token=${secret}`))),
  );
const eventSecret = randomUUID();

function failedRequestEvent(): ErrorEvent {
  return {
    type: undefined,
    request: {
      method: 'POST',
      url: 'https://dev.anico.online/api/x?token=query-secret#fragment-secret',
      query_string: { token: 'query-secret' },
      cookies: { anico_session: 'cookie-secret' },
      headers: {
        authorization: 'Bearer header-secret',
        'cf-access-authenticated-user-email': 'tajny@example.test',
      },
      data: '{"emailAddress":"body-secret@example.test"}',
      env: { REMOTE_ADDR: '203.0.113.7' },
    },
    user: { id: 'u1', email: 'tajny@example.test', ip_address: '203.0.113.7' },
    breadcrumbs: [
      { message: 'GET https://idp.example.test/?code=crumb-secret' },
    ],
    exception: {
      values: [
        {
          type: 'MongoServerError',
          value: 'E11000 dup key: tajny@example.test',
        },
      ],
    },
  };
}

describe('monitoring neodesílá osobní údaje ani tajemství', () => {
  it('bez SENTRY_DSN se SDK neinicializuje a nic neodesílá', () => {
    expect(initObservability({ dsn: '', service: 'test' })).toBe(false);
    expect(initObservability({ dsn: undefined, service: 'test' })).toBe(false);
    expect(Sentry.getClient()).toBeUndefined();
  });

  it('z události odstraní cookies, hlavičky, tělo, query, IP a uživatele', () => {
    const event = scrubEvent(failedRequestEvent(), false);

    expect(event.request).toEqual({
      method: 'POST',
      url: 'https://dev.anico.online/api/x',
    });
    expect(event.user).toBeUndefined();
    expect(JSON.stringify(event)).not.toMatch(/secret|203\.0\.113\.7/);
    // Bez potlačení zůstává zpráva výjimky pro diagnostiku.
    expect(event.exception?.values?.[0]?.value).toBe(
      'E11000 dup key: tajny@example.test',
    );
  });

  it('při potlačení soukromých detailů pošle místo zprávy jen typ chyby', () => {
    const event = scrubEvent(failedRequestEvent(), true);

    expect(event.exception?.values).toEqual([
      { type: 'MongoServerError', value: 'MongoServerError' },
    ]);
    expect(JSON.stringify(event)).not.toMatch(/secret|tajny@example\.test/);
  });

  it('log sond /health a /ready zahodí, jinde ponechá jen metodu, cestu a status', () => {
    const probe = (url: string): Log => ({
      level: 'info',
      message: 'request completed',
      attributes: { req: { method: 'GET', url } },
    });
    expect(scrubLog(probe('/health'), false)).toBeNull();
    expect(scrubLog(probe('/ready?x=1'), false)).toBeNull();

    const log = scrubLog(
      {
        level: 'info',
        message: 'request completed',
        attributes: {
          responseTime: 4,
          req: {
            id: 1,
            method: 'GET',
            url: '/breeders/me?token=query-secret',
            query: { token: 'query-secret' },
            headers: {
              cookie: '[Redacted]',
              'x-forwarded-for': '203.0.113.7',
              'cf-access-authenticated-user-email': 'tajny@example.test',
            },
            remoteAddress: '203.0.113.7',
          },
          res: { statusCode: 200, headers: { 'set-cookie': 'cookie-secret' } },
        },
      },
      false,
    );

    expect(log?.attributes).toEqual({
      responseTime: 4,
      req: { method: 'GET', url: '/breeders/me' },
      res: { statusCode: 200 },
    });
  });

  it('při potlačení pošle z chybového logu jen typ a rámce zásobníku, ne zprávu', () => {
    const message = 'db failed token=log-secret';
    const frames = '    at handler (/app/dist/app.js:1:1)';
    const serialized = {
      type: 'MongoServerError',
      message,
      stack: `MongoServerError: ${message}\n${frames}`,
    };
    // SDK předává `err` z Pina jako objekt i jako JSON řetězec; `logger.error(err)`
    // bez vlastní zprávy navíc kopíruje text chyby do těla logu a do `msg`.
    for (const err of [serialized, JSON.stringify(serialized)]) {
      const log = scrubLog(
        { level: 'error', message, attributes: { err, msg: message } },
        true,
      );

      expect(JSON.stringify(log)).not.toMatch(/log-secret/);
      expect(log?.attributes?.err).toEqual({
        type: 'MongoServerError',
        stack: frames,
      });
      expect(log?.message).toBe('MongoServerError');
      expect(log?.attributes?.msg).toBe('MongoServerError');
    }
  });

  it('při potlačení nechá beze změny atributy, které nejsou chybou, a chybě bez typu dá typ Error', () => {
    const attributes = {
      plain: 'db failed',
      notJson: '{token=log-secret',
      count: 3,
      nothing: null,
      payload: { id: 7 },
      untyped: { message: 'boom token=log-secret' },
      stackOnly: { stack: 'Error\n    at x (/app/x.js:1:1)' },
    };
    const log = scrubLog(
      { level: 'error', message: 'Request failed', attributes },
      true,
    );

    expect(log?.attributes).toEqual({
      plain: 'db failed',
      notJson: '{token=log-secret',
      count: 3,
      nothing: null,
      payload: { id: 7 },
      untyped: { type: 'Error', stack: undefined },
      stackOnly: { type: 'Error', stack: '    at x (/app/x.js:1:1)' },
    });
    expect(log?.message).toBe('Request failed');
  });

  it('neúplné záznamy projdou bez pádu a bez doplněných údajů', () => {
    const bare: Log = { level: 'info', message: 'started' };
    expect(scrubLog(bare, true)).toBe(bare);
    expect(
      scrubLog(
        {
          level: 'info',
          message: 'request completed',
          attributes: { req: { method: 'GET' }, res: {} },
        },
        false,
      )?.attributes,
    ).toEqual({
      req: { method: 'GET', url: undefined },
      res: { statusCode: undefined },
    });

    const event = scrubEvent(
      {
        type: undefined,
        request: { headers: { cookie: 'cookie-secret' } },
        exception: { values: [{ value: 'token=event-secret' }] },
      },
      true,
    );
    expect(event.request).toEqual({});
    expect(event.exception?.values).toEqual([{ value: 'Error' }]);
    const withoutRequest = scrubEvent({ type: undefined, message: 'x' }, true);
    expect(withoutRequest).not.toHaveProperty('request');
  });

  // Poslední test: inicializuje globálního klienta SDK.
  it('skutečné Pino přes SDK neodešle zprávu chyby ani s cause', async () => {
    const received: string[] = [];
    const ingest = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        received.push(
          (req.headers['content-encoding'] === 'gzip'
            ? gunzipSync(body)
            : body
          ).toString('utf8'),
        );
        res.end('{}');
      });
    });
    await new Promise<void>((resolve) =>
      ingest.listen(0, '127.0.0.1', resolve),
    );
    const { port } = ingest.address() as AddressInfo;
    try {
      expect(
        initObservability({
          dsn: `http://public@127.0.0.1:${port}/1`,
          service: 'test',
          suppressErrorMessages: true,
        }),
      ).toBe(true);
      const logger = pino({ level: 'info' }, { write: () => undefined });
      logger.error(new Error('token=TAJNE', { cause: new Error('DB failed') }));
      logger.error(
        { err: new Error('token=TAJNE2', { cause: new Error('DB failed') }) },
        'Request failed',
      );
      logger.error(new Error('token=TAJNE3'));
      captureServerError(await serverFailure(eventSecret));
      await closeObservability(2000);
    } finally {
      await new Promise((resolve) => ingest.close(resolve));
    }

    const sent = received.join('\n');
    // Logy skutečně odešly; jinak by test prošel i naprázdno.
    expect(sent.match(/"auto\.log\.pino"/g)).toHaveLength(3);
    // Výjimka zachycená serverem prošla `beforeSend`: odešel jen její typ.
    expect(sent).toContain('"type":"TypeError","value":"TypeError"');
    expect(sent).toContain('Request failed');
    expect(sent).not.toMatch(/TAJNE|DB failed/);
    expect(sent).not.toContain(eventSecret);
  });
});
