import { NextRequest, NextResponse } from 'next/server';
import { getPatientById, getActivePrescriptions, updatePatient, deletePatient } from '@/lib/postgres/patient-service';
import { requireRole } from '@/lib/auth/session';
import { parseBody, toErrorResponse, errorResponse } from '@/lib/api/respond';
import { updatePatientSchema, parseIdParam } from '@/lib/validation/schemas';
import { blockForDemoAdmin, SHARED_DEMO_REASON } from '@/lib/demo/admin-guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);
    const patientId = parseIdParam((await params).id);
    if (patientId === null) return errorResponse('Invalid patient ID format.', 400);

    const patient = await getPatientById(patientId);
    if (!patient) return errorResponse(`Patient with ID ${patientId} not found.`, 404);

    const activePrescriptions = await getActivePrescriptions(patientId);
    return NextResponse.json({
      success: true,
      data: {
        patient,
        active_prescriptions: activePrescriptions,
        active_medication_count: activePrescriptions.length,
      },
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PUT(request: NextRequest, { params }: Ctx) {
  try {
    const session = await requireRole(request, ['DOCTOR', 'ADMIN']);
    const patientId = parseIdParam((await params).id);
    if (patientId === null) return errorResponse('Invalid patient ID format.', 400);

    const input = await parseBody(request, updatePatientSchema);
    const updated = await updatePatient(patientId, input, session.role);
    if (!updated) return errorResponse(`Patient #${patientId} not found.`, 404);

    return NextResponse.json({
      success: true,
      data: updated,
      message: `Patient #${patientId} demographics updated in PostgreSQL.`,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  try {
    // Deleting a patient cascades across child tables, so it is ADMIN-only
    // here and in PostgreSQL (role_doctor has no DELETE grant on patients).
    const session = await requireRole(request, ['ADMIN']);
    const patientId = parseIdParam((await params).id);
    if (patientId === null) return errorResponse('Invalid patient ID format.', 400);
    await blockForDemoAdmin(session, {
      action: 'delete a patient',
      explanation: SHARED_DEMO_REASON + 'Deleting a patient cascades to their prescriptions, assessments and findings, which other visitors may be looking at.',
      wouldRun: [`DELETE FROM patients WHERE patient_id = ${patientId};  -- ON DELETE CASCADE removes prescriptions, assessments and findings`],
    });

    const deleted = await deletePatient(patientId);
    if (!deleted) return errorResponse(`Patient #${patientId} not found or already deleted.`, 404);

    return NextResponse.json({
      success: true,
      message: `Patient #${patientId} deleted with foreign key CASCADE to prescriptions and assessments.`,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
