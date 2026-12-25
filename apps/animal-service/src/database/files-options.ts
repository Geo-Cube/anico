import { parseArgs } from 'node:util';
import { DatabaseTaskError, type DatabaseTarget } from './policy.js';

export function filesOptions(args: string[]) {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: { apply: { type: 'boolean' }, confirm: { type: 'string' } },
    });
    const [command] = positionals;
    const apply = values.apply === true;
    if (
      positionals.length !== 1 ||
      (command !== 'inventory' && command !== 'clean') ||
      (command === 'inventory' && apply) ||
      apply !== (values.confirm !== undefined)
    )
      throw new Error('Invalid combination');
    return { command, apply, confirm: values.confirm } as const;
  } catch {
    throw new DatabaseTaskError(
      'INVALID_ARGUMENTS',
      'Use inventory, clean (dry run), or clean --apply --confirm DATABASE',
    );
  }
}

export function requireFileCleanup(
  target: Pick<DatabaseTarget, 'database'>,
  confirmation?: string,
) {
  if (confirmation !== target.database)
    throw new DatabaseTaskError(
      'CLEANUP_FORBIDDEN',
      'Deleting orphan files requires --confirm with the exact database name',
    );
}
