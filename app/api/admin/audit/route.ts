import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/session';
import { listAudit } from '@/lib/postgres/audit-service';
import { errorResponse, toErrorResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

/** GET /api/admin/audit?limit=<1..200> (ADMIN, read-only): the append-only audit trail, newest first. */
export async function GET(request: NextRequest) {
  try {
    await requireRole(request, ['ADMIN']);
    const raw = new URL(request.url).searchParams.get('limit');
    if (raw !== null && (!/^\d{1,4}$/.test(raw) || Number(raw) < 1)) return errorResponse('limit must be a whole number from 1 to 200.', 400);
    const { available, entries } = await listAudit(raw === null ? 50 : Number(raw));
    return NextResponse.json({
      success: true,
      data: { available, entries },
      ...(available ? {} : { note: 'This database has no audit trail yet (it was seeded before the audit table existed). Reseed to enable it.' }),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
