/**
 * Health probes shared by /api/system/health. Nothing here returns a hostname, a connection
 * string, an SQL error text or a stack trace: failures are logged on the server and the
 * caller only sees "down".
 */
import { query } from '../postgres/client';
import { getGraphCounts } from '../neo4j/graph-service';
import { GraphUnavailableError } from '../neo4j/errors';

export interface ProbeResult {
  status: 'healthy' | 'down';
  latencyMs: number;
  /** Row or node counts, to show the bootstrap ran. Not secret. */
  detail?: Record<string, number>;
  /** Short, safe, human-readable hint. */
  hint?: string;
}

export function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export async function timed(
  label: string,
  probe: () => Promise<Record<string, number> | void>,
  timeoutMs = 15_000
): Promise<ProbeResult> {
  const start = Date.now();
  try {
    const detail = await withTimeout(probe(), timeoutMs, label);
    return { status: 'healthy', latencyMs: Date.now() - start, ...(detail ? { detail } : {}) };
  } catch (err) {
    // Details stay in the server log; the response only says "down".
    console.error(`[health] ${label} probe failed:`, (err as Error).message);
    const hint = err instanceof GraphUnavailableError ? 'The graph database is unreachable: it may be paused or waking up.' : undefined;
    return { status: 'down', latencyMs: 0, ...(hint ? { hint } : {}) };
  }
}

export interface DeepHealth {
  status: 'operational' | 'degraded' | 'down';
  deep: true;
  services: {
    postgres: ProbeResult & { identities: { doctor: ProbeResult['status']; admin: ProbeResult['status']; owner: ProbeResult['status'] } };
    neo4j: ProbeResult;
  };
  timestamp: string;
}

/**
 * Deep check: all three PostgreSQL identities (so a wrongly pasted password shows up here and not
 * at the first login), the seeded drug table, and the graph with its node/edge counts.
 * HTTP status is decided by the caller: 200 unless PostgreSQL is down.
 */
export async function deepHealth(): Promise<DeepHealth> {
  const [doctor, admin, owner, neo] = await Promise.all([
    timed('postgres(doctor)', async () => {
      const res = await query<{ n: number }>('SELECT count(*)::int AS n FROM drugs;', [], 'DOCTOR');
      return { drugs: res.rows[0].n };
    }),
    timed('postgres(admin)', async () => {
      await query('SELECT 1;', [], 'ADMIN');
    }),
    timed('postgres(owner)', async () => {
      await query('SELECT 1;', [], 'DEFAULT');
    }),
    timed('neo4j', async () => getGraphCounts(), 12_000),
  ]);

  const pgHealthy = doctor.status === 'healthy' && admin.status === 'healthy' && owner.status === 'healthy';
  const pg = {
    status: pgHealthy ? ('healthy' as const) : ('down' as const),
    latencyMs: Math.max(doctor.latencyMs, admin.latencyMs, owner.latencyMs),
    ...(doctor.detail ? { detail: doctor.detail } : {}),
    identities: { doctor: doctor.status, admin: admin.status, owner: owner.status },
  };
  return {
    status: !pgHealthy ? 'down' : neo.status === 'healthy' ? 'operational' : 'degraded',
    deep: true,
    services: { postgres: pg, neo4j: neo },
    timestamp: new Date().toISOString(),
  };
}
