import { NextRequest, NextResponse } from 'next/server';
import { orchestrateRiskAssessment } from '@/lib/risk-analysis/orchestrator';
import { requireRole } from '@/lib/auth/session';
import { parseBody, toErrorResponse, errorResponse } from '@/lib/api/respond';
import { analyzeRiskSchema, parseIdParam } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireRole(request, ['DOCTOR', 'ADMIN']);
    const patientId = parseIdParam((await params).id);
    if (patientId === null) return errorResponse('Invalid patient ID specified.', 400);

    const { maxHopDepth = 3, notes } = await parseBody(request, analyzeRiskSchema);

    // The author of the assessment is always the authenticated user, never a
    // value from the request body (prevents impersonation in the audit trail).
    const result = await orchestrateRiskAssessment(
      patientId,
      session.username,
      notes || 'Routine polypharmacy multi-hop evaluation',
      maxHopDepth
    );
    const t = result.timings;
    return NextResponse.json(
      { success: true, data: result },
      t ? { headers: { 'Server-Timing': `postgres;dur=${t.postgresMs}, neo4j;dur=${t.neo4jMs}, total;dur=${t.totalMs}` } } : undefined
    );
  } catch (error) {
    if (error instanceof Error && error.name === 'PatientNotFoundError') {
      return errorResponse(error.message, 404);
    }
    return toErrorResponse(error);
  }
}
