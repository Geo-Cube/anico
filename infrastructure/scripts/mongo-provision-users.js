try {
  const fs = require('node:fs');
  const admin = db.getSiblingDB('admin');
  admin.auth({
    user: fs.readFileSync('/run/secrets/root-username', 'utf8').trim(),
    pwd: fs.readFileSync('/run/secrets/root-password', 'utf8').trim(),
  });
  const accounts = JSON.parse(
    fs.readFileSync('/run/secrets/users.json', 'utf8'),
  );
  const environment = process.env.ANICO_ENVIRONMENT;
  if (!['dev', 'prod'].includes(environment))
    throw new Error('Unknown environment');
  const managedBy = `anico-${environment}-database`;
  let changes = 0;
  for (const account of accounts) {
    if (
      !/^anico_(?:breeding_[a-z0-9_]+|auth|animal|breeder)$/.test(
        account.database,
      ) ||
      !/^[a-z][a-z0-9_]+$/.test(account.username)
    )
      throw new Error('Invalid account');
    const target = db.getSiblingDB(account.database);
    const current = target.getUser(account.username);
    if (current && current.customData?.managedBy !== managedBy)
      throw new Error('Unmanaged user');
    if (account.active === false) {
      if (current) {
        target.dropUser(account.username);
        changes++;
      }
      continue;
    }
    if (
      !Array.isArray(account.databases) ||
      !account.databases.includes(account.database)
    )
      throw new Error('Missing scoped databases');
    const suffix = account.username.replace(/^dev_/, '');
    for (const name of account.databases) {
      if (
        account.login
          ? !/^anico_[a-z0-9_]+$/.test(name) ||
            !name.endsWith(`_${suffix}`) ||
            name.length > 63
          : name !== account.database
      )
        throw new Error('Invalid database permission scope');
    }
    const roles = account.databases.map((database) => ({
      role: 'readWrite',
      db: database,
    }));
    let authenticates = false;
    try {
      const probe = new Mongo(`mongodb://127.0.0.1:27017/${account.database}`);
      probe
        .getDB(account.database)
        .auth({ user: account.username, pwd: account.password });
      authenticates = probe
        .getDB(account.database)
        .runCommand({ connectionStatus: 1 })
        .authInfo.authenticatedUsers.some(
          (user) =>
            user.user === account.username && user.db === account.database,
        );
      probe.close();
    } catch {
      /* Missing/rotated accounts are reconciled below. */
    }
    if (!current) {
      target.createUser({
        user: account.username,
        pwd: account.password,
        roles,
        customData: {
          managedBy,
          owner: account.login ?? `${environment}-application`,
        },
      });
      changes++;
    } else if (
      !authenticates ||
      current.roles.length !== roles.length ||
      !current.roles.every((actual) =>
        roles.some(
          (expected) =>
            actual.role === expected.role && actual.db === expected.db,
        ),
      )
    ) {
      target.updateUser(account.username, { pwd: account.password, roles });
      changes++;
    }
  }
  print(changes ? 'ANICO_CHANGED' : 'ANICO_UNCHANGED');
} catch (error) {
  print(
    `Database provisioning failed (code ${Number(error.code) || 0}); credentials hidden.`,
  );
  quit(1);
}
