import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/postgres/client';
import { runCypher } from '@/lib/neo4j/client';
import { getSessionFromRequest } from '@/lib/auth/session';
import { deepHealth, timed, type DeepHealth } from '@/lib/system/health';

export const dynamic = 'force-dynamic';

// The deep check wakes sleeping databases, and this route is public, so the answer is
// reused for a few seconds per server instance instead of querying on every request.
const DEEP_CACHE_MS = 10_000;
let deepCache: { at: number; value: DeepHealth } | null = null;

/**
 * Health check.
 *   GET /api/system/health          up/down for each database. Anonymous callers (uptime monitors,
 *                                   the landing page) get status only; signed-in users also see latencies.
 *   GET /api/system/health?deep=1   checks all three PostgreSQL identities and the graph, with
 *                                   latency and counts for everyone. HTTP 200 unless PostgreSQL is
 *                                   down (503); a down graph database is reported as "degraded" with
 *                                   HTTP 200, because the app still serves its relational features.
 * No ports, hostnames, credentials, error text or stack traces in either form.
 */
export async function GET(request: NextRequest) {
  if (new URL(request.url).searchParams.get('deep') === '1') {
    const now = Date.now();
    if (!deepCache || now - deepCache.at > DEEP_CACHE_MS) {
      deepCache = { at: now, value: await deepHealth() };
    }
    const body = deepCache.value;
    return NextResponse.json(body, {
      status: body.services.postgres.status === 'healthy' ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const [pg, neo] = await Promise.all([
    timed('postgres', async () => {
      await query('SELECT 1;', [], 'DOCTOR');
    }),
    timed('neo4j', async () => {
      await runCypher('RETURN 1 AS ping;');
    }),
  ]);
  const signedIn = (await getSessionFromRequest(request)) !== null;
  const strip = (s: { status: string; latencyMs: number }) => (signedIn ? { status: s.status, latencyMs: s.latencyMs } : { status: s.status });

  return NextResponse.json({
    status: pg.status === 'healthy' && neo.status === 'healthy' ? 'operational' : 'degraded',
    services: { postgres: strip(pg), neo4j: strip(neo) },
    timestamp: new Date().toISOString(),
  });
}
