import { Writable } from 'node:stream';
import { Router } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

function appWith(modules: Router) {
  const lines: string[] = [];
  const logger = pino(
    { level: 'info' },
    new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString('utf8'));
        done();
      },
    }),
  );
  return { app: createApp({ logger, modules, isReady: () => true }), lines };
}

describe('auth HTTP error handling', () => {
  it('answers an unexpected failure with a fixed 500 and keeps driver details out of the response and log', async () => {
    const modules = Router();
    modules.get('/session', () => {
      throw new Error('connect mongodb://auth:db-secret@mongo failed');
    });
    const { app, lines } = appWith(modules);

    const response = await request(app).get('/session?code=oauth-secret');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'Internal server error' });
    const log = lines.join('');
    expect(log).toContain('Auth request failed; private details suppressed');
    expect(log).not.toMatch(/db-secret|oauth-secret/);
  });

  it('does not append a JSON error to a response that has already started', async () => {
    const modules = Router();
    modules.get('/session', (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.write('partial');
      throw new Error('failed after streaming started');
    });
    const { app } = appWith(modules);

    // Express closes the connection instead of sending a second response.
    await expect(request(app).get('/session')).rejects.toThrow();
  });
});
