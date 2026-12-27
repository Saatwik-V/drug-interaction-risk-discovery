/**
 * Test support: builds a throw-away copy of what the LIVE databases hold before the v2 reseed, so a test can prove the
 * deployed application still works against it:
 *   - PostgreSQL: a new database made from tests/fixtures/legacy-v1 (the pre-v2 schema files, 10 drugs, 9 pairs,
 *     4 patients; no primary_doctor, note or audit_log, no demo_admin),
 *   - Neo4j: the test-only fake serving only the original 10 drugs and 9 pairs, with no enzyme or transporter nodes.
 * Everything is removed again by stop(). Needs the same environment as the other integration suites (.env.local).
 */
import { spawnSync } from 'child_process';
import crypto from 'crypto';
import path from 'path';
import { Pool } from 'pg';
import { requireEnv } from '../../lib/config/env';
import { ADMIN_ACCOUNT, DEMO_DOCTOR_ACCOUNT, upsertAccount } from '../../scripts/db/accounts';
import { startFakeNeo4j } from './fake-neo4j/fake-server';
import { GraphStore } from './fake-neo4j/graph-store';

const FIXTURES = path.resolve('tests', 'fixtures', 'legacy-v1');
const FILES = ['01_schema.sql', '02_constraints_indexes.sql', '03_seed_legacy.sql', '05_roles_rbac.sql'];

export interface LegacyStack {
  databaseName: string;
  /** Environment overrides that point an app at the legacy databases. */
  env: Record<string, string>;
  owner: Pool;
  stop: () => Promise<void>;
}

function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

export interface LegacyDatabase {
  databaseName: string;
  ownerUrl: string;
  drop: () => Promise<void>;
}

/**
 * Creates a new database next to the app's own and loads the pre-v2 fixtures into it (schema, constraints, functions,
 * 10 drugs, 9 pairs, 4 patients, the two role groups and logins). No application accounts yet.
 */
export async function createLegacyDatabase(): Promise<LegacyDatabase> {
  const ownerUrl = requireEnv('DATABASE_URL');
  const databaseName = `rx_legacy_${crypto.randomBytes(4).toString('hex')}`;
  const root = new Pool({ connectionString: ownerUrl, max: 1 });
  root.on('error', () => {}); // a pool may be told its connection was terminated while the database is dropped
  const drop = async () => {
    await root.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`).catch(() => {});
    await root.end().catch(() => {});
  };
  try {
    await root.query(`CREATE DATABASE ${databaseName}`);
    const u = new URL(ownerUrl);
    const psqlEnv = {
      ...process.env,
      PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: databaseName,
    };
    for (const f of FILES) {
      const r = spawnSync('psql', ['-q', '-o', '/dev/null', '-v', 'ON_ERROR_STOP=1', '-f', path.join(FIXTURES, f)], { env: psqlEnv, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`legacy fixture ${f} failed: ${r.stderr.slice(0, 500)}`);
    }
    return { databaseName, ownerUrl: withDatabase(ownerUrl, databaseName), drop };
  } catch (err) {
    await drop();
    throw err;
  }
}

export async function startLegacyStack(accountPasswords: { admin: string; demo: string }): Promise<LegacyStack> {
  const ownerUrl = requireEnv('DATABASE_URL');
  const db = await createLegacyDatabase();
  const databaseName = db.databaseName;
  let owner: Pool | undefined;
  let fake: Awaited<ReturnType<typeof startFakeNeo4j>> | undefined;
  const cleanup = async () => {
    await fake?.close().catch(() => {});
    await owner?.end().catch(() => {});
    await db.drop();
  };
  try {
    owner = new Pool({ connectionString: db.ownerUrl });
    owner.on('error', () => {});
    const run = (sql: string, params: unknown[]) => owner!.query(sql, params);
    await upsertAccount(run, { ...ADMIN_ACCOUNT, password: accountPasswords.admin });
    await upsertAccount(run, { ...DEMO_DOCTOR_ACCOUNT, password: accountPasswords.demo });
    fake = await startFakeNeo4j({ port: 0, username: requireEnv('NEO4J_USERNAME'), password: requireEnv('NEO4J_PASSWORD'), store: GraphStore.legacyV1() });
    return {
      databaseName,
      owner,
      env: {
        DATABASE_URL: withDatabase(ownerUrl, databaseName),
        DOCTOR_DATABASE_URL: withDatabase(requireEnv('DOCTOR_DATABASE_URL'), databaseName),
        ADMIN_DATABASE_URL: withDatabase(requireEnv('ADMIN_DATABASE_URL'), databaseName),
        NEO4J_URI: `bolt://127.0.0.1:${fake.port}`,
      },
      stop: cleanup,
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
