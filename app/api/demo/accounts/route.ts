import { NextResponse } from 'next/server';
import { demoSettings } from '@/lib/demo/demo-mode';
import { demoAccountList } from '@/lib/demo/accounts';
import { getSchemaCapabilities } from '@/lib/postgres/capabilities';
import { query } from '@/lib/postgres/client';
import { errorResponse, toErrorResponse } from '@/lib/api/respond';
import type { DemoAccount, DemoAccountsResponse } from '@/lib/contracts/v2';

export const dynamic = 'force-dynamic';

export const DEMO_RESTRICTIONS = [
  'Every patient is synthetic and this is an educational database-systems prototype, not medical advice.',
  'All demo logins share one public password. Anyone can use them, so do not enter real personal data.',
  'The number of patients, prescriptions per patient and saved assessments per patient is capped.',
  'The demo administrator can read users, roles, privileges, the audit trail and system metrics, but cannot create or delete users, change privileges, change the schema, edit the graph or delete patients. Those attempts are refused and the SQL that would have run is shown instead.',
  'Free-tier databases sleep when idle: the first request after a quiet period can take several seconds.',
];

/** Patients per doctor, from the panel assignment. Missing on a database seeded before v2: counts are then left out. */
async function panelSizes(): Promise<Map<string, number> | null> {
  try {
    const caps = await getSchemaCapabilities();
    if (!caps.primaryDoctor) return null;
    const res = await query<{ primary_doctor: string | null; n: number }>(
      `SELECT primary_doctor, count(*)::int AS n FROM patients WHERE primary_doctor IS NOT NULL GROUP BY primary_doctor;`,
      [],
      'DOCTOR'
    );
    return new Map(res.rows.map((r) => [r.primary_doctor!, r.n]));
  } catch {
    return null;
  }
}

/**
 * Only accounts that exist are listed. A database that has not been reseeded since v2 has just `admin` and
 * `demo_doctor`, and offering a login that cannot sign in would be a broken first impression. If the lookup itself
 * fails, only demo_doctor (present in every deployment since the public demo existed) is listed.
 */
async function existingUsernames(wanted: string[]): Promise<Set<string>> {
  try {
    const res = await query<{ username: string }>(
      `SELECT username FROM user_accounts WHERE username = ANY($1::text[]) AND is_active;`,
      [wanted],
      'ADMIN'
    );
    return new Set(res.rows.map((r) => r.username));
  } catch (err) {
    console.error('[demo-accounts] account lookup failed:', (err as Error).message);
    return new Set(wanted.filter((u) => u === 'demo_doctor'));
  }
}

/**
 * GET /api/demo/accounts (public, only while DEMO_MODE is on; otherwise 404).
 * The demo logins and the one public demo password (printed on the login page by design; it is never a real secret).
 */
export async function GET() {
  try {
    const settings = demoSettings();
    if (!settings) return errorResponse('Not found.', 404);
    const list = demoAccountList();
    const [sizes, existing] = await Promise.all([panelSizes(), existingUsernames(list.map((a) => a.username))]);
    const accounts: DemoAccount[] = list.filter((a) => existing.has(a.username)).map((a) => ({
      username: a.username,
      role: a.role,
      displayName: a.fullName,
      title: a.title,
      blurb: a.blurb,
      ...(a.role === 'DOCTOR' && sizes ? { patientCount: sizes.get(a.username) ?? 0 } : {}),
    }));
    const body: DemoAccountsResponse = { accounts, password: settings.doctorPassword, restrictions: DEMO_RESTRICTIONS };
    return NextResponse.json({ success: true, data: body }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toErrorResponse(error);
  }
}
