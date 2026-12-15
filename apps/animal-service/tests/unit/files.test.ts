import { Readable, Writable } from 'node:stream';
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { sanitizeFileName } from '../../src/files/file-content.js';
import { sendStoredFile, storedFileHeaders } from '../../src/http/files.js';

/** Cíl stahování: sbírá zapsané bajty, volitelně „klient“ spojení zavře po prvním chunku. */
function destination(options: { abortAfterFirstChunk?: boolean } = {}) {
  const received: Buffer[] = [];
  const target = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      received.push(chunk);
      callback();
      if (options.abortAfterFirstChunk) target.destroy();
    },
  });
  return { target, received };
}

function download(chunks: Buffer[], size: number, res: Writable) {
  const req = { log: { error: vi.fn() } };
  return {
    req,
    done: sendStoredFile(
      req as unknown as Request,
      res as unknown as Response,
      Readable.from(chunks),
      size,
    ),
  };
}

describe('storedFileHeaders', () => {
  it('escapes quotes, non-ASCII and RFC 5987 reserved characters in the download name', () => {
    const headers = storedFileHeaders(
      {
        fileName: `Lunin "rodokmen" (2)*'č.pdf`,
        contentType: 'application/pdf',
      },
      42,
      'attachment',
    );

    expect(headers['Content-Disposition']).toBe(
      `attachment; filename="Lunin _rodokmen_ (2)*'c_.pdf"; ` +
        `filename*=UTF-8''Lunin%20%22rodokmen%22%20%282%29%2A%27%C4%8D.pdf`,
    );
    expect(headers['Content-Length']).toBe('42');
  });
});

describe('sendStoredFile', () => {
  it('stops and logs when the stored file is larger than its declared size', async () => {
    const { target, received } = destination();
    const { req, done } = download(
      [Buffer.from('abc'), Buffer.from('defgh')],
      4,
      target,
    );
    await done;

    expect(Buffer.concat(received).toString()).toBe('abc');
    expect(target.destroyed).toBe(true);
    expect(req.log.error).toHaveBeenCalledWith(
      { expectedBytes: 4, remainingBytes: -4 },
      'Stored file download failed',
    );
  });

  it('does not log a client that closed the connection mid-download', async () => {
    const { target } = destination({ abortAfterFirstChunk: true });
    const { req, done } = download(
      [Buffer.from('abc'), Buffer.from('def')],
      6,
      target,
    );
    await done;

    expect(req.log.error).not.toHaveBeenCalled();
  });

  it('delivers a file of exactly the declared size without logging', async () => {
    const { target, received } = destination();
    const { req, done } = download(
      [Buffer.from('abc'), Buffer.from('def')],
      6,
      target,
    );
    await done;

    expect(Buffer.concat(received).toString()).toBe('abcdef');
    expect(req.log.error).not.toHaveBeenCalled();
  });
});

describe('sanitizeFileName', () => {
  it('drops a long unusual extension instead of keeping it when shortening', () => {
    const name = `${'a'.repeat(160)}.${'x'.repeat(12)}`;
    expect(sanitizeFileName(name, 'fallback.pdf')).toBe('a'.repeat(150));
  });

  it('does not treat a leading dot as an extension', () => {
    expect(sanitizeFileName(`.${'b'.repeat(200)}`, 'fallback.pdf')).toBe(
      `.${'b'.repeat(149)}`,
    );
  });

  it('keeps only the last path segment and falls back for an empty name', () => {
    expect(sanitizeFileName('C:\\Users\\olga\\rodokmen.pdf', 'x.pdf')).toBe(
      'rodokmen.pdf',
    );
    expect(sanitizeFileName('slozka/', 'doklad.pdf')).toBe('doklad.pdf');
    expect(sanitizeFileName(' \u200b\u0007 ', 'doklad.pdf')).toBe('doklad.pdf');
  });
});
