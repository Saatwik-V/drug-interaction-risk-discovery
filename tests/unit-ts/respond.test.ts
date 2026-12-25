import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ZodError, z } from 'zod';
import { toErrorResponse, parseBody, ApiError } from '../../lib/api/respond';
import { AuthError } from '../../lib/auth/errors';
import { ConfigError } from '../../lib/config/env';
import { NextRequest } from 'next/server';

async function body(res: Response) { return (await res.json()) as Record<string, unknown>; }
const quiet = <T>(fn: () => T): T => { const orig = console.error; console.error = () => {}; try { return fn(); } finally { console.error = orig; } };

test('AuthError keeps its status and safe message', async () => {
  const res = toErrorResponse(new AuthError('Authentication required.', 401));
  assert.equal(res.status, 401);
  assert.equal((await body(res)).error, 'Authentication required.');
});

test('unexpected errors never leak their message', async () => {
  const res = quiet(() => toErrorResponse(new Error('connect ECONNREFUSED 10.0.0.5:5432 password=hunter2')));
  assert.equal(res.status, 500);
  const text = JSON.stringify(await body(res));
  assert.doesNotMatch(text, /ECONNREFUSED|hunter2|10\.0\.0\.5/);
});

test('config errors become a generic 500', async () => {
  const res = quiet(() => toErrorResponse(new ConfigError('Missing required environment variable JWT_SECRET')));
  assert.equal(res.status, 500);
  assert.doesNotMatch(JSON.stringify(await body(res)), /JWT_SECRET/);
});

test('PostgreSQL error codes map to safe statuses without the raw message', async () => {
  const cases: Array<[string, number]> = [['23505', 409], ['23503', 409], ['23514', 400], ['22P02', 400], ['42501', 403]];
  for (const [code, status] of cases) {
    const res = toErrorResponse(Object.assign(new Error('duplicate key value violates unique constraint "uq_x" Key (mrn)=(SECRET)'), { code, detail: 'Key (mrn)=(SECRET)' }));
    assert.equal(res.status, status, code);
    assert.doesNotMatch(JSON.stringify(await body(res)), /uq_x|SECRET/);
  }
});

test('validation errors list the offending fields only', async () => {
  const schema = z.object({ age: z.number() });
  let err: unknown;
  try { schema.parse({ age: 'x' }); } catch (e) { err = e; }
  assert.ok(err instanceof ZodError);
  const res = toErrorResponse(err);
  assert.equal(res.status, 400);
  const b = await body(res);
  assert.equal((b.issues as Array<{ path: string }>)[0].path, 'age');
});

test('ApiError passes status and message through', async () => {
  const res = toErrorResponse(new ApiError('Nope', 409));
  assert.equal(res.status, 409);
  assert.equal((await body(res)).error, 'Nope');
});

function req(text: string, headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost/api/x', { method: 'POST', body: text, headers });
}

test('parseBody rejects invalid JSON and oversized bodies with 400/413', async () => {
  const schema = z.object({ a: z.number() });
  await assert.rejects(() => parseBody(req('{not json'), schema), (e: unknown) => e instanceof ApiError && e.status === 400);
  await assert.rejects(() => parseBody(req(JSON.stringify({ a: 'x'.repeat(70_000) })), schema), (e: unknown) => e instanceof ApiError && e.status === 413);
  assert.deepEqual(await parseBody(req('{"a":1,"extra":2}'), schema), { a: 1 });
});
