import { SignJWT, jwtVerify } from 'jose';
import { getJwtSecret } from '../config/env';

export interface SessionPayload {
  userId: number;
  username: string;
  role: 'DOCTOR' | 'ADMIN';
  fullName: string;
}

export const SESSION_COOKIE_NAME = 'drug_interaction_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 8; // 8 hours

// "iss"/"aud" make a token minted for some other app with the same secret
// unusable here. They are checked on verify.
const ISSUER = 'rxgraph';
const AUDIENCE = 'rxgraph-web';

/** Derive the signing key lazily so a missing secret fails at first use with a clear message. */
function signingKey(): Uint8Array {
  return new TextEncoder().encode(getJwtSecret());
}

/** Creates a signed (HS256) JWT session token valid for SESSION_MAX_AGE_SECONDS. */
export async function createSessionToken(payload: SessionPayload): Promise<string> {
  return new SignJWT({
    userId: payload.userId,
    username: payload.username,
    role: payload.role,
    fullName: payload.fullName,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setExpirationTime(`${SESSION_MAX_AGE_SECONDS}s`)
    .sign(signingKey());
}

/**
 * Verifies a session token. Returns the payload, or null if the token is
 * malformed, tampered with, expired, or has the wrong issuer/audience.
 * A missing JWT_SECRET is NOT swallowed: that is a deployment error and throws.
 */
export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  const key = signingKey(); // throws ConfigError when misconfigured (on purpose)
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: AUDIENCE,
    });

    if (
      typeof payload.userId === 'number' &&
      typeof payload.username === 'string' &&
      (payload.role === 'DOCTOR' || payload.role === 'ADMIN')
    ) {
      return {
        userId: payload.userId,
        username: payload.username,
        role: payload.role,
        fullName: typeof payload.fullName === 'string' ? payload.fullName : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}
