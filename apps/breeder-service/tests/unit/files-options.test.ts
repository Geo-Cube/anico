import { describe, expect, it } from 'vitest';
import {
  filesOptions,
  requireFileCleanup,
} from '../../src/database/files-options.js';

describe('volby inventury souborů', () => {
  it('maže jen s výslovným apply a potvrzením názvu databáze', () => {
    expect(filesOptions(['clean'])).toMatchObject({ apply: false });
    expect(filesOptions(['inventory'])).toMatchObject({ apply: false });
    expect(
      filesOptions(['clean', '--apply', '--confirm', 'anico_breeder']),
    ).toMatchObject({ apply: true, confirm: 'anico_breeder' });
    for (const args of [
      [],
      ['clean', '--apply'],
      ['clean', '--confirm', 'anico_breeder'],
      ['inventory', '--apply', '--confirm', 'anico_breeder'],
      ['delete'],
    ])
      expect(() => filesOptions(args), args.join(' ')).toThrow('Use inventory');
  });

  it('odmítne potvrzení jiné databáze', () => {
    const target = { database: 'anico_breeder' };
    expect(() => requireFileCleanup(target, 'anico_other')).toThrow(
      'exact database name',
    );
    expect(() => requireFileCleanup(target, 'anico_breeder')).not.toThrow();
  });
});
