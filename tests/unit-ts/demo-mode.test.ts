import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDemoSettings, isDemoMode, ConfigError } from '../../lib/config/env';
import {
  DemoLimitError, demoLimitError, demoLimitMessage, demoLoginInfo, isDemoAdminUsername, isPublicDemoAccount,
} from '../../lib/demo/demo-mode';
import { toErrorResponse } from '../../lib/api/respond';
import { upsertAccount, UPSERT_ACCOUNT_SQL } from '../../scripts/db/accounts';
import bcrypt from 'bcryptjs';

const on = { DEMO_MODE: 'true', DEMO_DOCTOR_PASSWORD: 'demo-a1b2c3d4e5f6' };

test('demo mode is off unless DEMO_MODE is exactly "true"', () => {
  for (const value of [undefined, '', 'false', 'TRUE', '1', 'yes']) assert.equal(isDemoMode({ DEMO_MODE: value }), false, String(value));
  assert.equal(getDemoSettings({}), null);
  assert.equal(getDemoSettings({ DEMO_MODE: 'false', DEMO_DOCTOR_PASSWORD: 'demo-a1b2c3d4e5f6' }), null);
  assert.equal(isDemoMode(on), true);
});

test('defaults: 150 patients, 20 prescriptions and 40 saved assessments per patient, user demo_doctor', () => {
  const s = getDemoSettings(on)!;
  assert.equal(s.maxPatients, 150);
  assert.equal(s.maxPrescriptionsPerPatient, 20);
  assert.equal(s.maxAssessmentsPerPatient, 40);
  assert.equal(s.doctorUsername, 'demo_doctor');
  assert.equal(s.doctorPassword, 'demo-a1b2c3d4e5f6');
});

test('limits can be changed, and bad values are rejected with the variable name', () => {
  assert.equal(getDemoSettings({ ...on, DEMO_MAX_PATIENTS: '25' })!.maxPatients, 25);
  assert.throws(() => getDemoSettings({ ...on, DEMO_MAX_PATIENTS: '0' }), /DEMO_MAX_PATIENTS/);
  assert.throws(() => getDemoSettings({ ...on, DEMO_MAX_PRESCRIPTIONS_PER_PATIENT: 'many' }), /DEMO_MAX_PRESCRIPTIONS_PER_PATIENT/);
});

test('demo mode needs DEMO_DOCTOR_PASSWORD, at least 12 characters, not a placeholder', () => {
  assert.throws(() => getDemoSettings({ DEMO_MODE: 'true' }), (e: unknown) => e instanceof ConfigError && /DEMO_DOCTOR_PASSWORD/.test((e as Error).message));
  assert.throws(() => getDemoSettings({ DEMO_MODE: 'true', DEMO_DOCTOR_PASSWORD: 'short' }), /at least 12/);
  assert.throws(() => getDemoSettings({ DEMO_MODE: 'true', DEMO_DOCTOR_PASSWORD: 'change-me-change-me' }), ConfigError);
});

test('the public demo password may never equal a real secret', () => {
  for (const name of ['JWT_SECRET', 'SEED_ADMIN_PASSWORD', 'SEED_DOCTOR_PASSWORD', 'POSTGRES_PASSWORD', 'APP_ADMIN_DB_PASSWORD', 'APP_DOCTOR_DB_PASSWORD', 'NEO4J_PASSWORD']) {
    assert.throws(() => getDemoSettings({ ...on, [name]: on.DEMO_DOCTOR_PASSWORD }), new RegExp(name), name);
  }
});

test('only the demo account is "public", only in demo mode, whatever the letter case', () => {
  const s = getDemoSettings(on)!;
  assert.equal(isPublicDemoAccount('demo_doctor', s), true);
  assert.equal(isPublicDemoAccount('  Demo_Doctor ', s), true);
  assert.equal(isPublicDemoAccount('admin', s), false);
  assert.equal(isPublicDemoAccount('dr_sharma', s), false);
  assert.equal(isPublicDemoAccount('demo_doctor', null), false);
  assert.equal(isPublicDemoAccount('demo_admin', s), true, 'the demo administrator shares the public password too');
  assert.equal(isDemoAdminUsername('demo_admin', s), true);
  assert.equal(isDemoAdminUsername('demo_admin', null), false, 'outside demo mode nobody is the demo administrator');
  assert.equal(isDemoAdminUsername('admin', s), false, 'the real admin is never the demo administrator');
});

test('the login info contains the demo doctor and the limits, and nothing about any admin', () => {
  const info = demoLoginInfo(getDemoSettings(on)!);
  assert.deepEqual(Object.keys(info).sort(), ['limits', 'password', 'role', 'username']);
  assert.equal(info.role, 'DOCTOR');
  assert.doesNotMatch(JSON.stringify(info), /admin/i);
});

test('limit messages are friendly and say what the limit is', () => {
  const s = getDemoSettings({ ...on, DEMO_MAX_PATIENTS: '7', DEMO_MAX_PRESCRIPTIONS_PER_PATIENT: '3', DEMO_MAX_ASSESSMENTS_PER_PATIENT: '9' })!;
  assert.match(demoLimitMessage('patients', s), /^Demo limit reached: .*at most 7 patients/);
  assert.match(demoLimitMessage('prescriptions', s), /^Demo limit reached: .*at most 3 prescriptions/);
  assert.match(demoLimitMessage('assessments', s), /^Demo limit reached: .*9 saved risk assessments/);
});

test('a demo limit becomes HTTP 409 with code DEMO_LIMIT and no technical detail', async () => {
  const res = toErrorResponse(demoLimitError('patients', getDemoSettings(on)!));
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.code, 'DEMO_LIMIT');
  assert.equal(body.success, false);
  assert.ok(new DemoLimitError('x') instanceof Error);
});

test('upsertAccount stores a bcrypt hash, never the password, and uses parameters', async () => {
  const calls: { sql: string; params: unknown[] }[] = [];
  await upsertAccount(async (sql, params) => { calls.push({ sql, params }); }, { username: 'demo_doctor', fullName: 'Demo', role: 'DOCTOR', password: 'demo-a1b2c3d4e5f6' }); // secret-scan: allow (made-up test value)
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sql, UPSERT_ACCOUNT_SQL);
  assert.match(UPSERT_ACCOUNT_SQL, /ON CONFLICT \(username\) DO UPDATE/);
  const [username, hash, , role] = calls[0].params as string[];
  assert.equal(username, 'demo_doctor');
  assert.equal(role, 'DOCTOR');
  assert.notEqual(hash, 'demo-a1b2c3d4e5f6');
  assert.equal(await bcrypt.compare('demo-a1b2c3d4e5f6', hash), true);
  assert.ok(!UPSERT_ACCOUNT_SQL.includes('demo-a1b2c3d4e5f6'));
});

test('upsertAccount refuses a password shorter than 12 characters', async () => {
  await assert.rejects(upsertAccount(async () => {}, { username: 'x', fullName: 'X', role: 'ADMIN', password: 'short' }), /at least 12/);
});
