import { NextRequest, NextResponse } from 'next/server';
import { withRollback } from '@/lib/postgres/client';
import { requireRole } from '@/lib/auth/session';
import { toErrorResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

/**
 * DBMS Studio: BEFORE-trigger demo (trg_prescriptions_stamp_end_date).
 *
 * Inside a transaction that is always rolled back, this creates a throw-away
 * patient and prescription, then runs
 *     UPDATE prescriptions SET status = 'DISCONTINUED'
 * WITHOUT setting end_date. The BEFORE UPDATE trigger fills end_date in before
 * the row is written, and we return the row as it was before and after.
 * It runs as the DOCTOR role to show that triggers run for ordinary users too.
 */
export async function POST(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);

    const updateSql = `UPDATE prescriptions SET status = 'DISCONTINUED' WHERE prescription_id = $1 RETURNING status, end_date::TEXT;`;

    const result = await withRollback('DOCTOR', async (client) => {
      const patient = await client.query(
        `INSERT INTO patients (mrn, full_name, gender, date_of_birth, is_synthetic)
         VALUES ('BEFORE-TRG-' || floor(random()*100000)::int, 'Before Trigger Demo', 'Other', '1990-01-01', TRUE)
         RETURNING patient_id;`
      );
      const rx = await client.query(
        `INSERT INTO prescriptions (patient_id, drug_id, dosage, frequency, status, prescribed_by, start_date)
         VALUES ($1, 8, '10mg', 'Once daily', 'ACTIVE', 'dbms_studio_demo', CURRENT_DATE)
         RETURNING prescription_id, status, end_date::TEXT;`,
        [patient.rows[0].patient_id]
      );
      const before = rx.rows[0];
      const after = await client.query(updateSql, [before.prescription_id]);
      return { before: { status: before.status, end_date: before.end_date }, after: after.rows[0] };
    });

    return NextResponse.json({
      success: true,
      triggerFired: 'trg_prescriptions_stamp_end_date',
      functionExecuted: 'fn_prescription_stamp_end_date()',
      timing: 'BEFORE UPDATE OF status, FOR EACH ROW',
      sqlExecuted: updateSql.replace('$1', '<prescription_id>'),
      before: result.before,
      after: result.after,
      rolledBack: true,
      summary:
        'The UPDATE only changed status. The BEFORE trigger edited the row in flight and filled in end_date. ' +
        'The whole demo ran in a transaction that was rolled back, so no data was kept.',
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
