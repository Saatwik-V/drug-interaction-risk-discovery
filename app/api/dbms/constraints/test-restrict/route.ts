import { NextRequest, NextResponse } from 'next/server';
import { query, withRollback } from '@/lib/postgres/client';
import { requireRole } from '@/lib/auth/session';
import { toErrorResponse, errorResponse } from '@/lib/api/respond';
import { parseIdParam } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);
    // Drugs that are referenced by prescriptions: these are the ones ON DELETE RESTRICT protects.
    const res = await query(
      `SELECT d.drug_id, d.canonical_name, count(pr.prescription_id) AS active_prescriptions
       FROM drugs d
       JOIN prescriptions pr ON pr.drug_id = d.drug_id
       GROUP BY d.drug_id, d.canonical_name
       ORDER BY d.drug_id ASC;`,
      [],
      'DOCTOR'
    );
    return NextResponse.json({ success: true, referencedDrugs: res.rows });
  } catch (error) {
    return toErrorResponse(error);
  }
}

/**
 * DBMS Studio: ON DELETE RESTRICT demo.
 * Tries to delete a drug that other rows point to. The statement runs inside a
 * transaction that is always rolled back, so a drug can never really be deleted
 * through this endpoint, even one that is not referenced.
 */
export async function DELETE(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);
    const drugId = parseIdParam(new URL(request.url).searchParams.get('drug_id') || '1');
    if (drugId === null) return errorResponse('Invalid drug_id.', 400);

    const startTime = Date.now();
    const outcome = await withRollback('ADMIN', async (client) => {
      try {
        await client.query('DELETE FROM drugs WHERE drug_id = $1;', [drugId]);
        return { enforced: false as const };
      } catch (dbError: any) {
        return {
          enforced: true as const,
          code: dbError.code as string,
          detail: dbError.detail as string | undefined,
          message: dbError.message as string,
          table: dbError.table as string | undefined,
          constraint: dbError.constraint as string | undefined,
        };
      }
    });
    const executionMs = Date.now() - startTime;

    if (!outcome.enforced) {
      return NextResponse.json({
        success: false,
        message: 'That drug is not referenced by any row, so RESTRICT had nothing to block. The delete was rolled back. Pick a drug that appears in the list.',
      });
    }
    return NextResponse.json({
      success: true,
      enforced: true,
      constraintType: 'ON DELETE RESTRICT',
      errorCode: outcome.code,
      errorDetail: outcome.detail,
      errorMessage: outcome.message,
      table: outcome.table,
      constraint: outcome.constraint,
      executionMs,
      demonstrationSummary:
        `PostgreSQL rejected the deletion with SQLSTATE ${outcome.code}. ` +
        `Foreign key "${outcome.constraint}" on table "${outcome.table}" prevents orphan rows.`,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
