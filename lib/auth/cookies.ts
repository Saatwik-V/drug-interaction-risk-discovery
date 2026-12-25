import type { NextResponse } from 'next/server';
import { SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS } from './jwt';
import { cookieSecure } from '../config/env';

/**
 * Cookie flags, and why:
 *  HttpOnly  - JavaScript cannot read the token, so an XSS bug cannot steal it
 *  SameSite=Lax - the browser does not send the cookie on cross-site POST/PUT/DELETE (CSRF)
 *  Secure    - only sent over HTTPS (on whenever NODE_ENV=production)
 *  Path=/    - used by every page and API route
 */
export function setSessionCookie(response: NextResponse, token: string): void {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    secure: cookieSecure(),
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: '',
    httpOnly: true,
    secure: cookieSecure(),
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });
}
