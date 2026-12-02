import { randomBytes } from 'node:crypto';
import { secret, setSecret, pulumi } from './private-config.mjs';
import { reconcileDatabaseCredentials } from '../src/dev-database.ts';

try {
  let members = secret('devDatabaseMembers', true);
  if (!members) {
    const team = secret('coolifyTeam');
    members = [team.owner, ...team.admins].map(({ login, email }) => ({
      login,
      email,
    }));
    setSecret('devDatabaseMembers', members);
  }
  const credentials = reconcileDatabaseCredentials(
    members,
    secret('devDatabaseCredentials', true),
    () => randomBytes(32).toString('hex'),
  );
  setSecret('devDatabaseCredentials', credentials);
  // MONGODB_URI patřil vyřazené ukázkové službě; ze šifrované konfigurace se odstraní.
  const variables = secret('applicationVariables', true);
  if (variables?.dev && 'MONGODB_URI' in variables.dev) {
    delete variables.dev.MONGODB_URI;
    setSecret('applicationVariables', variables);
  }
  pulumi(
    ['config', 'set', 'devDatabaseEnabled', '--stack', 'shared', '--plaintext'],
    'true\n',
  );
  console.log(
    `Development database credentials prepared for ${credentials.developers.filter((member) => member.active).length} developers; existing passwords preserved. No values displayed.`,
  );
} catch {
  console.error(
    'Development database initialization failed. Review encrypted configuration locally; values suppressed.',
  );
  process.exitCode = 1;
}
