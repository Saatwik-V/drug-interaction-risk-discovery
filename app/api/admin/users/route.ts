import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/session';
import { getAllUsers, createUser, deleteUser, isReservedRoleName } from '@/lib/auth/auth-service';
import { parseBody, toErrorResponse, errorResponse } from '@/lib/api/respond';
import { createUserSchema } from '@/lib/validation/schemas';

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
    await requireRole(request, ['ADMIN']);
    const input = await parseBody(request, createUserSchema);
    if (isReservedRoleName(input.username)) {
      return errorResponse('That username is reserved.', 400);
    }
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
