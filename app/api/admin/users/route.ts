import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/session';
import { getAllUsers, createUser, deleteUser, isReservedRoleName } from '@/lib/auth/auth-service';
import { parseBody, toErrorResponse, errorResponse } from '@/lib/api/respond';
import { createUserSchema } from '@/lib/validation/schemas';
import { blockForDemoAdmin, SHARED_DEMO_REASON } from '@/lib/demo/admin-guard';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    await requireRole(request, ['ADMIN']);
    const users = await getAllUsers();
    return NextResponse.json({ success: true, data: users, count: users.length });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireRole(request, ['ADMIN']);
    const input = await parseBody(request, createUserSchema);
    if (isReservedRoleName(input.username)) {
      return errorResponse('That username is reserved.', 400);
    }
    const u = input.username.trim().toLowerCase();
    const dbRole = input.role === 'ADMIN' ? 'role_admin' : 'role_doctor';
    await blockForDemoAdmin(session, {
      action: 'create a database user',
      explanation:
        SHARED_DEMO_REASON +
        'A real administrator creates a login in two tiers: an application profile row with a bcrypt hash, then a PostgreSQL login role that is granted one of the two least-privilege roles.',
      wouldRun: [
        `INSERT INTO user_accounts (username, password_hash, full_name, role, is_active) VALUES ('${u}', '<bcrypt hash>', '${input.fullName.trim().replace(/'/g, "''")}', '${input.role}', TRUE);`,
        `CREATE USER ${u} WITH PASSWORD '***';`,
        `GRANT ${dbRole} TO ${u};`,
      ],
    });
    const newUser = await createUser(input);
    return NextResponse.json(
      {
        success: true,
        message: `User ${newUser.username} registered with Two-Tier Security (App Profile + PostgreSQL DCL).`,
        data: newUser,
        dclExecuted: newUser.dclExecuted,
      },
      { status: 201 }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}

/**
 * Self-clean endpoint for the DCL demo: reverses a user created via the
 * DBMS Studio flow (DROP USER engine role + delete application profile row).
 * Seeded accounts and reserved names are protected from deletion.
 */
export async function DELETE(request: NextRequest) {
  try {
    const session = await requireRole(request, ['ADMIN']);
    const username = (new URL(request.url).searchParams.get('username') || '').trim().toLowerCase();

    if (!/^[a-z][a-z0-9_]{2,31}$/.test(username)) {
      return errorResponse('Missing or invalid username parameter.', 400);
    }

    await blockForDemoAdmin(session, {
      action: 'delete a database user',
      explanation:
        SHARED_DEMO_REASON +
        'A real administrator removes both tiers: the PostgreSQL login role (with everything it owns) and the application profile row.',
      wouldRun: [`DROP OWNED BY ${username};`, `DROP USER ${username};`, `DELETE FROM user_accounts WHERE LOWER(username) = '${username}';`],
    });

    if (isReservedRoleName(username) || username === session.username.toLowerCase()) {
      return errorResponse(`Refusing to delete protected account '${username}'.`, 400);
    }

    const existing = await getAllUsers();
    const target = existing.find((u) => u.username.toLowerCase() === username);
    if (!target) return errorResponse(`No account named '${username}' exists.`, 404);

    const result = await deleteUser(username);
    return NextResponse.json({
      success: true,
      message: `User ${username} removed from both PostgreSQL engine (DROP USER) and application profile layer.`,
      dclExecuted: result.dclExecuted,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
