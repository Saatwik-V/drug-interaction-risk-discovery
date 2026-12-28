/**
 * The public status report behind GET /api/system/status (and the /status page): is the app, PostgreSQL and
 * Neo4j really up, where do they run, what is in them, and is the CI on main green? Everything here is safe to
 * show anyone: counts, latencies, provider and region labels. Never a host name, id, user, password or error text.
 */
import { query } from '../postgres/client';
import { getGraphStats, type GraphStats } from '../neo4j/graph-service';
import { GraphUnavailableError } from '../neo4j/errors';
import { ConfigError, getPostgresUrl, getNeo4jConfig, isDemoMode } from '../config/env';
import { withTimeout } from './health';
import { getCiStatus, REPO_URL, type CiStatus } from './ci-status';
import { neo4jLocation, postgresLocation, vercelRegionLabel } from './locations';
import { RateLimiter } from '../security/rate-limit';
import type { ServiceStatus, SystemStatusResponse } from '../contracts/v2';

export const STATUS_CACHE_MS = 15_000;
export const PG_PROBE_TIMEOUT_MS = 8_000;
export const NEO_PROBE_TIMEOUT_MS = 10_000;
/** Above this a working database is reported as degraded: a free-tier database waking from idle looks like this. */
export const SLOW_MS = 4_000;

export interface PgCounts { drugs: number; pairs: number; patients: number; prescriptions: number }

export interface StatusDeps {
  now: () => number;
  env: Record<string, string | undefined>;
  pgCounts: () => Promise<PgCounts>;
  graphStats: () => Promise<GraphStats>;
  ci: () => Promise<CiStatus>;
  pgLocation: () => string | undefined;
  neoLocation: () => string | undefined;
}

export const defaultDeps = (): StatusDeps => ({
  now: () => Date.now(),
  // RX_BUILT_AT is replaced at build time (next.config.js), which only works for the literal expression.
  env: { ...process.env, RX_BUILT_AT: process.env.RX_BUILT_AT },
  pgCounts: async () => {
    const res = await query<Record<keyof PgCounts, number>>(
      `SELECT (SELECT count(*) FROM drugs)::int AS drugs, (SELECT count(*) FROM ddi_pairs)::int AS pairs,
              (SELECT count(*) FROM patients)::int AS patients, (SELECT count(*) FROM prescriptions)::int AS prescriptions;`,
      [],
      'DOCTOR'
    );
    return res.rows[0];
  },
  graphStats: () => getGraphStats(),
  ci: () => getCiStatus(),
  pgLocation: () => {
    try { return postgresLocation(getPostgresUrl('DOCTOR')); } catch { return undefined; }
  },
  neoLocation: () => {
    try { return neo4jLocation(getNeo4jConfig().uri); } catch { return undefined; }
  },
});

async function probe<T>(label: string, work: () => Promise<T>, timeoutMs: number): Promise<{ ok: true; value: T; ms: number } | { ok: false; error: unknown; ms: number }> {
  const start = Date.now();
  try {
    const value = await withTimeout(work(), timeoutMs, label);
    return { ok: true, value, ms: Date.now() - start };
  } catch (error) {
    // The detail stays in the server log; the response only carries a plain-language note.
    console.error(`[status] ${label} probe failed:`, (error as Error).message);
    return { ok: false, error, ms: Date.now() - start };
  }
}

export function commitUrlFor(sha: string | undefined): string | undefined {
  return sha && /^[0-9a-f]{7,40}$/i.test(sha) ? `${REPO_URL}/commit/${sha}` : undefined;
}

export async function buildStatus(deps: StatusDeps = defaultDeps()): Promise<SystemStatusResponse> {
  const env = deps.env;
  const [pg, neo, ci] = await Promise.all([
    probe('postgres', deps.pgCounts, PG_PROBE_TIMEOUT_MS),
    probe('neo4j', deps.graphStats, NEO_PROBE_TIMEOUT_MS),
    deps.ci().catch((): CiStatus => ({ state: 'unknown' })),
  ]);

  const app: ServiceStatus = { name: 'Application (Vercel)', state: 'healthy', detail: { demoMode: isDemoMode(env) ? 'on' : 'off' } };
  const region = vercelRegionLabel(env.VERCEL_REGION);
  if (env.VERCEL_REGION) app.location = region ? `Vercel, ${region} (${env.VERCEL_REGION})` : `Vercel (${env.VERCEL_REGION})`;
  else if (env.VERCEL) app.location = 'Vercel';

  const pgService: ServiceStatus = { name: 'PostgreSQL (Neon)', state: 'healthy' };
  const pgLoc = deps.pgLocation();
  if (pgLoc) pgService.location = pgLoc;
  if (pg.ok) {
    pgService.latencyMs = pg.ms;
    pgService.detail = { ...pg.value };
    if (pg.ms > SLOW_MS) {
      pgService.state = 'degraded';
      pgService.note = 'PostgreSQL answered slowly. A free database that has been idle takes a few seconds to wake up; the next check is usually fast.';
    }
  } else if (pg.error instanceof ConfigError) {
    pgService.state = 'unconfigured';
    pgService.note = 'No PostgreSQL connection is configured for this deployment.';
  } else {
    pgService.state = 'down';
    pgService.note = 'PostgreSQL did not answer. A free database that has been idle can take several seconds to wake up, so try again shortly.';
  }

  const neoService: ServiceStatus = { name: 'Neo4j (Aura)', state: 'healthy' };
  const neoLoc = deps.neoLocation();
  if (neoLoc) neoService.location = neoLoc;
  if (neo.ok) {
    neoService.latencyMs = neo.ms;
    neoService.detail = { drugs: neo.value.drugs, interactions: neo.value.edges, enzymesAndTransporters: neo.value.targets, drugEnzymeRoles: neo.value.roles };
    if (neo.value.drugs === 0) {
      neoService.state = 'degraded';
      neoService.note = 'The graph is reachable but empty: it has not been loaded yet. Run the bootstrap script to load it.';
    } else if (neo.ms > SLOW_MS) {
      neoService.state = 'degraded';
      neoService.note = 'The graph database answered slowly, usually because a free instance was idle.';
    } else if (neo.value.targets === 0) {
      neoService.note = 'This graph still holds the original small seed (no enzyme or transporter data). Reseed to load the full dataset.';
    }
  } else if (neo.error instanceof ConfigError) {
    neoService.state = 'unconfigured';
    neoService.note = 'No Neo4j connection is configured for this deployment.';
  } else if (neo.error instanceof GraphUnavailableError || /timed out/i.test((neo.error as Error)?.message ?? '')) {
    neoService.state = 'down';
    neoService.note = 'The graph database is not reachable. Neo4j Aura Free pauses an instance after a few days without use; the app still works, with direct (pairwise) interactions only, until it is resumed.';
  } else {
    neoService.state = 'down';
    neoService.note = 'The graph database returned an error. Direct (pairwise) interactions still work; multi-hop analysis is unavailable until it recovers.';
  }

  const overall: SystemStatusResponse['overall'] =
    pgService.state === 'down' || pgService.state === 'unconfigured'
      ? 'down'
      : pgService.state === 'healthy' && neoService.state === 'healthy'
        ? 'operational'
        : 'degraded';

  const sha = env.VERCEL_GIT_COMMIT_SHA?.trim();
  return {
    overall,
    checkedAt: new Date(deps.now()).toISOString(),
    app: {
      ...(sha ? { commit: sha.slice(0, 7) } : {}),
      ...(commitUrlFor(sha) ? { commitUrl: commitUrlFor(sha)! } : {}),
      ...(env.VERCEL_GIT_COMMIT_REF ? { branch: env.VERCEL_GIT_COMMIT_REF } : {}),
      ...(env.VERCEL_REGION ? { region: env.VERCEL_REGION } : {}),
      ...(region ? { regionLabel: region } : {}),
      ...(env.VERCEL_ENV ? { environment: env.VERCEL_ENV } : {}),
      demoMode: isDemoMode(env),
      ...(env.RX_BUILT_AT ? { builtAt: env.RX_BUILT_AT } : {}),
      repoUrl: REPO_URL,
    },
    services: [app, pgService, neoService],
    ci,
  };
}

let cache: { at: number; value: SystemStatusResponse } | null = null;
let inflight: Promise<SystemStatusResponse> | null = null;

export function resetStatusCache(): void {
  cache = null;
  inflight = null;
}

/** Cached for STATUS_CACHE_MS per server instance, and concurrent callers share one probe. */
export async function getStatus(deps: StatusDeps = defaultDeps()): Promise<SystemStatusResponse> {
  const now = deps.now();
  if (cache && now - cache.at < STATUS_CACHE_MS) return cache.value;
  if (!inflight) {
    inflight = buildStatus(deps)
      .then((value) => {
        cache = { at: deps.now(), value };
        return value;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** 60 status requests a minute per client address. */
export const statusLimiter = new RateLimiter(60, 60_000);
