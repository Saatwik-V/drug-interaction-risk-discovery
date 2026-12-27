import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/session';
import { searchDrugs, parseDrugSearchParams } from '@/lib/postgres/drug-search';
import { errorResponse, toErrorResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

/**
 * GET /api/drugs?q=<text>&limit=<1..25> (login required). Prefix matches first, then substring matches,
 * case-insensitive. `interactionCount` is the number of documented interactions the drug has.
 */
export async function GET(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);
    const parsed = parseDrugSearchParams(new URL(request.url).searchParams);
    if (!parsed.ok) return errorResponse(parsed.error, 400);
    const drugs = await searchDrugs(parsed.q, parsed.limit);
    return NextResponse.json({ success: true, data: { drugs } });
  } catch (error) {
    return toErrorResponse(error);
  }
}
