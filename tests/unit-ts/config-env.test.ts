import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requireEnv, getJwtSecret, getPostgresUrl, getNeo4jConfig, cookieSecure, ConfigError } from '../../lib/config/env';

test('requireEnv throws ConfigError naming the missing variable', () => {
  assert.throws(() => requireEnv('JWT_SECRET', {}), (e: unknown) => e instanceof ConfigError && /JWT_SECRET/.test((e as Error).message));
});

test('requireEnv rejects empty and whitespace-only values', () => {
  assert.throws(() => requireEnv('X', { X: '' }), ConfigError);
  assert.throws(() => requireEnv('X', { X: '   ' }), ConfigError);
});

test('requireEnv rejects the placeholders shipped in .env.example', () => {
  for (const placeholder of ['change-me', 'CHANGE_ME', 'your_secret_here', 'postgresql://u:change-me@localhost/db']) {
    assert.throws(() => requireEnv('X', { X: placeholder }), ConfigError, placeholder);
  }
});

test('requireEnv returns a real value unchanged', () => {
  assert.equal(requireEnv('X', { X: 'a1b2c3' }), 'a1b2c3');
});

test('getJwtSecret enforces a 32 character minimum and has no default', () => {
  assert.throws(() => getJwtSecret({}), ConfigError);
  assert.throws(() => getJwtSecret({ JWT_SECRET: 'short-but-real-value' }), /at least 32/);
  assert.equal(getJwtSecret({ JWT_SECRET: 'x'.repeat(32) }), 'x'.repeat(32));
});

test('getPostgresUrl picks the variable for each role and validates the scheme', () => {
  const env = {
    DATABASE_URL: 'postgresql://postgres:s1@h/db',
    DOCTOR_DATABASE_URL: 'postgresql://app_doctor_user:s2@h/db',
    ADMIN_DATABASE_URL: 'postgresql://app_admin_user:s3@h/db',
  };
  assert.match(getPostgresUrl('DOCTOR', env), /app_doctor_user/);
  assert.match(getPostgresUrl('ADMIN', env), /app_admin_user/);
  assert.match(getPostgresUrl('DEFAULT', env), /postgres:s1/);
  assert.throws(() => getPostgresUrl('DOCTOR', { ...env, DOCTOR_DATABASE_URL: 'mysql://x:y@h/db' }), /postgresql:\/\//);
  assert.throws(() => getPostgresUrl('ADMIN', {}), /ADMIN_DATABASE_URL/);
});

test('getNeo4jConfig needs all three variables', () => {
  assert.throws(() => getNeo4jConfig({ NEO4J_URI: 'bolt://h:7687', NEO4J_USERNAME: 'neo4j' }), /NEO4J_PASSWORD/);
  assert.deepEqual(getNeo4jConfig({ NEO4J_URI: 'bolt://h:7687', NEO4J_USERNAME: 'neo4j', NEO4J_PASSWORD: 'p4ss' }), {
    uri: 'bolt://h:7687', username: 'neo4j', password: 'p4ss',
  });
});

test('cookies are Secure in production unless explicitly relaxed', () => {
  assert.equal(cookieSecure({ NODE_ENV: 'production' }), true);
  assert.equal(cookieSecure({ NODE_ENV: 'production', COOKIE_SECURE: 'false' }), false);
  assert.equal(cookieSecure({ NODE_ENV: 'development' }), false);
});
