import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { prepareApplicationEnvironments } from '../src/application-environments.js';

const settings: unknown = JSON.parse(
  readFileSync(new URL('../applications.json', import.meta.url), 'utf8'),
);

test('dev and prod use optimized images with separate environment identity', () => {
  const result = prepareApplicationEnvironments(settings);
  assert.equal(result.environments.dev?.variables.NODE_ENV, 'production');
  assert.equal(result.environments.prod?.variables.NODE_ENV, 'production');
  assert.equal(result.environments.dev?.variables.APP_ENV, 'dev');
  assert.equal(result.environments.prod?.variables.APP_ENV, 'prod');
});

test('private values cannot leak from dev into production', () => {
  const result = prepareApplicationEnvironments(settings, {
    dev: { SERVICE_URL: 'https://dev-only.example', FEATURE_FLAG: 'enabled' },
    prod: { SERVICE_URL: 'https://prod-only.example' },
  });
  assert.equal(
    result.environments.dev?.variables.SERVICE_URL,
    'https://dev-only.example',
  );
  assert.equal(
    result.environments.prod?.variables.SERVICE_URL,
    'https://prod-only.example',
  );
  assert.equal(result.environments.prod?.variables.FEATURE_FLAG, undefined);
});

test('unsafe keys and unexpected environment names are rejected', () => {
  assert.throws(() =>
    prepareApplicationEnvironments(settings, {
      dev: { 'INVALID\nKEY': 'value' },
    }),
  );
  assert.throws(() =>
    prepareApplicationEnvironments(settings, { staging: {} }),
  );
});

test('runtime identity and log levels stay validated', () => {
  for (const variables of [
    { NODE_ENV: 'development' },
    { APP_ENV: 'prod' },
    { LOG_LEVEL: 'verbose' },
  ]) {
    assert.throws(() =>
      prepareApplicationEnvironments(settings, { dev: variables }),
    );
  }
});

test('test accounts and development login cannot be configured outside dev', () => {
  for (const key of ['AUTH_TEST_ACCOUNTS_ENABLED', 'AUTH_DEVELOPMENT_ENABLED'])
    for (const value of ['true', 'false'])
      assert.throws(
        () =>
          prepareApplicationEnvironments(settings, { prod: { [key]: value } }),
        /only in dev/,
      );
});

test('SENTRY_DSN is retired from shared variables and rejected as an override', () => {
  const result = prepareApplicationEnvironments(settings);
  for (const name of ['dev', 'prod'] as const) {
    assert.equal(result.environments[name]?.variables.SENTRY_DSN, undefined);
    assert.deepEqual(result.environments[name]?.retiredVariables, [
      'SENTRY_DSN',
      'MONGODB_URI',
    ]);
  }
  for (const name of ['dev', 'prod'] as const)
    assert.throws(
      () =>
        prepareApplicationEnvironments(settings, {
          [name]: { SENTRY_DSN: '' },
        }),
      /SENTRY_DSN is not an application variable/,
    );
});

test('stored MONGODB_URI is discarded and scheduled for deletion', () => {
  const result = prepareApplicationEnvironments(settings, {
    dev: { MONGODB_URI: 'mongodb://dev-only/db', FEATURE_FLAG: 'enabled' },
    prod: { MONGODB_URI: 'mongodb://prod-only/db' },
  });
  for (const name of ['dev', 'prod'] as const) {
    assert.equal(result.environments[name]?.variables.MONGODB_URI, undefined);
    assert.ok(
      result.environments[name]?.retiredVariables.includes('MONGODB_URI'),
    );
  }
  assert.equal(result.environments.dev?.variables.FEATURE_FLAG, 'enabled');
});
