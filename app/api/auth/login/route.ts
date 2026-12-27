import { NextRequest, NextResponse } from 'next/server';
import { authenticateUser } from '@/lib/auth/auth-service';
import { createSessionToken } from '@/lib/auth/jwt';
import { setSessionCookie } from '@/lib/auth/cookies';
import { parseBody, toErrorResponse, errorResponse } from '@/lib/api/respond';
import { loginSchema } from '@/lib/validation/schemas';
import { usernameThrottle, ipThrottle } from '@/lib/security/login-throttle';
import { isPublicDemoAccount } from '@/lib/demo/demo-mode';

export const dynamic = 'force-dynamic';

function clientIp(request: NextRequest): string {
  // Only meaningful behind a reverse proxy that sets this header; see docs/security.md.
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

export async function POST(request: NextRequest) {
  try {
    const { username, password } = await parseBody(request, loginSchema);
    const now = Date.now();
    const userKey = `user:${username.toLowerCase()}`;
    const ipKey = `ip:${clientIp(request)}`;

    // The public demo account's password is printed on the login page, so a per-username lockout
    // would only let a stranger lock every visitor out. Its logins are still throttled per IP.
    const publicDemo = isPublicDemoAccount(username);
    const checks = [ipThrottle.check(ipKey, now)];
    if (!publicDemo) checks.unshift(usernameThrottle.check(userKey, now));
    const blocked = checks.find((d) => !d.allowed);
    if (blocked) {
      const res = errorResponse('Too many failed sign-in attempts. Try again later.', 429, {
        retryAfterSeconds: blocked.retryAfterSeconds,
      });
      res.headers.set('Retry-After', String(blocked.retryAfterSeconds));
      return res;
    }

    const user = await authenticateUser(username, password);
    if (!user) {
      if (!publicDemo) usernameThrottle.recordFailure(userKey, now);
      ipThrottle.recordFailure(ipKey, now);
      // Same message for "no such user" and "wrong password".
      return errorResponse('Invalid username or password.', 401);
    }

    usernameThrottle.recordSuccess(userKey);

    const token = await createSessionToken({
      userId: user.userId,
      username: user.username,
      role: user.role,
      fullName: user.fullName,
    });

    // The token travels only in the HttpOnly cookie; it is deliberately NOT in the body.
    const response = NextResponse.json({
      success: true,
      message: 'Authentication successful.',
      user: {
        userId: user.userId,
        username: user.username,
        fullName: user.fullName,
        role: user.role,
      },
    });
    setSessionCookie(response, token);
    return response;
  } catch (error) {
    return toErrorResponse(error);
  }
}
