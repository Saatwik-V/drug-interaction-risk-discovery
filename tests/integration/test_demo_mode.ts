/**
 * tests/integration/test_demo_mode.ts
 *
 * The public demo (DEMO_MODE=true). Starts its own copy of the production build on port 3104
 * (demo mode on, small caps) and one on 3105 (demo mode off), seeds the demo doctor with the real
 * `npm run db:seed-users`, and checks: what the login page may show, the banner, the caps, login
 * throttling, and that a demo doctor cannot reach anything that runs DDL or DCL (CREATE USER,
 * graph edits) or delete data. Needs `npm run build`, seeded PostgreSQL, Neo4j (or the fake).
 * Everything it creates is removed again. Finishes with the demo browser test (Playwright).
 */
import '../../scripts/db/env';
import { spawnSync } from 'child_process';
import crypto from 'crypto';
import { Pool } from 'pg';
import { requireEnv } from '../../lib/config/env';
import { spawnApp, SpawnedApp } from '../support/spawn-app';

let passed = 0;
function check(condition: boolean, name: string, detail = '') {
  if (condition) { passed++; console.log(`  [PASS] ${name}`); }
  else { console.error(`  [FAIL] ${name}${detail ? ': ' + detail : ''}`); throw new Error(`Assertion failed: ${name}`); }
}

const json = { 'Content-Type': 'application/json' };
async function login(base: string, username: string, password: string, ip = '198.51.100.1') {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { ...json, 'x-forwarded-for': ip }, body: JSON.stringify({ username, password }),
  });
  return { res, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
const api = (base: string, cookie: string, path: string, init: RequestInit = {}) =>
  fetch(`${base}${path}`, { ...init, headers: { ...json, Cookie: cookie, ...(init.headers || {}) }, redirect: 'manual' });

async function main() {
  const dba = new Pool({ connectionString: requireEnv('DATABASE_URL') });
  const doctorDb = new Pool({ connectionString: requireEnv('DOCTOR_DATABASE_URL') });
  const demoPassword = `demo-${crypto.randomBytes(8).toString('hex')}`; // public by design, but unique per run
  const createdPatients: number[] = [];
  let demo: SpawnedApp | null = null;
  let plain: SpawnedApp | null = null;

  try {
    // --- seed with the real script ---------------------------------------------------------------
    console.log('>>> The seed script creates the demo doctor (and still creates the other accounts)');
    const seed = spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/db/seed-users.ts'], {
      env: { ...process.env, DEMO_MODE: 'true', DEMO_DOCTOR_PASSWORD: demoPassword }, encoding: 'utf8',
    });
    check(seed.status === 0 && /demo_doctor \(DOCTOR\)/.test(seed.stdout) && /admin \(ADMIN\)/.test(seed.stdout) && /dr_sharma/.test(seed.stdout), 'db:seed-users seeds demo_doctor next to admin and dr_sharma', seed.stderr);
    const rows = await dba.query(`SELECT role, password_hash FROM user_accounts WHERE username = 'demo_doctor';`);
    check(rows.rows[0]?.role === 'DOCTOR' && !rows.rows[0].password_hash.includes(demoPassword), 'demo_doctor has role DOCTOR and only a hash is stored');
    const before = await dba.query(`SELECT (SELECT count(*)::int FROM patients) AS patients,
                                           (SELECT count(*)::int FROM pg_roles WHERE rolname NOT LIKE 'pg\\_%') AS roles,
                                           (SELECT count(*)::int FROM user_accounts) AS users;`);
    const startPatients: number = before.rows[0].patients;

    demo = await spawnApp(3104, {
      DEMO_MODE: 'true', DEMO_DOCTOR_PASSWORD: demoPassword,
      DEMO_MAX_PATIENTS: String(startPatients + 2), DEMO_MAX_PRESCRIPTIONS_PER_PATIENT: '2', DEMO_MAX_ASSESSMENTS_PER_PATIENT: '2',
    });
    plain = await spawnApp(3105, {});
    const D = demo.base;

    // --- what the public sees --------------------------------------------------------------------
    console.log('\n>>> The login page and the banner');
    const info = await (await fetch(`${D}/api/demo/info`)).json();
    check(info.demo === true && info.account.username === 'demo_doctor' && info.account.password === demoPassword, 'anonymous visitors get the demo doctor login from /api/demo/info');
    const infoText = JSON.stringify(info);
    const privates = ['SEED_ADMIN_PASSWORD', 'SEED_DOCTOR_PASSWORD', 'JWT_SECRET', 'POSTGRES_PASSWORD', 'APP_ADMIN_DB_PASSWORD', 'APP_DOCTOR_DB_PASSWORD', 'NEO4J_PASSWORD']
      .map((k) => process.env[k]).filter((v): v is string => !!v);
    check(!privates.some((v) => infoText.includes(v)) && !/admin/i.test(infoText), 'the public response contains no admin account and no real secret');
    const plainInfo = await (await fetch(`${plain.base}/api/demo/info`)).json();
    check(plainInfo.demo === false && !JSON.stringify(plainInfo).includes(demoPassword), 'with DEMO_MODE off the endpoint says demo:false and shows nothing');
    const bannerText = 'Public demo with synthetic data. Not medical advice.';
    for (const path of ['/login', '/']) {
      const html = await (await fetch(`${D}${path}`)).text();
      check(html.includes(bannerText), `the banner is rendered on the server for ${path} in demo mode`);
    }
    check(!(await (await fetch(`${plain.base}/login`)).text()).includes(bannerText), 'and it is absent when DEMO_MODE is off');

    // --- login and throttling --------------------------------------------------------------------
    console.log('\n>>> Login and throttling');
    const good = await login(D, 'demo_doctor', demoPassword);
    check(good.res.status === 200 && (await good.res.json()).user.role === 'DOCTOR', 'the demo doctor signs in with the public password and is a DOCTOR');
    check((await login(D, 'demo_doctor', 'wrong-wrong-wrong', '198.51.100.2')).res.status === 401, 'a wrong password for the demo account is refused (401)');
    let last = 0;
    for (let i = 0; i < 7; i++) last = (await login(D, 'demo_doctor', 'wrong-wrong-wrong', '198.51.100.3')).res.status;
    check(last === 401, 'seven wrong guesses do not lock the public account (a stranger could otherwise lock out every visitor)');
    check((await login(D, 'demo_doctor', demoPassword, '198.51.100.3')).res.status === 200, 'the demo doctor can still sign in right after');
    let ipStatus = 0;
    for (let i = 0; i < 21; i++) ipStatus = (await login(D, `nobody_${crypto.randomBytes(4).toString('hex')}`, 'wrong-wrong-wrong', '198.51.100.4')).res.status;
    check(ipStatus === 429, 'throttling stays on: 21 failures from one address are answered with 429');
    check((await login(D, 'demo_doctor', demoPassword, '198.51.100.4')).res.status === 429, 'and that address is blocked even for the demo account');
    let sharma = 0;
    for (let i = 0; i < 6; i++) sharma = (await login(D, 'dr_sharma', 'wrong-wrong-wrong', '198.51.100.5')).res.status;
    check(sharma === 429, 'every other account keeps its per-username lockout (5 failures, then 429)');

    // --- the demo doctor cannot reach DDL / DCL / destructive features ---------------------------
    console.log('\n>>> A demo doctor cannot reach admin-only features');
    const doctor = good.cookie;
    const expect403 = async (label: string, method: string, path: string, body?: unknown) => {
      const res = await api(D, doctor, path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
      check(res.status === 403, `${label} is refused with 403`, `got ${res.status}`);
    };
    await expect403('listing application users', 'GET', '/api/admin/users');
    await expect403('creating a user (CREATE USER + GRANT)', 'POST', '/api/admin/users', { username: 'evil_login', password: 'a-long-enough-password', fullName: 'Evil', role: 'ADMIN' }); // secret-scan: allow (throw-away test value, the request is refused)
    await expect403('dropping a user (DROP USER)', 'DELETE', '/api/admin/users?username=dr_sharma');
    await expect403('reading engine roles and grants in DBMS Studio', 'GET', '/api/dbms/roles');
    await expect403('creating a graph edge', 'POST', '/api/neo4j/graph-rud', { drugA: 'warfarin', drugB: 'simvastatin' });
    await expect403('updating a graph edge', 'PUT', '/api/neo4j/graph-rud', { drugA: 'warfarin', drugB: 'amiodarone', severity: 'Minor' });
    await expect403('deleting a graph edge', 'DELETE', '/api/neo4j/graph-rud?drug_a=warfarin&drug_b=amiodarone');
    await expect403('deleting a patient', 'DELETE', '/api/patients?full_name=Robert%20Vance');
    await expect403('hard-deleting a prescription', 'DELETE', '/api/prescriptions?prescription_id=1');
    const adminPage = await fetch(`${D}/admin`, { headers: { Cookie: doctor }, redirect: 'manual' });
    check([302, 307, 308].includes(adminPage.status) && /\/dashboard\?forbidden=admin/.test(adminPage.headers.get('location') || ''), 'the Admin console page redirects a doctor to the dashboard');
    const after = await dba.query(`SELECT (SELECT count(*)::int FROM pg_roles WHERE rolname NOT LIKE 'pg\\_%') AS roles, (SELECT count(*)::int FROM user_accounts) AS users, (SELECT count(*)::int FROM pg_roles WHERE rolname = 'evil_login') AS evil;`);
    check(after.rows[0].roles === before.rows[0].roles && after.rows[0].users === before.rows[0].users && after.rows[0].evil === 0, 'no PostgreSQL role and no account was created by those attempts');

    console.log('\n>>> ... and PostgreSQL itself refuses DDL and DCL to the doctor login');
    for (const [label, sql] of [
      ['CREATE ROLE', 'CREATE ROLE sneaky_role LOGIN PASSWORD \'abc123def456\''],
      ['CREATE TABLE', 'CREATE TABLE sneaky_table (id int)'],
      ['GRANT role_admin to itself', 'GRANT role_admin TO app_doctor_user'],
      ['read user_accounts', 'SELECT password_hash FROM user_accounts'],
      ['DELETE FROM patients', 'DELETE FROM patients WHERE patient_id = -1'],
    ] as const) {
      let code = '';
      try { await doctorDb.query(sql); } catch (e) { code = (e as { code?: string }).code ?? 'error'; }
      check(code === '42501', `app_doctor_user is denied: ${label} (SQLSTATE 42501)`, `got "${code}"`);
    }

    // --- the caps --------------------------------------------------------------------------------
    console.log('\n>>> Caps keep visitors from filling the database');
    const newPatient = (n: string) => ({ fullName: `Demo Cap ${n} ${Date.now()}`, mrn: `CAP-${n}-${crypto.randomBytes(3).toString('hex')}`, gender: 'Other', dateOfBirth: '1990-01-01' });
    const p1 = await api(D, doctor, '/api/patients', { method: 'POST', body: JSON.stringify(newPatient('A')) });
    const p1Body = await p1.json();
    check(p1.status === 201, 'patient 1 of the 2 free slots is created');
    createdPatients.push(p1Body.data.patient_id);

    const rx = (patientId: number, drugId: number) => api(D, doctor, '/api/prescriptions', { method: 'POST', body: JSON.stringify({ patientId, drugId, dosage: '5 mg', frequency: 'Once daily' }) });
    check((await rx(p1Body.data.patient_id, 1)).status === 201 && (await rx(p1Body.data.patient_id, 4)).status === 201, 'two prescriptions (the per-patient cap) are accepted');
    const third = await rx(p1Body.data.patient_id, 2);
    const thirdBody = await third.json();
    check(third.status === 409 && thirdBody.code === 'DEMO_LIMIT' && /Demo limit reached.*at most 2 prescriptions/.test(thirdBody.error), 'the third prescription gets 409 with a friendly demo-limit message', JSON.stringify(thirdBody));
    check((await dba.query('SELECT count(*)::int AS n FROM prescriptions WHERE patient_id = $1', [p1Body.data.patient_id])).rows[0].n === 2, 'and nothing was inserted');
    const noPatientRx = await rx(2147483000, 2);
    check(noPatientRx.status === 404, 'a prescription for a patient that does not exist still gets the normal 404, not a demo-limit message');

    const analyze = () => api(D, doctor, `/api/patients/${p1Body.data.patient_id}/analyze-risk`, { method: 'POST', body: JSON.stringify({ maxHopDepth: 2 }) });
    const a1 = await (await analyze()).json(), a2 = await (await analyze()).json(), a3Res = await analyze();
    const a3 = await a3Res.json();
    check(a1.data.assessment_id > 0 && a2.data.assessment_id > 0, 'two risk assessments are saved (the per-patient cap)');
    check(a3Res.status === 200 && a3.data.assessment_id === null && /not saved/.test(a3.data.notice) && a3.data.summary.direct_interaction_count >= 1, 'the third analysis still runs and is shown, but is not saved, and says so');
    check((await dba.query('SELECT count(*)::int AS n FROM risk_assessments WHERE patient_id = $1', [p1Body.data.patient_id])).rows[0].n === 2, 'only two assessments are stored');
    const proc = await api(D, doctor, '/api/dbms/procedures/execute', { method: 'POST', body: JSON.stringify({ patientId: p1Body.data.patient_id }) });
    check(proc.status === 409 && (await proc.json()).code === 'DEMO_LIMIT', 'the Studio procedure that saves an assessment is refused with 409 at the cap');

    const p2 = await api(D, doctor, '/api/patients', { method: 'POST', body: JSON.stringify(newPatient('B')) });
    const p2Body = await p2.json();
    check(p2.status === 201, 'patient 2 of the 2 free slots is created');
    createdPatients.push(p2Body.data.patient_id);
    const p3 = await api(D, doctor, '/api/patients', { method: 'POST', body: JSON.stringify(newPatient('C')) });
    const p3Body = await p3.json();
    check(p3.status === 409 && p3Body.code === 'DEMO_LIMIT' && /Demo limit reached.*at most \d+ patients/.test(p3Body.error), 'the next patient gets 409 with a friendly demo-limit message', JSON.stringify(p3Body));
    check((await dba.query('SELECT count(*)::int AS n FROM patients')).rows[0].n === startPatients + 2, 'the patients table stopped at the cap');
    const sandbox = await api(D, doctor, '/api/dbms/constraints/test-cascade', { method: 'POST' });
    check(sandbox.status === 409 && (await sandbox.json()).code === 'DEMO_LIMIT', 'the Studio cascade demo cannot be used to get around the patient cap');

    // The same actions are unlimited when demo mode is off (nothing changed for local use).
    const plainLogin = await login(plain.base, 'dr_sharma', requireEnv('SEED_DOCTOR_PASSWORD'), '198.51.100.9');
    const unlimited = await api(plain.base, plainLogin.cookie, '/api/patients', { method: 'POST', body: JSON.stringify(newPatient('D')) });
    const unlimitedBody = await unlimited.json();
    if (unlimitedBody.data?.patient_id) createdPatients.push(unlimitedBody.data.patient_id);
    check(unlimited.status === 201, 'with DEMO_MODE off the same request is accepted: no cap applies');

    // --- browser ---------------------------------------------------------------------------------
    console.log('\n>>> Browser: login box, banner, friendly message in the Add patient form');
    const pw = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '-c', 'playwright.demo.config.ts'], {
      env: { ...process.env, TEST_BASE_URL: D, DEMO_DOCTOR_PASSWORD: demoPassword }, encoding: 'utf8',
    });
    console.log(pw.stdout.split('\n').filter((l) => l.trim()).map((l) => '    ' + l).join('\n'));
    check(pw.status === 0, 'the Playwright demo tests pass (desktop and mobile)', pw.stderr.slice(-600));
    const m = /(\d+) passed/.exec(pw.stdout);
    passed += m ? Number(m[1]) - 1 : 0; // the check() above already counted one

    console.log('\n================================================================================');
    console.log(`ALL DEMO-MODE TESTS PASSED: ${passed}/${passed} checks verified`);
    console.log('================================================================================');
  } finally {
    if (createdPatients.length) await dba.query('DELETE FROM patients WHERE patient_id = ANY($1::int[])', [createdPatients]).catch(() => {});
    await dba.query(`DELETE FROM user_accounts WHERE username = 'demo_doctor'`).catch(() => {});
    await demo?.stop();
    await plain?.stop();
    await dba.end();
    await doctorDb.end();
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
