import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDrugSearchParams, escapeLike } from '../../lib/postgres/drug-search';
import { parseNeighborhoodParams } from '../../lib/validation/neighborhood';
import { DemoRestrictedError, isDemoAdminUsername, isPublicDemoAccount } from '../../lib/demo/demo-mode';
import { blockForDemoAdmin } from '../../lib/demo/admin-guard';
import { toErrorResponse } from '../../lib/api/respond';
import { isReservedRoleName } from '../../lib/auth/auth-service';
import { demoAccountList, isDemoAccountName } from '../../lib/demo/accounts';
import { getDemoSettings } from '../../lib/config/env';

const q = (s: string) => new URLSearchParams(s);

test('drug search params: defaults, clamping, and refusals', () => {
  assert.deepEqual(parseDrugSearchParams(q('')), { ok: true, q: '', limit: 12 });
  assert.deepEqual(parseDrugSearchParams(q('q=%20War%20&limit=5')), { ok: true, q: 'War', limit: 5 });
  assert.deepEqual(parseDrugSearchParams(q('limit=500')), { ok: true, q: '', limit: 25 }, 'above the maximum is lowered to 25');
  for (const bad of ['limit=0', 'limit=-1', 'limit=abc', 'limit=1.5', 'limit=1e3', 'q=' + 'x'.repeat(61)]) {
    assert.equal(parseDrugSearchParams(q(bad)).ok, false, bad);
  }
  assert.equal(escapeLike('50%_off\\'), '50\\%\\_off\\\\');
});

test('neighbourhood params: ids, hops and limit are validated and bounded', () => {
  const MM = ['Major', 'Moderate'];
  assert.deepEqual(parseNeighborhoodParams(q('drugs=1,4,5&hops=2&limit=100')), { ok: true, drugIds: [1, 4, 5], hops: 2, limit: 100, severities: MM, perCenter: 12 });
  assert.deepEqual(parseNeighborhoodParams(q('drugs=7')), { ok: true, drugIds: [7], hops: 1, limit: 150, severities: MM, perCenter: 12 });
  assert.deepEqual(parseNeighborhoodParams(q('drugs=1,1,2&limit=9999')), { ok: true, drugIds: [1, 2], hops: 1, limit: 300, severities: MM, perCenter: 12 });
  for (const bad of ['', 'drugs=', 'drugs=a', 'drugs=1,,2', 'drugs=0', 'drugs=-3', 'drugs=1;2', 'drugs=1&hops=0', 'drugs=1&hops=4', 'drugs=1&hops=x', 'drugs=1&limit=0', 'drugs=1&limit=-5',
    'drugs=' + Array.from({ length: 9 }, (_, i) => i + 1).join(',')]) {
    assert.equal(parseNeighborhoodParams(q(bad)).ok, false, bad);
  }
});

test('neighbourhood params: severity and perCenter are validated strictly', () => {
  const sev = (s: string) => { const r = parseNeighborhoodParams(q(`drugs=1&severity=${s}`)); return r.ok ? r.severities : r.error; };
  assert.deepEqual(sev('major'), ['Major']);
  assert.deepEqual(sev('Moderate,MAJOR'), ['Major', 'Moderate'], 'case-insensitive, folded into a fixed order');
  assert.deepEqual(sev('major,major,minor,unrated'), ['Major', 'Minor', 'Unrated'], 'repeats are folded');
  assert.deepEqual(sev('major,moderate,minor,unrated'), ['Major', 'Moderate', 'Minor', 'Unrated']);
  for (const bad of ['', 'all', 'major,', ',major', 'major;moderate', 'severe', 'major%20moderate%20x', 'unknown']) {
    assert.equal(parseNeighborhoodParams(q(`drugs=1&severity=${bad}`)).ok, false, `severity=${bad}`);
  }
  const per = (s: string) => { const r = parseNeighborhoodParams(q(`drugs=1&perCenter=${s}`)); return r.ok ? r.perCenter : r.error; };
  assert.equal(per('24'), 24);
  assert.equal(per('48'), 48);
  assert.equal(per(''), 12, 'empty means the default, like limit');
  for (const bad of ['0', '49', '-1', 'x', '1.5', '1e1', '1000']) assert.equal(parseNeighborhoodParams(q(`drugs=1&perCenter=${bad}`)).ok, false, `perCenter=${bad}`);
});

test('DemoRestrictedError becomes 403 DEMO_RESTRICTED with the explanation and the SQL that would have run', async () => {
  const res = toErrorResponse(new DemoRestrictedError('create a database user', 'because it is shared', ["CREATE USER x WITH PASSWORD '***';"]));
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.equal(body.success, false);
  assert.equal(body.code, 'DEMO_RESTRICTED');
  assert.equal(body.explanation, 'because it is shared');
  assert.deepEqual(body.wouldRun, ["CREATE USER x WITH PASSWORD '***';"]);
  assert.match(body.error, /Disabled in the public demo/);
});

const withEnv = async (env: Record<string, string | undefined>, work: () => Promise<void> | void) => {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) { saved[k] = process.env[k]; if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
  try { await work(); } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
};
const DEMO_ENV = { DEMO_MODE: 'true', DEMO_DOCTOR_PASSWORD: 'public-demo-pass-123' };
const session = (username: string) => ({ userId: 1, username, role: 'ADMIN' as const, fullName: 'x' });

test('the demo administrator is blocked only in demo mode; the real admin never is', async () => {
  await withEnv(DEMO_ENV, async () => {
    await assert.rejects(() => blockForDemoAdmin(session('demo_admin'), { action: 'x', explanation: 'y', wouldRun: ['SELECT 1;'] }), DemoRestrictedError);
    await assert.rejects(() => blockForDemoAdmin(session('Demo_Admin'), { action: 'x', explanation: 'y', wouldRun: [] }), DemoRestrictedError, 'case does not matter');
    await blockForDemoAdmin(session('admin'), { action: 'x', explanation: 'y', wouldRun: [] });
    assert.equal(isDemoAdminUsername('demo_admin'), true);
    assert.equal(isDemoAdminUsername('admin'), false);
  });
  await withEnv({ DEMO_MODE: undefined, DEMO_DOCTOR_PASSWORD: undefined }, async () => {
    await blockForDemoAdmin(session('demo_admin'), { action: 'x', explanation: 'y', wouldRun: [] });
    assert.equal(getDemoSettings(), null);
    assert.equal(isDemoAdminUsername('demo_admin'), false);
  });
});

test('every demo login counts as a public demo account (no per-username lockout), others do not', async () => {
  await withEnv(DEMO_ENV, () => {
    for (const a of demoAccountList()) assert.equal(isPublicDemoAccount(a.username), true, a.username);
    assert.equal(isPublicDemoAccount('admin'), false);
    assert.equal(isPublicDemoAccount('dr_sharma'), false);
  });
  assert.equal(isDemoAccountName(' DR_IYER '), true);
});

test('the demo usernames cannot be registered through the admin screen', () => {
  for (const a of demoAccountList()) assert.equal(isReservedRoleName(a.username), true, a.username);
});
