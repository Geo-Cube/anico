import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { apiErrorText } from '@/shared/lib/error-text';
import { apiBlob, apiRequest, ApiError } from '@/shared/lib/http';
import { server } from './server';

describe('apiRequest – chybová těla mimo kontrakt', () => {
  it.each([
    [
      'tělo, které není JSON',
      () => new HttpResponse('<html>Bad request</html>', { status: 400 }),
    ],
    ['JSON null', () => HttpResponse.json(null, { status: 400 })],
    ['JSON řetězec', () => HttpResponse.json('Bad request', { status: 400 })],
    [
      'nečíselný kód chyby',
      () => HttpResponse.json({ error: 42 }, { status: 400 }),
    ],
  ])('%s klasifikuje podle stavu bez kódu chyby', async (_case, respond) => {
    server.use(http.get('/api/broken', respond));
    const error = (await apiRequest('/api/broken').catch(
      (caught: unknown) => caught,
    )) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: 'rejected', status: 400 });
    expect(error.code).toBeUndefined();
    expect(error.message).toBe('rejected');
  });
});

describe('apiBlob', () => {
  it('stáhne soubor jako Blob', async () => {
    server.use(
      http.get(
        '/api/file',
        () =>
          new HttpResponse('%PDF-1.7', {
            headers: { 'Content-Type': 'application/pdf' },
          }),
      ),
    );
    const blob = await apiBlob('/api/file', new AbortController().signal);
    expect(await blob.text()).toBe('%PDF-1.7');
  });

  it('zrušené stahování nehlásí jako výpadek služby', async () => {
    server.use(http.get('/api/file', () => new HttpResponse('x')));
    const controller = new AbortController();
    controller.abort();
    const error = await apiBlob('/api/file', controller.signal).catch(
      (caught: unknown) => caught,
    );
    expect(error).not.toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ name: 'AbortError' });
  });
});

describe('apiErrorText', () => {
  it('chybě mimo API (např. výjimce v kódu) dá záložní text', () => {
    expect(
      apiErrorText(new TypeError('x is undefined'), {
        codes: { 'x is undefined': 'Nemá se použít.' },
        fallback: 'Záložní text.',
      }),
    ).toBe('Záložní text.');
  });
});
