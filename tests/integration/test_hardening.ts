/**
 * tests/integration/test_hardening.ts
 *
 * Added on the improve/resume-ready branch. These checks cover the security and
 * safety fixes listed in docs/00-gap-analysis.md. They need the running app
 * (TEST_BASE_URL, default http://localhost:3000), a seeded PostgreSQL and the demo
 * users from `npm run db:seed-users`. Everything they create is removed again.
 */
import '../../scripts/db/env';
import { Pool } from 'pg';
import { requireEnv } from '../../lib/config/env';

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';
let passed = 0;
let total = 0;

function check(condition: boolean, name: string, detail = '') {
  total++;
  if (condition) { passed++; console.log(`  [PASS] ${name}`); }
  else { console.error(`  [FAIL] ${name}${detail ? ': ' + detail : ''}`); throw new Error(`Assertion failed: ${name}`); }
}

async function login(username: string, password: string) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }),
  });
  return res;
}
async function session(username: string, password: string) {
  const res = await login(username, password);
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  return { res, cookie };
}
const api = (cookie: string, path: string, init: RequestInit = {}) =>
  fetch(`${BASE}${path}`, { ...init, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(init.headers || {}) } });

async function main() {
  const doctorPool = new Pool({ connectionString: requireEnv('DOCTOR_DATABASE_URL') });
  const adminPool = new Pool({ connectionString: requireEnv('ADMIN_DATABASE_URL') });
  const dbaPool = new Pool({ connectionString: requireEnv('DATABASE_URL') });
  const createdUsers: string[] = [];

  try {
    console.log('>>> Login: cookie flags, no token in body, generic errors');
    const doctor = await session('dr_sharma', requireEnv('SEED_DOCTOR_PASSWORD'));
    check(doctor.res.status === 200, 'doctor can log in');
    const setCookie = doctor.res.headers.get('set-cookie') || '';
    check(/HttpOnly/i.test(setCookie), 'session cookie is HttpOnly');
    check(/SameSite=Lax/i.test(setCookie), 'session cookie is SameSite=Lax');
    check(/Max-Age=28800/.test(setCookie), 'session cookie lasts 8 hours');
    const loginBody = await login('dr_sharma', requireEnv('SEED_DOCTOR_PASSWORD')).then((r) => r.json());
    check(loginBody.token === undefined, 'login response body does not contain the JWT');
    const bad = await login('dr_sharma', 'definitely-wrong-password');
    const unknown = await login('no_such_user_xyz', 'definitely-wrong-password');
    check(bad.status === 401 && unknown.status === 401, 'wrong password and unknown user both return 401');
    check((await bad.json()).error === (await unknown.json()).error, 'both failures return the identical message (no user enumeration)');

    console.log('\n>>> Login throttling');
    const probe = `lockout_probe_${Math.floor(Math.random() * 1e6)}`;
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await login(probe, 'wrong-wrong-wrong')).status;
    check(last === 429, 'sixth failed attempt for one username is answered with HTTP 429');
    const locked = await login(probe, 'wrong-wrong-wrong');
    check(Number(locked.headers.get('retry-after')) > 0, 'lockout response carries a Retry-After header');

    console.log('\n>>> CSRF, headers, health, error shape');
    const cross = await fetch(`${BASE}/api/prescriptions`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: doctor.cookie, Origin: 'https://evil.example' },
      body: JSON.stringify({ prescriptionId: 1, action: 'DISCONTINUE' }),
    });
    check(cross.status === 403, 'state-changing request from a foreign Origin is blocked (403)');
    const page = await fetch(`${BASE}/login`);
    check(page.headers.get('x-frame-options') === 'DENY', 'X-Frame-Options: DENY is sent');
    check(page.headers.get('x-content-type-options') === 'nosniff', 'X-Content-Type-Options: nosniff is sent');
    check((page.headers.get('content-security-policy') || '').includes("frame-ancestors 'none'"), 'Content-Security-Policy is sent');
    check(page.headers.get('x-powered-by') === null, 'X-Powered-By is not sent');
    const health = await (await fetch(`${BASE}/api/system/health`)).json();
    check(health.services.postgres.latencyMs === undefined && !JSON.stringify(health).includes('error'), 'anonymous health check exposes status only');
    const invalid = await api(doctor.cookie, '/api/patients', { method: 'POST', body: JSON.stringify({ fullName: 'X', mrn: "bad'mrn", gender: 'Male', dateOfBirth: '2000-13-45' }) });
    const invalidBody = await invalid.json();
    check(invalid.status === 400 && Array.isArray(invalidBody.issues), 'invalid patient body is rejected with field-level issues');
    const idBad = await api(doctor.cookie, '/api/patients/12abc');
    check(idBad.status === 400, 'non-numeric patient id is rejected (400)');
    const unauth = await fetch(`${BASE}/api/dbms/queries/execute`, { method: 'POST', body: '{"queryId":1}', headers: { 'Content-Type': 'application/json' } });
    check(unauth.status === 401, 'Studio query endpoint requires authentication');
    const weird = await api(doctor.cookie, '/api/dbms/queries/execute', { method: 'POST', body: JSON.stringify({ queryId: "1; DROP TABLE patients" }) });
    check(weird.status === 400, 'Studio query endpoint only accepts a numeric id, never SQL');

    console.log('\n>>> Studio demos cannot be abused');
    const before = Number((await adminPool.query('SELECT count(*) FROM patients')).rows[0].count);
    const del = await api(doctor.cookie, `/api/dbms/constraints/test-cascade?full_name=${encodeURIComponent('Robert Vance')}`, { method: 'DELETE' });
    check(del.status === 404, 'cascade demo refuses to delete a real patient (privilege-escalation fix)');
    check(Number((await adminPool.query('SELECT count(*) FROM patients')).rows[0].count) === before, 'no patient row was deleted');
    const drugsBefore = Number((await adminPool.query('SELECT count(*) FROM drugs')).rows[0].count);
    const restrict = await (await api(doctor.cookie, '/api/dbms/constraints/test-restrict?drug_id=1', { method: 'DELETE' })).json();
    check(restrict.success === true && restrict.errorCode === '23503', 'RESTRICT demo shows SQLSTATE 23503');
    check(Number((await adminPool.query('SELECT count(*) FROM drugs')).rows[0].count) === drugsBefore, 'RESTRICT demo never deletes a drug');
    const patientsBeforeCheck = Number((await adminPool.query('SELECT count(*) FROM patients')).rows[0].count);
    for (const testType of ['PATIENT_SYNTHETIC', 'HOP_DEPTH', 'PAIR_ORDER']) {
      const r = await (await api(doctor.cookie, '/api/dbms/constraints/test-check', { method: 'POST', body: JSON.stringify({ testType }) })).json();
      check(r.success === true && r.errorCode === '23514', `CHECK demo ${testType} is rejected with SQLSTATE 23514`);
    }
    check(Number((await adminPool.query('SELECT count(*) FROM patients')).rows[0].count) === patientsBeforeCheck, 'CHECK demos leave no rows behind');

    console.log('\n>>> Procedure author comes from the session');
    const proc = await (await api(doctor.cookie, '/api/dbms/procedures/execute', {
      method: 'POST', body: JSON.stringify({ patientName: 'Marcus Chen', doctorUsername: 'admin', notes: 'hardening test' }),
    })).json();
    check(proc.success === true && proc.clinician === 'dr_sharma', 'a spoofed doctorUsername in the body is ignored');
    const author = await adminPool.query(`SELECT performed_by FROM risk_assessments WHERE assessment_notes = 'hardening test'`);
    check(author.rows.length >= 1 && author.rows.every((r) => r.performed_by === 'dr_sharma'), 'audit row records dr_sharma');
    await adminPool.query(`DELETE FROM risk_assessments WHERE assessment_notes = 'hardening test'`);

    console.log('\n>>> PostgreSQL role boundaries (database-enforced)');
    const insFinding = await adminPool.query(`INSERT INTO risk_assessments (patient_id, performed_by, max_hop_depth, total_active_medications, assessment_notes) VALUES (1,'hardening',1,2,'hardening rbac') RETURNING assessment_id`);
    const aid = insFinding.rows[0].assessment_id;
    await doctorPool.query(`INSERT INTO assessment_findings (assessment_id, drug_a_id, drug_b_id, hop_count, traversal_path, severity_level, evidence_sources, finding_type) VALUES ($1,1,4,1,'warfarin <-> amiodarone','Major','DDInter','DOCUMENTED_DIRECT')`, [aid]);
    check(true, 'doctor role may INSERT a finding');
    for (const [sql, label] of [
      [`UPDATE assessment_findings SET severity_level = 'Minor' WHERE assessment_id = ${aid}`, 'UPDATE on findings'],
      [`DELETE FROM assessment_findings WHERE assessment_id = ${aid}`, 'DELETE on findings'],
      [`UPDATE risk_assessments SET performed_by = 'x' WHERE assessment_id = ${aid}`, 'UPDATE on risk_assessments'],
      [`DELETE FROM risk_assessments WHERE assessment_id = ${aid}`, 'DELETE on risk_assessments'],
      [`DELETE FROM prescriptions WHERE prescription_id = 1`, 'DELETE on prescriptions'],
    ] as const) {
      let denied = false;
      try { await doctorPool.query(sql); } catch (e: any) { denied = e.code === '42501'; }
      check(denied, `doctor role is denied ${label} (SQLSTATE 42501)`);
    }
    await adminPool.query(`DELETE FROM risk_assessments WHERE assessment_id = $1`, [aid]);

    console.log('\n>>> BEFORE trigger');
    const trig = await (await api(doctor.cookie, '/api/dbms/triggers/before-demo', { method: 'POST' })).json();
    check(trig.success === true && trig.before.end_date === null, 'before the UPDATE the prescription has no end date');
    check(typeof trig.after.end_date === 'string' && trig.after.status === 'DISCONTINUED', 'the BEFORE trigger filled in end_date during the UPDATE');
    const leftovers = await adminPool.query(`SELECT count(*) FROM patients WHERE full_name = 'Before Trigger Demo'`);
    check(Number(leftovers.rows[0].count) === 0, 'trigger demo was rolled back');

    console.log('\n>>> Two-tier user creation (admin only)');
    const admin = await session('admin', requireEnv('SEED_ADMIN_PASSWORD'));
    const asDoctor = await api(doctor.cookie, '/api/admin/users', { method: 'POST', body: JSON.stringify({ username: 'sneaky_user', password: 'a-long-password-123', fullName: 'S', role: 'ADMIN' }) });  // secret-scan: allow (test input)
    check(asDoctor.status === 403, 'a doctor cannot create users');
    for (const reserved of ['postgres', 'app_admin_user', 'role_admin', 'pg_monitor']) {
      const r = await api(admin.cookie, '/api/admin/users', { method: 'POST', body: JSON.stringify({ username: reserved, password: 'a-long-password-123', fullName: 'X', role: 'DOCTOR' }) });  // secret-scan: allow (test input)
      check(r.status === 400, `reserved PostgreSQL role name "${reserved}" is refused`);
    }
    const weak = await api(admin.cookie, '/api/admin/users', { method: 'POST', body: JSON.stringify({ username: 'weak_pw_user', password: 'short', fullName: 'X', role: 'DOCTOR' }) });
    check(weak.status === 400, 'short passwords are refused');
    const uname = `probe_${Math.floor(Math.random() * 1e6)}`;
    const pw = `pw-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    const created = await api(admin.cookie, '/api/admin/users', { method: 'POST', body: JSON.stringify({ username: uname, password: pw, fullName: 'Probe User', role: 'DOCTOR' }) });
    check(created.status === 201, 'admin can create a user');
    createdUsers.push(uname);
    const role = await dbaPool.query(`SELECT rolcanlogin, rolsuper FROM pg_roles WHERE rolname = $1`, [uname]);
    check(role.rows.length === 1 && role.rows[0].rolcanlogin === true && role.rows[0].rolsuper === false, 'a real, non-superuser PostgreSQL login role was created');
    const dup = await api(admin.cookie, '/api/admin/users', { method: 'POST', body: JSON.stringify({ username: uname, password: pw, fullName: 'Probe User', role: 'DOCTOR' }) });
    check(dup.status === 409 || dup.status === 400, 'creating the same user twice is refused');
    const gone = await api(admin.cookie, `/api/admin/users?username=${uname}`, { method: 'DELETE' });
    check(gone.status === 200, 'admin can remove the probe user');
    createdUsers.pop();
    check((await dbaPool.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [uname])).rows.length === 0, 'the PostgreSQL role was dropped too');
    const protectedDelete = await api(admin.cookie, '/api/admin/users?username=dr_sharma', { method: 'DELETE' });
    check(protectedDelete.status === 400, 'seeded accounts cannot be deleted through the API');

    console.log('\n================================================================================');
    console.log(`ALL HARDENING TESTS PASSED: ${passed}/${total} checks verified`);
    console.log('================================================================================');
  } finally {
    for (const u of createdUsers) {
      await dbaPool.query(`DELETE FROM user_accounts WHERE username = $1`, [u]).catch(() => {});
    }
    await Promise.all([doctorPool.end(), adminPool.end(), dbaPool.end()]);
  }
}

main().catch((err) => { console.error('Hardening suite failed:', err); process.exit(1); });
