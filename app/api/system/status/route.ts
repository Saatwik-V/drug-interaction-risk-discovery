import { NextRequest, NextResponse } from 'next/server';
import { getStatus, statusLimiter } from '@/lib/system/status';

export const dynamic = 'force-dynamic';

// Public endpoint that can wake sleeping databases: answers are cached for 15 s per instance and each client
// address gets 60 requests a minute (statusLimiter). A recruiter refreshing the page is nowhere near that.

function clientIp(request: NextRequest): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

/**
 * GET /api/system/status (public): is the deployment really up, where does it run, what do the databases hold.
 * Always answers 200 with the state of each service (a paused graph database is "down" with a note, never a 500).
 * No secrets: counts, latencies, provider and region labels only.
 */
export async function GET(request: NextRequest) {
  const decision = statusLimiter.check(clientIp(request));
  if (!decision.allowed) {
    return NextResponse.json(
      { success: false, error: 'Too many status requests. Please wait a moment.', retryAfterSeconds: decision.retryAfterSeconds },
      { status: 429, headers: { 'Retry-After': String(decision.retryAfterSeconds), 'Cache-Control': 'no-store' } }
    );
  }
  try {
    const status = await getStatus();
    return NextResponse.json(status, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[status] unexpected failure:', (error as Error).message);
    return NextResponse.json(
      { overall: 'down', checkedAt: new Date().toISOString(), app: { demoMode: false }, services: [], note: 'The status check itself failed.' },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
