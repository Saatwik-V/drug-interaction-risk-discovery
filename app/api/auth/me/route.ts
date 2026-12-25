import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/session';
import { getUserById } from '@/lib/auth/auth-service';
import { toErrorResponse, errorResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const session = await requireAuth(request);
    const user = await getUserById(session.userId);
    if (!user) return errorResponse('User account not found or deactivated.', 404);
    return NextResponse.json({ success: true, user });
  } catch (error) {
    return toErrorResponse(error);
  }
}
