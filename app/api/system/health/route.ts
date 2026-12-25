import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/postgres/client';
import { runCypher } from '@/lib/neo4j/client';
import { getSessionFromRequest } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

async function timed(probe: () => Promise<unknown>) {
  const start = Date.now();
  try {
    await probe();
    return { status: 'healthy' as const, latencyMs: Date.now() - start };
  } catch (err) {
    // Details stay in the server log; the response only says "down".
    console.error('[health] probe failed:', (err as Error).message);
    return { status: 'down' as const, latencyMs: 0 };
  }
}

/**
 * Health check. Anonymous callers (uptime monitors, the landing page) get up/down
 * only. Signed-in users also see latencies. No ports, hostnames or error text.
 */
export async function GET(request: NextRequest) {
  const [pg, neo] = await Promise.all([
    timed(() => query('SELECT 1;', [], 'DOCTOR')),
    timed(() => runCypher('RETURN 1 AS ping;')),
  ]);
  const signedIn = (await getSessionFromRequest(request)) !== null;
  const strip = (s: { status: string; latencyMs: number }) => (signedIn ? s : { status: s.status });

  return NextResponse.json({
    status: pg.status === 'healthy' && neo.status === 'healthy' ? 'operational' : 'degraded',
    services: { postgres: strip(pg), neo4j: strip(neo) },
    timestamp: new Date().toISOString(),
  });
}
