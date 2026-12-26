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
      filesOptions(['clean', '--apply', '--confirm', 'anico_animal']),
    ).toMatchObject({ apply: true, confirm: 'anico_animal' });
    for (const args of [
      [],
      ['clean', '--apply'],
      ['clean', '--confirm', 'anico_animal'],
      ['inventory', '--apply', '--confirm', 'anico_animal'],
      ['delete'],
    ])
      expect(() => filesOptions(args), args.join(' ')).toThrow('Use inventory');
  });

  it('odmítne potvrzení jiné databáze', () => {
    const target = { database: 'anico_animal' };
    expect(() => requireFileCleanup(target, 'anico_other')).toThrow(
      'exact database name',
    );
    expect(() => requireFileCleanup(target, 'anico_animal')).not.toThrow();
  });
});
