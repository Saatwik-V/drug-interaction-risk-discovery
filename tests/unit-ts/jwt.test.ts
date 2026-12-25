import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';
import { createSessionToken, verifySessionToken, SESSION_MAX_AGE_SECONDS } from '../../lib/auth/jwt';
import { ConfigError } from '../../lib/config/env';

const SECRET = 'unit-test-secret-unit-test-secret-0123456789';
const session = { userId: 7, username: 'dr_test', role: 'DOCTOR' as const, fullName: 'Dr Test' };
let saved: string | undefined;

before(() => { saved = process.env.JWT_SECRET; process.env.JWT_SECRET = SECRET; });
after(() => { if (saved === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = saved; });

test('a token round-trips and carries the session fields', async () => {
  const token = await createSessionToken(session);
  assert.deepEqual(await verifySessionToken(token), session);
});

test('a tampered token is rejected', async () => {
  const token = await createSessionToken(session);
  const parts = token.split('.');
  // flip the role inside the payload without re-signing
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  payload.role = 'ADMIN';
  parts[1] = Buffer.from(JSON.stringify(payload)).toString('base64url');
  assert.equal(await verifySessionToken(parts.join('.')), null);
});

test('a token signed with a different secret is rejected', async () => {
  const forged = await new SignJWT({ ...session })
    .setProtectedHeader({ alg: 'HS256' }).setIssuer('rxgraph').setAudience('rxgraph-web').setExpirationTime('1h')
    .sign(new TextEncoder().encode('some-other-secret-some-other-secret-0000'));
  assert.equal(await verifySessionToken(forged), null);
});

test('a token with the wrong issuer or audience is rejected', async () => {
  const key = new TextEncoder().encode(SECRET);
  const wrongIss = await new SignJWT({ ...session }).setProtectedHeader({ alg: 'HS256' }).setIssuer('other').setAudience('rxgraph-web').setExpirationTime('1h').sign(key);
  const wrongAud = await new SignJWT({ ...session }).setProtectedHeader({ alg: 'HS256' }).setIssuer('rxgraph').setAudience('other').setExpirationTime('1h').sign(key);
  assert.equal(await verifySessionToken(wrongIss), null);
  assert.equal(await verifySessionToken(wrongAud), null);
});

test('an expired token is rejected', async () => {
  const key = new TextEncoder().encode(SECRET);
  const expired = await new SignJWT({ ...session }).setProtectedHeader({ alg: 'HS256' }).setIssuer('rxgraph').setAudience('rxgraph-web')
    .setIssuedAt(Math.floor(Date.now() / 1000) - 7200).setExpirationTime(Math.floor(Date.now() / 1000) - 3600).sign(key);
  assert.equal(await verifySessionToken(expired), null);
});

test('an unknown role is rejected even with a valid signature', async () => {
  const key = new TextEncoder().encode(SECRET);
  const bad = await new SignJWT({ ...session, role: 'ROOT' }).setProtectedHeader({ alg: 'HS256' }).setIssuer('rxgraph').setAudience('rxgraph-web').setExpirationTime('1h').sign(key);
  assert.equal(await verifySessionToken(bad), null);
});

test('garbage input is rejected without throwing', async () => {
  assert.equal(await verifySessionToken('not-a-jwt'), null);
  assert.equal(await verifySessionToken(''), null);
});

test('sessions last 8 hours', () => {
  assert.equal(SESSION_MAX_AGE_SECONDS, 8 * 3600);
});

test('with no JWT_SECRET the code fails loudly instead of using a default', async () => {
  const keep = process.env.JWT_SECRET;
  delete process.env.JWT_SECRET;
  try {
    await assert.rejects(() => createSessionToken(session), ConfigError);
    await assert.rejects(() => verifySessionToken('a.b.c'), ConfigError);
  } finally {
    process.env.JWT_SECRET = keep;
  }
});
