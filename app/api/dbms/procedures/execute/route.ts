import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/postgres/client';
import { requireRole } from '@/lib/auth/session';
import { parseBody, toErrorResponse, errorResponse } from '@/lib/api/respond';
import { procedureSchema } from '@/lib/validation/schemas';
import { demoSettings, demoLimitError } from '@/lib/demo/demo-mode';
import { countAssessmentsForPatient } from '@/lib/postgres/patient-service';

export const dynamic = 'force-dynamic';

/**
 * DBMS Studio: calls the stored PL/pgSQL function fn_perform_patient_direct_screening
 * through the DOCTOR connection. The author recorded in the assessment is the
 * signed-in user, never a name from the request body.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await requireRole(request, ['DOCTOR', 'ADMIN']);
    const { patientName, patientId, notes } = await parseBody(request, procedureSchema);
    const auditNotes = notes || 'Direct screening run via DBMS Evaluation Studio';

    const lookup = patientName
      ? await query(`SELECT patient_id, full_name, mrn FROM patients WHERE LOWER(full_name) = LOWER($1);`, [patientName], 'DOCTOR')
      : await query(`SELECT patient_id, full_name, mrn FROM patients WHERE patient_id = $1;`, [patientId], 'DOCTOR');

    if (lookup.rows.length === 0) {
      return errorResponse('No patient with that name or id exists. Pick a patient from the list.', 404);
    }
    const patientRow = lookup.rows[0];

    // Public demo: this procedure SAVES an assessment, so it respects the per-patient cap.
    const demo = demoSettings();
    if (demo && (await countAssessmentsForPatient(patientRow.patient_id)) >= demo.maxAssessmentsPerPatient) {
      throw demoLimitError('assessments', demo);
    }

    const startTime = Date.now();
    const res = await query(
      `SELECT * FROM fn_perform_patient_direct_screening($1::VARCHAR, $2, $3);`,
      [patientRow.full_name, session.username, auditNotes],
      'DOCTOR'
    );
    const executionMs = Date.now() - startTime;

    return NextResponse.json({
      success: true,
      functionName: 'fn_perform_patient_direct_screening(p_patient_name, p_doctor_username, p_notes)',
      patientName: patientRow.full_name,
      patientId: patientRow.patient_id,
      mrn: patientRow.mrn,
      clinician: session.username,
      auditNotes,
      executionMs,
      rowsReturned: res.rows.length,
      data: res.rows,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
