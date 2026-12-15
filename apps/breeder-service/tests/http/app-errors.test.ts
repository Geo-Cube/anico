import { assertResourceOwner } from '@anico/auth';
import { testIdentity } from '@anico/auth/testing';
import { Router } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

// Modul, který vlastnictví ověřuje doménovou politikou @anico/auth (jako generované moduly).
function appWith(modules: Router) {
  return createApp({
    logger: pino({ level: 'silent' }),
    isReady: () => true,
    modules,
  });
}

describe('central error handler', () => {
  it('maps ownership refusals from @anico/auth to 401/403 instead of a server error', async () => {
    const owner = testIdentity();
    const modules = Router();
    modules.get('/owned', (req, res) => {
      const actor =
        req.header('x-test-actor') === 'owner'
          ? owner
          : req.header('x-test-actor') === 'foreign'
            ? testIdentity()
            : undefined;
      assertResourceOwner(actor, owner.userId);
      res.json({ ok: true });
    });
    const app = appWith(modules);

    const anonymous = await request(app).get('/owned');
    expect(anonymous.status).toBe(401);
    expect(anonymous.body).toEqual({ error: 'Authentication required' });

    const foreign = await request(app)
      .get('/owned')
      .set('x-test-actor', 'foreign');
    expect(foreign.status).toBe(403);
    expect(foreign.body).toEqual({ error: 'Insufficient permissions' });

    await request(app)
      .get('/owned')
      .set('x-test-actor', 'owner')
      .expect(200, { ok: true });
  });

  it('cuts off a response whose headers were already sent instead of appending an error body', async () => {
    const modules = Router();
    modules.get('/stream', (_req, res, next) => {
      res.status(200).setHeader('Content-Length', '100');
      res.write('partial');
      next(new Error('stream broke'));
    });
    const app = appWith(modules);

    // klient musí poznat useknutou odpověď, ne dostat zdánlivě úplných 200
    await expect(request(app).get('/stream')).rejects.toThrow();
  });
});
