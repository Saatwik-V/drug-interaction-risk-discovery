import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/session';
import { removePrescriptionAsDoctor } from '@/lib/postgres/prescription-service';
import { errorResponse, toErrorResponse } from '@/lib/api/respond';
import { parseIdParam } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/**
 * DELETE /api/prescriptions/[id]: a doctor removes a prescription on their own patient (one they prescribed, or a
 * patient on their panel). Another doctor's patient is 403, an unknown id is 404. The removal is written to the
 * audit trail. The administrator's hard delete stays on DELETE /api/prescriptions?prescription_id=.
 */
export async function DELETE(request: NextRequest, { params }: Ctx) {
  try {
    const session = await requireRole(request, ['DOCTOR']);
    const id = parseIdParam((await params).id);
    if (id === null) return errorResponse('Invalid prescription ID format.', 400);
    const result = await removePrescriptionAsDoctor(id, session.username);
    if (result.outcome === 'not_found') return errorResponse(`Prescription #${id} not found.`, 404);
    if (result.outcome === 'forbidden') return errorResponse('You can only remove prescriptions for your own patients.', 403);
    return NextResponse.json({
      success: true,
      removal: result.outcome,
      message:
        result.outcome === 'deleted'
          ? `Prescription #${id} removed.`
          : `Prescription #${id} was discontinued (this database does not allow doctors to delete rows yet).`,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
