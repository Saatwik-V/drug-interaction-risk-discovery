import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GraphUnavailableError, isGraphUnreachable, GRAPH_WAKING_MESSAGE } from '../../lib/neo4j/errors';
import { toErrorResponse } from '../../lib/api/respond';
import { isGraphWakingResponse } from '../../lib/ui/graph-unavailable';
import { timed, withTimeout } from '../../lib/system/health';

const driverError = (code: string, message: string) => Object.assign(new Error(message), { code });

test('paused or unreachable instances are recognised', () => {
  assert.equal(isGraphUnreachable(driverError('ServiceUnavailable', 'Failed to connect to server. Please ensure that your database is listening')), true);
  assert.equal(isGraphUnreachable(driverError('SessionExpired', 'Server at x:7687 is no longer available')), true);
  assert.equal(isGraphUnreachable(driverError('N/A', 'Connection acquisition timed out in 10000 ms.')), true);
  assert.equal(isGraphUnreachable(driverError('N/A', 'getaddrinfo ENOTFOUND abc123.databases.neo4j.io')), true);
  assert.equal(isGraphUnreachable(driverError('Neo.TransientError.General.DatabaseUnavailable', 'x')), true);
});

test('errors the server answered are NOT disguised as "waking up"', () => {
  assert.equal(isGraphUnreachable(driverError('Neo.ClientError.Security.Unauthorized', 'The client is unauthorized due to authentication failure.')), false);
  assert.equal(isGraphUnreachable(driverError('Neo.ClientError.Statement.SyntaxError', 'Invalid input')), false);
  assert.equal(isGraphUnreachable(driverError('Neo.ClientError.Schema.ConstraintValidationFailed', 'already exists')), false);
  // the server answered, even though the text contains words that look like a network problem
  assert.equal(isGraphUnreachable(driverError('Neo.ClientError.Transaction.TransactionTimedOut', 'The transaction has timed out')), false);
  assert.equal(isGraphUnreachable(driverError('Neo.ClientError.Security.Unauthorized', 'authentication failure: connection timed out waiting for the auth provider')), false);
  assert.equal(isGraphUnreachable(new Error('something else')), false);
  assert.equal(isGraphUnreachable(undefined), false);
});

test('GraphUnavailableError becomes HTTP 503 with a stable code, a Retry-After header and a friendly message', async () => {
  const res = toErrorResponse(new GraphUnavailableError());
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('retry-after'), '30');
  const body = await res.json();
  assert.equal(body.success, false);
  assert.equal(body.code, 'GRAPH_UNAVAILABLE');
  assert.equal(body.retryable, true);
  assert.equal(body.error, GRAPH_WAKING_MESSAGE);
  assert.match(body.error, /waking up, try again in a minute/);
});

test('the browser helper recognises exactly that response', () => {
  assert.equal(isGraphWakingResponse({ status: 503 }, { code: 'GRAPH_UNAVAILABLE' }), true);
  assert.equal(isGraphWakingResponse({ status: 503 }, { code: 'OTHER' }), false);
  assert.equal(isGraphWakingResponse({ status: 500 }, { code: 'GRAPH_UNAVAILABLE' }), false);
  assert.equal(isGraphWakingResponse({ status: 503 }, null), false);
});

test('timed() reports healthy with latency and detail', async () => {
  const r = await timed('x', async () => ({ drugs: 10 }));
  assert.equal(r.status, 'healthy');
  assert.deepEqual(r.detail, { drugs: 10 });
  assert.ok(r.latencyMs >= 0);
});

test('timed() hides the error text and stack: only "down" (plus a safe hint for the graph)', async () => {
  const origError = console.error;
  console.error = () => {};
  try {
    const down = await timed('x', async () => { throw new Error('password authentication failed for user "app_doctor_user" at 10.0.0.1:5432'); });
    assert.deepEqual(Object.keys(down).sort(), ['latencyMs', 'status']);
    assert.equal(down.status, 'down');
    assert.doesNotMatch(JSON.stringify(down), /password|10\.0\.0\.1|app_doctor_user|at /);
    const graph = await timed('neo4j', async () => { throw new GraphUnavailableError(); });
    assert.equal(graph.status, 'down');
    assert.match(graph.hint ?? '', /paused or waking up/);
  } finally {
    console.error = origError;
  }
});

test('withTimeout rejects a probe that never answers', async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 20, 'probe'), /timed out after 20 ms/);
  assert.equal(await withTimeout(Promise.resolve(5), 1000, 'probe'), 5);
});
