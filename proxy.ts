import { NextRequest, NextResponse } from 'next/server';
import { verifySessionToken, SESSION_COOKIE_NAME } from './lib/auth/jwt';

/**
 * Runs before every page and API request (Next.js 16 "proxy", Node.js runtime; it was `middleware.ts` on Next 14).
 *   1. Public routes pass straight through.
 *   2. State-changing API calls must come from this site (Origin check, CSRF defence in depth).
 *   3. API routes need a valid session (cookie, or Bearer token for scripts/tests); /api/admin needs ADMIN.
 *   4. Pages need a valid session cookie; /admin needs ADMIN.
 * Each API route ALSO checks the role itself (requireRole). This file is the
 * first gate, not the only one.
 */

const PUBLIC_API = [
  '/api/auth/login',
  '/api/auth/logout',
  '/api/system/health',
  '/api/system/status',
  '/api/system/quality',
  '/api/demo/info',
  '/api/demo/accounts',
];
const PUBLIC_PAGES = ['/', '/login', '/status', '/system', '/learn', '/architecture'];
/** The two public data files the landing site searches in the browser (the DDInter subset; see public/ddinter and its parity test). */
const PUBLIC_DATA = ['/ddinter/drugs.json', '/ddinter/pairs.json'];
const STATIC_FILE = /\.(?:png|jpe?g|gif|svg|ico|webp|avif|css|js|map|txt|woff2?|ttf)$/i;
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function json(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status });
}

/** True when the request's Origin (if the browser sent one) matches the host being called. */
function sameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true; // non-browser clients (curl, tests) send no Origin; they cannot ride a user's cookie
  try {
    return new URL(origin).host === request.headers.get('host');
  } catch {
    return false;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith('/_next') || PUBLIC_DATA.includes(pathname) || (!pathname.startsWith('/api/') && STATIC_FILE.test(pathname))) {
    return NextResponse.next();
  }

  const isApi = pathname.startsWith('/api/');

  if (isApi && MUTATING.has(request.method) && !sameOrigin(request)) {
    return json(403, 'Cross-site request blocked.');
  }

  if (isApi ? PUBLIC_API.includes(pathname) : PUBLIC_PAGES.includes(pathname)) {
    return NextResponse.next();
  }

  const cookieToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  let session = cookieToken ? await verifySessionToken(cookieToken) : null;

  if (isApi) {
    if (!session) {
      const auth = request.headers.get('authorization');
      if (auth?.startsWith('Bearer ')) session = await verifySessionToken(auth.slice(7).trim());
    }
    if (!session) return json(401, 'Authentication required. Please log in.');
    if (pathname.startsWith('/api/admin/') && session.role !== 'ADMIN') {
      return json(403, 'Forbidden. Administrative role required.');
    }
    return NextResponse.next();
  }

  if (!session) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('from', pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Carry the reason as a query param so the dashboard can explain the redirect.
  if (pathname.startsWith('/admin') && session.role !== 'ADMIN') {
    const dashboardUrl = new URL('/dashboard', request.url);
    dashboardUrl.searchParams.set('forbidden', 'admin');
    return NextResponse.redirect(dashboardUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
