import { NextRequest, NextResponse } from 'next/server';
import { getAllPatients, createPatient, deletePatientByName, PatientCapacityError } from '@/lib/postgres/patient-service';
import { demoSettings, demoLimitError } from '@/lib/demo/demo-mode';
import { requireRole } from '@/lib/auth/session';
import { parseBody, toErrorResponse, errorResponse } from '@/lib/api/respond';
import { createPatientSchema } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);
    const patients = await getAllPatients();
    return NextResponse.json({ success: true, data: patients, count: patients.length });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireRole(request, ['DOCTOR', 'ADMIN']);
    const input = await parseBody(request, createPatientSchema);

    // Writes through the pool that matches the caller's session role
    // (app_doctor_user / app_admin_user) so PostgreSQL's own privileges apply too.
    // Public demo: a cap on the total number of patients, checked inside the INSERT itself.
    const demo = demoSettings();
    let patient;
    try {
      patient = await createPatient(input, session.role, demo?.maxPatients);
    } catch (err) {
      if (err instanceof PatientCapacityError && demo) throw demoLimitError('patients', demo);
      throw err;
    }

    return NextResponse.json(
      { success: true, data: patient, message: 'Synthetic patient record created in PostgreSQL.' },
      { status: 201 }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await requireRole(request, ['ADMIN']);
    const fullName = new URL(request.url).searchParams.get('full_name')?.trim();
    if (!fullName || fullName.length > 255) {
      return errorResponse('Missing or invalid full_name parameter.', 400);
    }
    const deleted = await deletePatientByName(fullName);
    if (!deleted) return errorResponse('Patient not found or already deleted.', 404);
    return NextResponse.json({
      success: true,
      message: `Patient "${fullName}" deleted with foreign key CASCADE to prescriptions and assessments.`,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
