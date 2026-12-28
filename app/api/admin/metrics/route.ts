import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/postgres/client';
import { requireRole } from '@/lib/auth/session';
import { getGraphStats } from '@/lib/neo4j/graph-service';
import { getSchemaCapabilities } from '@/lib/postgres/capabilities';
import { demoSettings } from '@/lib/demo/demo-mode';
import { toErrorResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

/** GET /api/admin/metrics (ADMIN, read-only): row counts, database size, connections and graph counts. */
export async function GET(request: NextRequest) {
  try {
    await requireRole(request, ['ADMIN']);
    const caps = await getSchemaCapabilities();
    const counts = await query<Record<string, number>>(
      `SELECT (SELECT count(*) FROM user_accounts)::int AS users,
              (SELECT count(*) FROM drugs)::int AS drugs,
              (SELECT count(*) FROM ddi_pairs)::int AS interaction_pairs,
              (SELECT count(*) FROM patients)::int AS patients,
              (SELECT count(*) FROM prescriptions)::int AS prescriptions,
              (SELECT count(*) FROM prescriptions WHERE status = 'ACTIVE')::int AS active_prescriptions,
              (SELECT count(*) FROM risk_assessments)::int AS assessments,
              (SELECT count(*) FROM assessment_findings)::int AS findings;`,
      [],
      'ADMIN'
    );
    const db = await query<{ size_bytes: string; connections: number }>(
      `SELECT pg_database_size(current_database())::text AS size_bytes,
              (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database())::int AS connections;`,
      [],
      'DEFAULT'
    );
    let auditEntries: number | null = null;
    if (caps.auditLog) {
      auditEntries = (await query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log;`, [], 'ADMIN')).rows[0].n;
    }
    let graph: Awaited<ReturnType<typeof getGraphStats>> | null = null;
    try {
      graph = await getGraphStats();
    } catch {
      graph = null; // a paused graph database must not break the admin page
    }
    const demo = demoSettings();
    return NextResponse.json({
      success: true,
      data: {
        postgres: { ...counts.rows[0], auditEntries, databaseSizeBytes: Number(db.rows[0].size_bytes), connections: db.rows[0].connections },
        graph,
        demo: demo
          ? { enabled: true, maxPatients: demo.maxPatients, maxPrescriptionsPerPatient: demo.maxPrescriptionsPerPatient, maxAssessmentsPerPatient: demo.maxAssessmentsPerPatient }
          : { enabled: false },
        server: { uptimeSeconds: Math.round(process.uptime()), node: process.version },
        schema: caps,
      },
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
