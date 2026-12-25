import { randomBytes } from 'node:crypto';
import {
  environmentArgument,
  secret,
  setSecret,
  pulumi,
} from './private-config.mjs';
import {
  reconcileDatabaseCredentials,
  reconcileProdDatabaseCredentials,
} from '../src/dev-database.ts';

const generatePassword = () => randomBytes(32).toString('hex');
const enable = (environment) =>
  pulumi(
    [
      'config',
      'set',
      `${environment}DatabaseEnabled`,
      '--stack',
      'shared',
      '--plaintext',
    ],
    'true\n',
  );

try {
  const { environment, args } = environmentArgument();
  if (args.length) throw new Error('Unexpected arguments');
  if (environment === 'prod') {
    setSecret(
      'prodDatabaseCredentials',
      reconcileProdDatabaseCredentials(
        secret('prodDatabaseCredentials', true),
        generatePassword,
      ),
    );
    enable('prod');
    console.log(
      'Production database credentials prepared; existing passwords preserved. No values displayed.',
    );
    process.exit(0);
  }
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
    generatePassword,
  );
  setSecret('devDatabaseCredentials', credentials);
  // MONGODB_URI patřil vyřazené ukázkové službě; ze šifrované konfigurace se odstraní.
  const variables = secret('applicationVariables', true);
  if (variables?.dev && 'MONGODB_URI' in variables.dev) {
    delete variables.dev.MONGODB_URI;
    setSecret('applicationVariables', variables);
  }
  enable('dev');
  console.log(
    `Development database credentials prepared for ${credentials.developers.filter((member) => member.active).length} developers; existing passwords preserved. No values displayed.`,
  );
} catch {
  console.error(
    'Database initialization failed. Review encrypted configuration locally; values suppressed.',
  );
  process.exitCode = 1;
}
