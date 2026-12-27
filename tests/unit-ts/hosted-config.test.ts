import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from 'pg';
import {
  ConfigError,
  getPostgresUrl,
  getNeo4jConfig,
  getPoolSettings,
  getNeo4jDriverSettings,
  assertPostgresTls,
  isLocalHost,
  hostOf,
  isServerless,
} from '../../lib/config/env';
import { buildPoolConfig } from '../../lib/postgres/client';

const NEON = 'postgresql://app_doctor_user:s3cretvalue@ep-quiet-name-123456-pooler.us-east-2.aws.neon.tech/neondb'; // secret-scan: allow (made-up test value)
const prod = { NODE_ENV: 'production' };

test('isLocalHost: loopback, localhost and dotless service names are local; public names are not', () => {
  for (const h of ['localhost', '127.0.0.1', '::1', '[::1]', 'postgres', 'neo4j']) assert.equal(isLocalHost(h), true, h);
  for (const h of ['ep-x.us-east-2.aws.neon.tech', 'abc123.databases.neo4j.io', '10.0.0.5.example.com']) assert.equal(isLocalHost(h), false, h);
});

test('hostOf extracts the host and never the credentials', () => {
  assert.equal(hostOf(NEON), 'ep-quiet-name-123456-pooler.us-east-2.aws.neon.tech');
  assert.equal(hostOf('neo4j+s://abc123.databases.neo4j.io'), 'abc123.databases.neo4j.io');
  assert.equal(hostOf('not a url'), '');
});

test('production refuses a remote PostgreSQL URL without sslmode and says what to add', () => {
  const env = { ...prod, DOCTOR_DATABASE_URL: NEON };
  assert.throws(() => getPostgresUrl('DOCTOR', env), (e: unknown) => e instanceof ConfigError && /sslmode=require/.test((e as Error).message));
  assert.throws(() => getPostgresUrl('DOCTOR', { ...env, DOCTOR_DATABASE_URL: NEON + '?sslmode=disable' }), ConfigError);
});

test('the TLS error message names the variable but does not contain the password', () => {
  try {
    assertPostgresTls('DOCTOR_DATABASE_URL', NEON);
    assert.fail('should have thrown');
  } catch (e) {
    assert.match((e as Error).message, /DOCTOR_DATABASE_URL/);
    assert.doesNotMatch((e as Error).message, /s3cretvalue/);
  }
});

test('production accepts a remote URL with sslmode=require (also with other parameters) and local URLs without it', () => {
  assert.equal(getPostgresUrl('DOCTOR', { ...prod, DOCTOR_DATABASE_URL: NEON + '?sslmode=require' }), NEON + '?sslmode=require');
  const withChannel = NEON + '?channel_binding=require&sslmode=require';
  assert.equal(getPostgresUrl('DOCTOR', { ...prod, DOCTOR_DATABASE_URL: withChannel }), withChannel);
  const local = 'postgresql://app_doctor_user:abc123@localhost:5432/db'; // secret-scan: allow (made-up test value)
  assert.equal(getPostgresUrl('DOCTOR', { ...prod, DOCTOR_DATABASE_URL: local }), local);
});

test('outside production a remote URL without sslmode is not blocked (local development against a remote test database)', () => {
  assert.equal(getPostgresUrl('DOCTOR', { DOCTOR_DATABASE_URL: NEON }), NEON);
});

test('pg turns sslmode=require in the URL into a TLS connection, and no sslmode into plain TCP', () => {
  // connectionParameters is pg's parsed form of the URL; it is not in the published types.
  const parsed = (cfg: ReturnType<typeof buildPoolConfig>) => (new Client(cfg) as unknown as { connectionParameters: { ssl: unknown } }).connectionParameters;
  const tls = parsed(buildPoolConfig('DOCTOR', { DOCTOR_DATABASE_URL: NEON + '?sslmode=require' }));
  assert.ok(tls.ssl, 'ssl should be enabled');
  const plain = parsed(buildPoolConfig('DOCTOR', { DOCTOR_DATABASE_URL: 'postgresql://u:abc123@localhost:5432/db' })); // secret-scan: allow (made-up test value)
  assert.ok(!plain.ssl, 'ssl should be off for localhost');
});

test('pool settings: small and short-lived on Vercel, larger locally, overridable and validated', () => {
  const local = getPoolSettings({});
  const vercel = getPoolSettings({ VERCEL: '1' });
  assert.equal(isServerless({ VERCEL: '1' }), true);
  assert.equal(isServerless({}), false);
  assert.equal(local.max, 10);
  assert.equal(local.idleTimeoutMillis, 30_000);
  assert.equal(vercel.max, 3);
  assert.equal(vercel.idleTimeoutMillis, 10_000);
  // long enough for a Neon compute that scaled to zero (a few hundred ms up to about 2 s)
  assert.ok(vercel.connectionTimeoutMillis >= 4000 && vercel.connectionTimeoutMillis <= 10_000);
  assert.ok(vercel.statementTimeoutMillis >= 5000);
  assert.equal(getPoolSettings({ VERCEL: '1', PG_POOL_MAX: '2' }).max, 2);
  assert.throws(() => getPoolSettings({ PG_POOL_MAX: '0' }), ConfigError);
  assert.throws(() => getPoolSettings({ PG_POOL_MAX: 'lots' }), ConfigError);
});

test('buildPoolConfig applies the settings and the statement timeout', () => {
  const cfg = buildPoolConfig('ADMIN', { VERCEL: '1', ADMIN_DATABASE_URL: NEON + '?sslmode=require' });
  assert.equal(cfg.max, 3);
  assert.equal(cfg.idleTimeoutMillis, 10_000);
  assert.equal(cfg.statement_timeout, 15_000);
  assert.equal(cfg.connectionString, NEON + '?sslmode=require');
});

const NEO_BASE = { NEO4J_USERNAME: 'neo4j', NEO4J_PASSWORD: 'a1b2c3d4e5f6' };

test('Neo4j: Aura neo4j+s:// is accepted in production; plain bolt:// to a remote host is refused', () => {
  const aura = getNeo4jConfig({ ...prod, ...NEO_BASE, NEO4J_URI: 'neo4j+s://abc123.databases.neo4j.io' });
  assert.equal(aura.uri, 'neo4j+s://abc123.databases.neo4j.io');
  assert.throws(() => getNeo4jConfig({ ...prod, ...NEO_BASE, NEO4J_URI: 'bolt://abc123.databases.neo4j.io:7687' }), /neo4j\+s:\/\//);
  assert.throws(() => getNeo4jConfig({ ...prod, ...NEO_BASE, NEO4J_URI: 'neo4j://abc123.databases.neo4j.io' }), ConfigError);
  assert.equal(getNeo4jConfig({ ...prod, ...NEO_BASE, NEO4J_URI: 'bolt://localhost:7687' }).uri, 'bolt://localhost:7687');
});

test('Neo4j: unknown or missing schemes are rejected; whitespace around the URI is trimmed', () => {
  assert.throws(() => getNeo4jConfig({ ...NEO_BASE, NEO4J_URI: 'http://localhost:7474' }), /must start with/);
  assert.throws(() => getNeo4jConfig({ ...NEO_BASE, NEO4J_URI: 'abc123.databases.neo4j.io' }), ConfigError);
  assert.equal(getNeo4jConfig({ ...NEO_BASE, NEO4J_URI: ' neo4j+s://abc123.databases.neo4j.io\n' }).uri, 'neo4j+s://abc123.databases.neo4j.io');
});

test('Neo4j driver settings: finite timeouts, small pool on Vercel', () => {
  const s = getNeo4jDriverSettings({ VERCEL: '1' });
  assert.equal(s.maxConnectionPoolSize, 5);
  assert.equal(getNeo4jDriverSettings({}).maxConnectionPoolSize, 20);
  for (const key of ['connectionTimeout', 'connectionAcquisitionTimeout', 'maxConnectionLifetime', 'connectionLivenessCheckTimeout', 'maxTransactionRetryTime', 'queryTimeoutMs'] as const) {
    assert.ok(s[key] > 0 && s[key] <= 10 * 60_000, key);
  }
  assert.ok(s.maxConnectionLifetime <= 10 * 60_000, 'Aura closes idle connections; keep them short-lived');
});

test('the Neo4j driver accepts the Aura URI and our options (a +s scheme must not be combined with `encrypted`)', async () => {
  const neo4j = (await import('neo4j-driver')).default;
  const s = getNeo4jDriverSettings({ VERCEL: '1' });
  const driver = neo4j.driver('neo4j+s://abc123.databases.neo4j.io', neo4j.auth.basic('neo4j', 'a1b2c3d4e5f6'), {
    maxConnectionPoolSize: s.maxConnectionPoolSize,
    connectionTimeout: s.connectionTimeout,
    connectionAcquisitionTimeout: s.connectionAcquisitionTimeout,
    maxConnectionLifetime: s.maxConnectionLifetime,
    connectionLivenessCheckTimeout: s.connectionLivenessCheckTimeout,
    maxTransactionRetryTime: s.maxTransactionRetryTime,
  });
  await driver.close(); // constructing it did not throw; no connection is opened until a session runs
});

test('NEO4J_DATABASE is optional and trimmed', () => {
  const env = { ...NEO_BASE, NEO4J_URI: 'neo4j+s://abc123.databases.neo4j.io' };
  assert.equal(getNeo4jConfig(env).database, undefined);
  assert.equal(getNeo4jConfig({ ...env, NEO4J_DATABASE: '  ' }).database, undefined);
  assert.equal(getNeo4jConfig({ ...env, NEO4J_DATABASE: ' abc123 ' }).database, 'abc123');
});
