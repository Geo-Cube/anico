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
 * Neočekávaná 5xx chyba. Volá se z `setImmediate`, aby zásobník (a kontext zdrojových
 * řádků, který SDK k rámcům přikládá) neobsahoval literály testu s tajemstvími.
 */
function failUnexpectedly(done: () => void) {
  captureServerError(
    new TypeError(['mongodb://user', 'event', 'secret@db'].join(':')),
  );
  done();
}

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

  it('události bez requestu, URL nebo typu výjimky ošetří bez úniku zprávy', () => {
    const event = scrubEvent(
      {
        type: undefined,
        request: { headers: { authorization: 'Bearer header-secret' } },
        exception: { values: [{ value: 'token=event-secret' }] },
      },
      true,
    );
    expect(event.request).toEqual({});
    expect(event.exception?.values).toEqual([{ value: 'Error' }]);
    expect(scrubEvent({ type: undefined }, true)).toEqual({ type: undefined });
  });

  it('při potlačení zahladí jen hodnoty ve tvaru chyby a jiné atributy ponechá', () => {
    const plain: Log = { level: 'info', message: 'started' };
    expect(scrubLog(plain, true)).toBe(plain);

    const message = 'lookup failed token=attr-secret';
    const log = scrubLog(
      {
        level: 'error',
        message: 'Request failed',
        attributes: {
          note: 'plain text',
          broken: '{not json',
          count: 3,
          empty: null,
          meta: { requestId: 'r1' },
          err: { message },
          crash: { stack: 'Error: boom\n    at run (/app/x.js:1:1)' },
          req: { method: 'GET' },
          res: {},
          msg: message,
        },
      },
      true,
    );

    expect(log?.attributes).toEqual({
      note: 'plain text',
      broken: '{not json',
      count: 3,
      empty: null,
      meta: { requestId: 'r1' },
      err: { type: 'Error', stack: undefined },
      crash: { type: 'Error', stack: '    at run (/app/x.js:1:1)' },
      req: { method: 'GET', url: undefined },
      res: { statusCode: undefined },
      msg: 'Error',
    });
    expect(JSON.stringify(log)).not.toMatch(/attr-secret/);
    // Vlastní zpráva logu chybu neopakuje, proto zůstává.
    expect(log?.message).toBe('Request failed');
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
      await new Promise<void>((resolve) =>
        setImmediate(failUnexpectedly, resolve),
      );
      await closeObservability(2000);
    } finally {
      await new Promise((resolve) => ingest.close(resolve));
    }

    const sent = received.join('\n');
    // Logy skutečně odešly; jinak by test prošel i naprázdno.
    expect(sent.match(/"auto\.log\.pino"/g)).toHaveLength(3);
    expect(sent).toContain('Request failed');
    // Neočekávaná 5xx chyba odešla jako událost jen s typem.
    expect(sent).toContain('"type":"TypeError","value":"TypeError"');
    expect(sent).not.toMatch(/TAJNE|DB failed|event:secret/);
  });
});
