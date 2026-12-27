import { Pool, PoolClient, PoolConfig, QueryResult, QueryResultRow } from 'pg';
import { getPostgresUrl, getPoolSettings, type DbRole } from '../config/env';
import { withConnectRetry } from './retry';

/**
 * Three pools, three PostgreSQL identities (see docs/security.md):
 *   DOCTOR  -> app_doctor_user : member of role_doctor, cannot touch user_accounts,
 *                                cannot DELETE patients or UPDATE/DELETE findings
 *   ADMIN   -> app_admin_user  : member of role_admin, manages accounts and clinical data
 *   DEFAULT -> DATABASE_URL    : DBA connection, used ONLY for CREATE USER/GRANT
 *                                (two-tier user creation) and pg_roles / catalog reads
 *
 * Connection strings come from lib/config/env.ts, which throws a clear error
 * when a variable is missing. There are no fallback credentials.
 *
 * Hosted databases (docs/07-deployment.md): the URL carries sslmode=require, the pools are
 * small on Vercel, and a failed *connect* is retried once so a Neon compute that is waking
 * up from scale-to-zero does not surface as an error.
 */
export type DatabaseRole = DbRole;

const pools: Partial<Record<DatabaseRole, Pool>> = {};

/** The pg settings for one role. Exported so tests can check them without opening a connection. */
export function buildPoolConfig(role: DatabaseRole, env: Record<string, string | undefined> = process.env): PoolConfig {
  const settings = getPoolSettings(env);
  return {
    connectionString: getPostgresUrl(role, env),
    max: settings.max,
    idleTimeoutMillis: settings.idleTimeoutMillis,
    connectionTimeoutMillis: settings.connectionTimeoutMillis,
    // A runaway query must not keep a free-tier database busy: the server cancels it.
    statement_timeout: settings.statementTimeoutMillis,
  };
}

export function getPostgresPool(role: DatabaseRole = 'DEFAULT'): Pool {
  let pool = pools[role];
  if (!pool) {
    pool = new Pool(buildPoolConfig(role));
    pool.on('error', (err) => {
      // Never log the connection string; the error object does not contain it.
      console.error(`Unexpected error on idle PostgreSQL client (${role}):`, err.message);
    });
    pools[role] = pool;
  }
  return pool;
}

const logRetry = (role: DatabaseRole) => (err: unknown) =>
  console.warn(`[postgres] connect failed for ${role} (${(err as Error).message}); retrying once`);

/** Pool for DCL statements (CREATE USER, GRANT, DROP USER) and system catalog inspection. */
export function getAdminDclPool(): Pool {
  return getPostgresPool('DEFAULT');
}

/** Checks a client out of the pool; a failed connect is retried once (nothing has been sent yet). */
export async function connectClient(role: DatabaseRole): Promise<PoolClient> {
  return withConnectRetry(() => getPostgresPool(role).connect(), { connectOnly: true, onRetry: logRetry(role) });
}

export async function query<T extends QueryResultRow = any>(
  text: string,
  params?: any[],
  role: DatabaseRole = 'DEFAULT'
): Promise<QueryResult<T>> {
  return withConnectRetry(() => getPostgresPool(role).query<T>(text, params), { onRetry: logRetry(role) });
}

/**
 * Runs `work` inside BEGIN ... ROLLBACK on a dedicated connection. Used by the
 * DBMS Studio demos that must show a constraint/trigger in action without ever
 * leaving a row behind. The callback's return value is passed through.
 */
export async function withRollback<T>(
  role: DatabaseRole,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await connectClient(role);
  try {
    await client.query('BEGIN');
    return await work(client);
  } finally {
    try {
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  }
}

export async function closePostgresPool(): Promise<void> {
  for (const role of Object.keys(pools) as DatabaseRole[]) {
    await pools[role]?.end();
    delete pools[role];
  }
}
