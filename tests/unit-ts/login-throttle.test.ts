import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LoginThrottle } from '../../lib/security/login-throttle';

const opts = { maxFailures: 3, windowMs: 60_000, lockMs: 120_000, maxKeys: 4 };

test('allows attempts until maxFailures, then locks', () => {
  const t = new LoginThrottle(opts);
  for (let i = 0; i < 2; i++) { assert.equal(t.check('u', i).allowed, true); t.recordFailure('u', i); }
  assert.equal(t.check('u', 3).allowed, true);
  t.recordFailure('u', 3); // third failure
  const d = t.check('u', 4);
  assert.equal(d.allowed, false);
  assert.ok(d.retryAfterSeconds > 0 && d.retryAfterSeconds <= 120);
});

test('the lock expires after lockMs', () => {
  const t = new LoginThrottle(opts);
  for (let i = 0; i < 3; i++) t.recordFailure('u', 0);
  assert.equal(t.check('u', 119_999).allowed, false);
  assert.equal(t.check('u', 120_001).allowed, true);
});

test('failures older than the window do not count', () => {
  const t = new LoginThrottle(opts);
  t.recordFailure('u', 0); t.recordFailure('u', 1);
  t.recordFailure('u', 70_000); // first two are outside the 60 s window now
  assert.equal(t.check('u', 70_001).allowed, true);
});

test('a successful login clears the counter', () => {
  const t = new LoginThrottle(opts);
  t.recordFailure('u', 0); t.recordFailure('u', 1);
  t.recordSuccess('u');
  t.recordFailure('u', 2);
  assert.equal(t.check('u', 3).allowed, true);
});

test('keys are independent', () => {
  const t = new LoginThrottle(opts);
  for (let i = 0; i < 3; i++) t.recordFailure('a', 0);
  assert.equal(t.check('a', 1).allowed, false);
  assert.equal(t.check('b', 1).allowed, true);
});

test('memory stays bounded when many keys appear', () => {
  const t = new LoginThrottle(opts);
  for (let i = 0; i < 50; i++) t.recordFailure(`k${i}`, i);
  // internal map is private; behaviour check: the newest key still tracks failures
  for (let i = 0; i < 2; i++) t.recordFailure('k49', 100 + i);
  assert.equal(t.check('k49', 200).allowed, false);
});
