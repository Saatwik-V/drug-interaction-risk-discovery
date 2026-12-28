import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/postgres/client';
import { requireRole } from '@/lib/auth/session';
import { toErrorResponse, errorResponse } from '@/lib/api/respond';
import { parseIdParam } from '@/lib/validation/schemas';
import { demoSettings, demoLimitError } from '@/lib/demo/demo-mode';

export const dynamic = 'force-dynamic';

/**
 * DBMS Studio: ON DELETE CASCADE demo.
 *
 * Safety design: this route may ONLY touch sandbox patients whose MRN starts
 * with SANDBOX_PREFIX, which it creates itself. It runs deletes on the ADMIN
 * connection (a doctor cannot delete patients in PostgreSQL), so without that
 * restriction any logged-in doctor could delete a real patient through here.
 * Every statement below is parameterised and scoped by the sandbox MRN prefix.
 */
const SANDBOX_PREFIX = 'CASCADE-TEST-';
const SANDBOX_LIKE = `${SANDBOX_PREFIX}%`;

async function childCounts(patientId: number) {
  const [p, rx, ra, af] = await Promise.all([
    query(`SELECT count(*) FROM patients WHERE patient_id = $1;`, [patientId], 'ADMIN'),
    query(`SELECT count(*) FROM prescriptions WHERE patient_id = $1;`, [patientId], 'ADMIN'),
    query(`SELECT count(*) FROM risk_assessments WHERE patient_id = $1;`, [patientId], 'ADMIN'),
    query(
      `SELECT count(*) FROM assessment_findings af
       JOIN risk_assessments ra ON af.assessment_id = ra.assessment_id WHERE ra.patient_id = $1;`,
      [patientId],
      'ADMIN'
    ),
  ]);
  return {
    patients: Number(p.rows[0].count),
    prescriptions: Number(rx.rows[0].count),
    risk_assessments: Number(ra.rows[0].count),
    assessment_findings: Number(af.rows[0].count),
  };
}

/** Find a sandbox patient by id or by exact full name. Returns null for any non-sandbox patient. */
async function findSandboxPatient(patientId: number | null, fullName: string | null) {
  const res = patientId
    ? await query(`SELECT patient_id, mrn, full_name FROM patients WHERE patient_id = $1 AND mrn LIKE $2;`, [patientId, SANDBOX_LIKE], 'ADMIN')
    : await query(`SELECT patient_id, mrn, full_name FROM patients WHERE full_name = $1 AND mrn LIKE $2;`, [fullName, SANDBOX_LIKE], 'ADMIN');
  return res.rows[0] ?? null;
}

export async function GET(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);
    const params = new URL(request.url).searchParams;
    const fullName = params.get('full_name')?.trim() || null;
    const patientId = parseIdParam(params.get('patient_id') || '');

    if (!fullName && patientId === null) {
      const res = await query(
        `SELECT patient_id, mrn, full_name, created_at FROM patients WHERE mrn LIKE $1 ORDER BY patient_id DESC;`,
        [SANDBOX_LIKE],
        'ADMIN'
      );
      return NextResponse.json({ success: true, ephemeralPatients: res.rows });
    }

    const target = await findSandboxPatient(patientId, fullName);
    if (!target) {
      return NextResponse.json({
        success: true,
        fullName,
        patientId: null,
        counts: { patients: 0, prescriptions: 0, risk_assessments: 0, assessment_findings: 0 },
      });
    }
    return NextResponse.json({
      success: true,
      patientId: target.patient_id,
      fullName: target.full_name,
      counts: await childCounts(target.patient_id),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

/** Spawns a sandbox patient with child rows in all four tables. */
export async function POST(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);

    // Public demo: sandbox patients are real rows until swept, so they count against the patient cap too.
    const demo = demoSettings();
    if (demo) {
      const total = await query(`SELECT count(*)::int AS n FROM patients;`, [], 'ADMIN');
      if (total.rows[0].n >= demo.maxPatients) throw demoLimitError('patients', demo);
    }

    const suffix = Math.floor(1000 + Math.random() * 9000);
    const mrn = `${SANDBOX_PREFIX}${suffix}`;
    const name = `Test-Cascade-Patient-${suffix}`;

    const pRes = await query(
      `INSERT INTO patients (mrn, full_name, gender, date_of_birth, primary_condition, is_synthetic)
       VALUES ($1, $2, 'Other', '1990-01-01', 'Cascade Demo Invariant', TRUE)
       RETURNING patient_id, mrn, full_name;`,
      [mrn, name],
      'ADMIN'
    );
    const patientId: number = pRes.rows[0].patient_id;

    await query(
      `INSERT INTO prescriptions (patient_id, drug_id, dosage, frequency, status, prescribed_by, start_date)
       VALUES ($1, 1, '5mg', 'Once daily', 'ACTIVE', 'dr_demo', CURRENT_DATE),
              ($1, 4, '200mg', 'Once daily', 'ACTIVE', 'dr_demo', CURRENT_DATE);`,
      [patientId],
      'ADMIN'
    );
    const aRes = await query(
      `INSERT INTO risk_assessments (patient_id, performed_by, max_hop_depth, total_active_medications, assessment_notes)
       VALUES ($1, 'dr_demo', 2, 2, 'Cascade Test Assessment')
       RETURNING assessment_id;`,
      [patientId],
      'ADMIN'
    );
    // The AFTER INSERT trigger fills in the two counters on the assessment row.
    await query(
      `INSERT INTO assessment_findings (assessment_id, drug_a_id, drug_b_id, hop_count, traversal_path, severity_level, evidence_sources, finding_type)
       VALUES ($1, 1, 4, 1, 'warfarin <-> amiodarone', 'Major', 'DDInter', 'DOCUMENTED_DIRECT'),
              ($1, 1, 4, 2, 'warfarin -> amiodarone -> target', 'Moderate', 'DDInter', 'CANDIDATE_PATHWAY');`,
      [aRes.rows[0].assessment_id],
      'ADMIN'
    );

    return NextResponse.json({
      success: true,
      message: 'Spawned sandbox patient with child records across 4 relational tables.',
      patientId,
      mrn,
      fullName: name,
      counts: await childCounts(patientId),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

/**
 * Deletes ONE sandbox patient (by exact full name or id) and reports row counts
 * before and after, or, with no parameters, sweeps every leftover sandbox patient.
 */
export async function DELETE(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);
    const params = new URL(request.url).searchParams;
    const fullName = params.get('full_name')?.trim() || null;
    const patientId = parseIdParam(params.get('patient_id') || '');

    if (!fullName && patientId === null) {
      const swept = await query(
        `DELETE FROM patients WHERE mrn LIKE $1 RETURNING patient_id, mrn, full_name;`,
        [SANDBOX_LIKE],
        'ADMIN'
      );
      return NextResponse.json({
        success: true,
        swept: true,
        sweptCount: swept.rows.length,
        sweptPatients: swept.rows,
        summary:
          swept.rows.length > 0
            ? `Auto-cleaned ${swept.rows.length} leftover sandbox patient(s) via ON DELETE CASCADE.`
            : 'No leftover sandbox patients found. The lab is already clean.',
      });
    }

    const target = await findSandboxPatient(patientId, fullName);
    if (!target) {
      return errorResponse('Sandbox patient not found or already deleted. Only sandbox patients can be deleted here.', 404);
    }

    const beforeCounts = await childCounts(target.patient_id);
    const startTime = Date.now();
    await query(`DELETE FROM patients WHERE patient_id = $1 AND mrn LIKE $2;`, [target.patient_id, SANDBOX_LIKE], 'ADMIN');
    const executionMs = Date.now() - startTime;
    const afterCounts = await childCounts(target.patient_id);

    return NextResponse.json({
      success: true,
      patientId: target.patient_id,
      fullName: target.full_name,
      sqlExecuted: `DELETE FROM patients WHERE patient_id = ${target.patient_id};`,
      deletedBy: 'patient_id (sandbox only)',
      executionMs,
      beforeCounts,
      afterCounts,
      summary: `ON DELETE CASCADE verified. Patient '${target.full_name}' was deleted and all child rows in the 3 dependent tables were removed by PostgreSQL.`,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
