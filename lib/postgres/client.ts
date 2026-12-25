import { Pool, QueryResult, QueryResultRow } from 'pg';
import { getPostgresUrl, type DbRole } from '../config/env';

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
 */
export type DatabaseRole = DbRole;

const pools: Partial<Record<DatabaseRole, Pool>> = {};

export function getPostgresPool(role: DatabaseRole = 'DEFAULT'): Pool {
  let pool = pools[role];
  if (!pool) {
    pool = new Pool({
      connectionString: getPostgresUrl(role),
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
    pool.on('error', (err) => {
      // Never log the connection string; the error object does not contain it.
      console.error(`Unexpected error on idle PostgreSQL client (${role}):`, err.message);
    });
    pools[role] = pool;
  }
  return pool;
}

/** Pool for DCL statements (CREATE USER, GRANT, DROP USER) and system catalog inspection. */
export function getAdminDclPool(): Pool {
  return getPostgresPool('DEFAULT');
}

export async function query<T extends QueryResultRow = any>(
  text: string,
  params?: any[],
  role: DatabaseRole = 'DEFAULT'
): Promise<QueryResult<T>> {
  return getPostgresPool(role).query<T>(text, params);
}

/**
 * Runs `work` inside BEGIN ... ROLLBACK on a dedicated connection. Used by the
 * DBMS Studio demos that must show a constraint/trigger in action without ever
 * leaving a row behind. The callback's return value is passed through.
 */
export async function withRollback<T>(
  role: DatabaseRole,
  work: (client: import('pg').PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPostgresPool(role).connect();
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
