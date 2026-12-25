import { NextRequest, NextResponse } from 'next/server';
import { withRollback } from '@/lib/postgres/client';
import { requireRole } from '@/lib/auth/session';
import { parseBody, toErrorResponse } from '@/lib/api/respond';
import { checkDemoSchema } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

/**
 * DBMS Studio: CHECK-constraint demo.
 * Each test tries to insert a row that breaks one CHECK constraint. The attempt
 * runs inside a transaction that is ALWAYS rolled back, so even if a constraint
 * were missing, nothing would be written.
 */
const TESTS = {
  PATIENT_SYNTHETIC: {
    sql: `INSERT INTO patients (mrn, full_name, gender, date_of_birth, is_synthetic)
VALUES ('REAL-PAT-9999', 'Real Human Test', 'Male', '1985-05-12', FALSE);`,
  },
  HOP_DEPTH: {
    sql: `INSERT INTO risk_assessments (patient_id, performed_by, max_hop_depth, total_active_medications)
VALUES (1, 'dr_test', 5, 2);`,
  },
  PAIR_ORDER: {
    sql: `INSERT INTO ddi_pairs (drug_a_id, drug_b_id)
VALUES (5, 1);`,
  },
} as const;

export async function POST(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);
    const { testType } = await parseBody(request, checkDemoSchema);
    const test = TESTS[testType];

    const startTime = Date.now();
    const outcome = await withRollback('ADMIN', async (client) => {
      try {
        await client.query(test.sql);
        return { violated: false as const };
      } catch (dbErr: any) {
        return {
          violated: true as const,
          code: dbErr.code as string,
          constraint: dbErr.constraint as string | undefined,
          table: dbErr.table as string | undefined,
          message: dbErr.message as string,
        };
      }
    });
    const executionMs = Date.now() - startTime;

    if (!outcome.violated) {
      return NextResponse.json({
        success: false,
        message: 'Unexpected: the statement succeeded, so the CHECK constraint is missing. The insert was rolled back.',
        sqlExecuted: test.sql,
      });
    }
    return NextResponse.json({
      success: true,
      enforced: true,
      constraintType: 'CHECK CONSTRAINT',
      errorCode: outcome.code,
      constraint: outcome.constraint,
      table: outcome.table,
      errorMessage: outcome.message,
      sqlExecuted: test.sql,
      executionMs,
      demonstrationSummary:
        `PostgreSQL enforced CHECK constraint "${outcome.constraint}" with SQLSTATE ${outcome.code}. ` +
        `The database rejected the row, protecting the data rule.`,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
