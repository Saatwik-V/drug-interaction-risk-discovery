import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/postgres/client';
import { requireRole } from '@/lib/auth/session';
import { toErrorResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

const PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as const;
const ROLES = ['role_doctor', 'role_admin'] as const;

/**
 * GET /api/admin/grants (ADMIN, read-only): the live table privileges of the two application roles, read from the
 * PostgreSQL catalogs with has_table_privilege(), plus which login roles are members of each.
 */
export async function GET(request: NextRequest) {
  try {
    await requireRole(request, ['ADMIN']);
    const grants = await query<{ role: string; table_name: string; select: boolean; insert: boolean; update: boolean; delete: boolean }>(
      `SELECT r.rolname AS role, c.relname AS table_name,
              has_table_privilege(r.rolname, c.oid, 'SELECT') AS "select",
              has_table_privilege(r.rolname, c.oid, 'INSERT') AS "insert",
              has_table_privilege(r.rolname, c.oid, 'UPDATE') AS "update",
              has_table_privilege(r.rolname, c.oid, 'DELETE') AS "delete"
         FROM pg_roles r
         CROSS JOIN pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE r.rolname = ANY($1::text[]) AND n.nspname = 'public' AND c.relkind IN ('r', 'p')
        ORDER BY c.relname, r.rolname;`,
      [ROLES],
      'DEFAULT'
    );
    const members = await query<{ role: string; member: string }>(
      `SELECT g.rolname AS role, m.rolname AS member
         FROM pg_auth_members am JOIN pg_roles g ON g.oid = am.roleid JOIN pg_roles m ON m.oid = am.member
        WHERE g.rolname = ANY($1::text[]) ORDER BY g.rolname, m.rolname;`,
      [ROLES],
      'DEFAULT'
    );
    const byTable = new Map<string, Record<string, string[]>>();
    for (const row of grants.rows) {
      const entry = byTable.get(row.table_name) ?? {};
      entry[row.role] = PRIVILEGES.filter((p) => row[p.toLowerCase() as 'select' | 'insert' | 'update' | 'delete']);
      byTable.set(row.table_name, entry);
    }
    return NextResponse.json({
      success: true,
      data: {
        roles: [...ROLES],
        tables: [...byTable.entries()].map(([table, perRole]) => ({ table, ...Object.fromEntries(ROLES.map((r) => [r, perRole[r] ?? []])) })),
        members: members.rows,
      },
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
