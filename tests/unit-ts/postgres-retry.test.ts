import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRetryableConnectError, withConnectRetry } from '../../lib/postgres/retry';

const err = (props: Record<string, unknown>, message = 'x') => Object.assign(new Error(message), props);

test('connect-phase errors are retryable', () => {
  assert.equal(isRetryableConnectError(err({ code: 'ECONNREFUSED' })), true);
  assert.equal(isRetryableConnectError(err({ code: 'ENOTFOUND' })), true);
  assert.equal(isRetryableConnectError(err({ code: 'ETIMEDOUT', syscall: 'connect' })), true);
  assert.equal(isRetryableConnectError(err({ code: '57P03' })), true); // database starting up
  assert.equal(isRetryableConnectError(new Error('timeout exceeded when trying to connect')), true);
  assert.equal(isRetryableConnectError(new Error('Connection terminated due to connection timeout')), true);
});

test('errors that may happen after a statement was sent are NOT retryable', () => {
  assert.equal(isRetryableConnectError(err({ code: 'ECONNRESET' })), false);
  assert.equal(isRetryableConnectError(err({ code: 'ETIMEDOUT', syscall: 'read' })), false);
  assert.equal(isRetryableConnectError(new Error('Connection terminated unexpectedly')), false);
  assert.equal(isRetryableConnectError(err({ code: '23505' })), false); // unique violation
  assert.equal(isRetryableConnectError(err({ code: '42501' })), false);
  assert.equal(isRetryableConnectError(null), false);
  assert.equal(isRetryableConnectError('boom'), false);
});

test('withConnectRetry retries once after a wake-up failure and then succeeds', async () => {
  let calls = 0;
  const sleeps: number[] = [];
  const result = await withConnectRetry(
    async () => {
      calls++;
      if (calls === 1) throw err({ code: 'ECONNREFUSED' });
      return 'ok';
    },
    { sleep: async (ms) => void sleeps.push(ms), delayMs: 250 }
  );
  assert.equal(result, 'ok');
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [250]);
});

test('withConnectRetry gives up after one retry and rethrows the last error', async () => {
  let calls = 0;
  await assert.rejects(
    withConnectRetry(async () => { calls++; throw err({ code: 'ECONNREFUSED' }, `attempt ${calls}`); }, { sleep: async () => {} }),
    /attempt 2/
  );
  assert.equal(calls, 2);
});

test('withConnectRetry does not retry SQL errors (no double inserts)', async () => {
  let calls = 0;
  await assert.rejects(withConnectRetry(async () => { calls++; throw err({ code: '23505' }); }, { sleep: async () => {} }));
  assert.equal(calls, 1);
});

test('connectOnly also retries "connection terminated unexpectedly", plain queries do not', async () => {
  let a = 0;
  await withConnectRetry(async () => { if (a++ === 0) throw new Error('Connection terminated unexpectedly'); }, { connectOnly: true, sleep: async () => {} });
  assert.equal(a, 2);
  let b = 0;
  await assert.rejects(withConnectRetry(async () => { b++; throw new Error('Connection terminated unexpectedly'); }, { sleep: async () => {} }));
  assert.equal(b, 1);
});

test('onRetry is told about the failed attempt (used for the log line)', async () => {
  const seen: number[] = [];
  let n = 0;
  await withConnectRetry(async () => { if (n++ === 0) throw err({ code: 'ENOTFOUND' }); }, { sleep: async () => {}, onRetry: (_e, attempt) => seen.push(attempt) });
  assert.deepEqual(seen, [1]);
});
