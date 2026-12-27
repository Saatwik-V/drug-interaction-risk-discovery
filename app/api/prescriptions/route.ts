import { NextRequest, NextResponse } from 'next/server';
import {
  getAllDrugs,
  createPrescription,
  updatePrescriptionDosage,
  discontinuePrescription,
  deletePrescription,
  PrescriptionCapacityError,
} from '@/lib/postgres/prescription-service';
import { demoSettings, demoLimitError } from '@/lib/demo/demo-mode';
import { requireRole } from '@/lib/auth/session';
import { ApiError } from '@/lib/api/errors';
import { parseBody, toErrorResponse, errorResponse } from '@/lib/api/respond';
import { createPrescriptionSchema, updatePrescriptionSchema, parseIdParam } from '@/lib/validation/schemas';
import { blockForDemoAdmin, SHARED_DEMO_REASON } from '@/lib/demo/admin-guard';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);
    const drugs = await getAllDrugs();
    return NextResponse.json({ success: true, data: drugs, count: drugs.length });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireRole(request, ['DOCTOR', 'ADMIN']);
    const input = await parseBody(request, createPrescriptionSchema);

    const demo = demoSettings();
    try {
      const prescription = await createPrescription(
        { ...input, prescribedBy: user.username },
        demo?.maxPrescriptionsPerPatient
      );
      return NextResponse.json(
        { success: true, data: prescription, message: 'Prescription successfully recorded in PostgreSQL.' },
        { status: 201 }
      );
    } catch (err) {
      // Friendly, safe messages for the constraint violations a user can actually cause.
      if (err instanceof PrescriptionCapacityError && demo) throw demoLimitError('prescriptions', demo);
      const constraint = (err as { constraint?: string }).constraint;
      if (constraint === 'uq_patient_drug_active') {
        throw new ApiError(
          'This patient already has an active prescription for that drug. Discontinue the existing one first, or edit its dosage.',
          409
        );
      }
      if (constraint === 'fk_prescription_patient') throw new ApiError('That patient does not exist.', 404);
      if (constraint === 'fk_prescription_drug') throw new ApiError('That drug does not exist in the catalog.', 404);
      throw err;
    }
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);
    const input = await parseBody(request, updatePrescriptionSchema);

    if (input.action === 'DISCONTINUE') {
      const ok = await discontinuePrescription(input.prescriptionId);
      if (!ok) return errorResponse(`Prescription #${input.prescriptionId} not found.`, 404);
      return NextResponse.json({ success: true, message: `Prescription #${input.prescriptionId} discontinued in PostgreSQL.` });
    }

    const updated = await updatePrescriptionDosage(input.prescriptionId, input.dosage!, input.frequency);
    if (!updated) return errorResponse(`Prescription #${input.prescriptionId} not found.`, 404);
    return NextResponse.json({
      success: true,
      data: updated,
      message: `Prescription #${input.prescriptionId} dosage updated in PostgreSQL.`,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await requireRole(request, ['ADMIN']);
    const prescriptionId = parseIdParam(new URL(request.url).searchParams.get('prescription_id') || '');
    if (prescriptionId === null) return errorResponse('Invalid or missing prescription_id.', 400);
    await blockForDemoAdmin(session, {
      action: 'hard-delete a prescription',
      explanation: SHARED_DEMO_REASON + 'A real administrator can remove a prescription row entirely (doctors can only discontinue or remove their own).',
      wouldRun: [`DELETE FROM prescriptions WHERE prescription_id = ${prescriptionId};`],
    });

    const ok = await deletePrescription(prescriptionId);
    if (!ok) return errorResponse(`Prescription #${prescriptionId} not found.`, 404);
    return NextResponse.json({ success: true, message: `Prescription #${prescriptionId} hard-deleted from PostgreSQL.` });
  } catch (error) {
    return toErrorResponse(error);
  }
}
