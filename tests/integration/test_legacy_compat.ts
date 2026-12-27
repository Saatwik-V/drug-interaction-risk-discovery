/**
 * tests/integration/test_legacy_compat.ts
 *
 * The deployed application against the databases that are LIVE today, before the owner reseeds them: PostgreSQL with the
 * pre-v2 schema (no patients.primary_doctor, ddi_pairs.note or audit_log), 10 drugs, 9 documented pairs, 4 patients and
 * only the accounts `admin` and `demo_doctor`; and a graph with no enzyme or transporter nodes. Every v2 endpoint must
 * answer with a limited result and a clear message, never a 500, and the original product story must still work.
 *
 * The old databases are rebuilt from tests/fixtures/legacy-v1 (pre-v2 schema files) and the test-only fake graph in its
 * "legacy" shape, in a throw-away database that is dropped again at the end. The real Cypher is not run here (no Neo4j in
 * the sandbox); CI runs the same queries against a real Neo4j for the reseeded shape, and the pre-v2 graph shape is only
 * simulated by the fake.
 */
import '../../scripts/db/env';
import crypto from 'crypto';
import { spawnApp, SpawnedApp } from '../support/spawn-app';
import { startLegacyStack, LegacyStack } from '../support/legacy-stack';
import { requireEnv } from '../../lib/config/env';

let passed = 0;
function check(condition: boolean, name: string, detail = '') {
  if (condition) { passed++; console.log(`  [PASS] ${name}`); }
  else { console.error(`  [FAIL] ${name}${detail ? ': ' + detail : ''}`); throw new Error(`Assertion failed: ${name}`); }
}

const json = { 'Content-Type': 'application/json' };
async function login(base: string, username: string, password: string, ip: string) {
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { ...json, 'x-forwarded-for': ip }, body: JSON.stringify({ username, password }) });
  return { res, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
const api = (base: string, cookie: string, path: string, init: RequestInit = {}) =>
  fetch(`${base}${path}`, { ...init, headers: { ...json, ...(cookie ? { Cookie: cookie } : {}), ...(init.headers || {}) }, redirect: 'manual' });

async function main() {
  const demoPassword = `demo-${crypto.randomBytes(8).toString('hex')}`;
  const adminPassword = requireEnv('SEED_ADMIN_PASSWORD');
  let stack: LegacyStack | undefined;
  let app: SpawnedApp | undefined;
  try {
    console.log('>>> Building the pre-v2 databases (throw-away)');
    stack = await startLegacyStack({ admin: adminPassword, demo: demoPassword });
    const q = (sql: string, params: unknown[] = []) => stack!.owner.query(sql, params);
    const shape = (await q(`SELECT
        (SELECT count(*)::int FROM drugs) AS drugs, (SELECT count(*)::int FROM ddi_pairs) AS pairs, (SELECT count(*)::int FROM patients) AS patients,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'patients' AND column_name = 'primary_doctor') AS has_primary_doctor,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'ddi_pairs' AND column_name = 'note') AS has_note,
        to_regclass('public.audit_log') IS NOT NULL AS has_audit,
        (SELECT array_agg(username ORDER BY username) FROM user_accounts) AS accounts`)).rows[0];
    check(shape.drugs === 10 && shape.pairs === 9 && shape.patients === 4 && !shape.has_primary_doctor && !shape.has_note && !shape.has_audit && shape.accounts.join() === 'admin,demo_doctor',
      'the fixture is the pre-v2 shape: 10 drugs, 9 pairs, 4 patients, no new columns or tables, only admin and demo_doctor', JSON.stringify(shape));

    app = await spawnApp(3120, { ...stack.env, DEMO_MODE: 'true', DEMO_DOCTOR_PASSWORD: demoPassword });
    const B = app.base;

    console.log('\n>>> Public endpoints');
    const accRes = await fetch(`${B}/api/demo/accounts`);
    const acc = (await accRes.json()).data;
    check(accRes.status === 200 && acc.accounts.length === 1 && acc.accounts[0].username === 'demo_doctor' && acc.accounts[0].patientCount === undefined, 'GET /api/demo/accounts lists only the accounts that exist (demo_doctor), without a patient count');
    check(acc.password === demoPassword && acc.restrictions.length >= 3, 'and still carries the public password and the restrictions');
    const st = await (await fetch(`${B}/api/system/status`)).json();
    check(st.overall === 'operational' && st.services[1].detail.drugs === 10 && st.services[1].detail.pairs === 9 && st.services[2].detail.drugs === 10 && st.services[2].detail.enzymesAndTransporters === 0, 'GET /api/system/status reports the small live data honestly');
    check(/original small seed/.test(st.services[2].note ?? ''), 'and says the graph still holds the original small seed');
    const quality = await fetch(`${B}/api/system/quality`);
    check(quality.status === 200, 'GET /api/system/quality answers');

    console.log('\n>>> The demo doctor on the old data');
    const doc = await login(B, 'demo_doctor', demoPassword, '203.0.113.201');
    check(doc.res.status === 200, 'demo_doctor signs in');
    check((await login(B, 'demo_admin', demoPassword, '203.0.113.202')).res.status === 401, 'demo_admin does not exist yet: sign-in is a plain 401');
    const patients = (await (await api(B, doc.cookie, '/api/patients')).json()).data;
    check(Array.isArray(patients) && patients.length === 4, 'the four original patients are listed');
    const mine = await api(B, doc.cookie, '/api/patients?doctor=me');
    check(mine.status === 200 && (await mine.json()).data.length === 4, '?doctor=me falls back to every patient (no panel column yet), not an error');

    const drugs = (await (await api(B, doc.cookie, '/api/drugs?q=war')).json()).data.drugs;
    check(drugs.length === 1 && drugs[0].name === 'warfarin' && drugs[0].interactionCount === 3, 'GET /api/drugs searches the 10 drugs');
    const empty = (await (await api(B, doc.cookie, '/api/drugs?q=apixaban')).json()).data.drugs;
    check(empty.length === 0, 'a drug that is not in the old data is simply not found');

    console.log('\n>>> Graph neighbourhood on a graph without enzyme nodes');
    const n1 = await api(B, doc.cookie, '/api/graph/neighborhood?drugs=1&hops=2');
    const nb = (await n1.json()).data;
    check(n1.status === 200 && nb.nodes.length >= 4 && nb.edges.length >= 4 && nb.edges.every((e: { documented: boolean; type: string }) => e.documented && e.type === 'INTERACTS_WITH') && nb.nodes.every((n: { kind: string }) => n.kind === 'drug'), 'one drug, two hops: documented drug-to-drug edges only, no enzyme nodes, no error');
    const n2 = await api(B, doc.cookie, '/api/graph/neighborhood?drugs=4,5&hops=1');
    const nb2 = (await n2.json()).data;
    check(n2.status === 200 && nb2.edges.every((e: { documented: boolean }) => e.documented), 'two drugs: no hypothesis edges, 200');
    const n3 = await api(B, doc.cookie, '/api/graph/neighborhood?drugs=25');
    check(n3.status === 404, 'a drug the old graph does not have is a clean 404');

    console.log('\n>>> Risk analysis: the original story still works');
    const robert = (await q(`SELECT patient_id FROM patients WHERE full_name = 'Robert Vance'`)).rows[0].patient_id as number;
    const ra = await api(B, doc.cookie, `/api/patients/${robert}/analyze-risk`, { method: 'POST', body: JSON.stringify({ maxHopDepth: 3 }) });
    const rb = (await ra.json()).data;
    check(ra.status === 200 && rb.summary.direct_interaction_count === 2 && rb.multi_hop_candidates.length === 1 && rb.multi_hop_candidates[0].nodes.join(' -> ') === 'warfarin -> amiodarone -> simvastatin', 'Robert Vance at depth 3: warfarin -> amiodarone -> simvastatin is found');
    check(Array.isArray(rb.enzyme_hypotheses) && rb.enzyme_hypotheses.length === 0 && rb.summary.hypothesis_count === 0, 'no hypotheses (no enzyme data yet) and an empty list, not an error');
    check(rb.multi_hop_candidates[0].edge_notes.every((n: unknown) => n === null) && typeof rb.timings.totalMs === 'number', 'edges without a note have null notes; timings are present', JSON.stringify([rb.multi_hop_candidates[0].edge_notes, rb.timings]));
    const p4 = (await q(`SELECT patient_id FROM patients WHERE full_name = 'Sarah Jenkins'`)).rows[0].patient_id as number;
    const r4 = await api(B, doc.cookie, `/api/patients/${p4}/analyze-risk`, { method: 'POST', body: JSON.stringify({ maxHopDepth: 2 }) });
    check(r4.status === 200 && (await r4.json()).data.direct_findings.length === 1, 'a second patient is analysed too');

    console.log('\n>>> Adding and removing medicines, adding a patient');
    const add = await api(B, doc.cookie, '/api/prescriptions', { method: 'POST', body: JSON.stringify({ patientId: p4, drugId: 8, dosage: '5 mg', frequency: 'Once daily' }) });
    const addBody = await add.json();
    check(add.status === 201 && addBody.data.prescription_id > 0, 'a medicine can be added');
    const del = await api(B, doc.cookie, `/api/prescriptions/${addBody.data.prescription_id}`, { method: 'DELETE' });
    const gone = (await q('SELECT 1 FROM prescriptions WHERE prescription_id = $1', [addBody.data.prescription_id])).rows.length === 0;
    check(del.status === 200 && gone, 'DELETE /api/prescriptions/[id] removes it even though there is no audit table yet');
    check((await api(B, doc.cookie, `/api/prescriptions/${addBody.data.prescription_id}`, { method: 'DELETE' })).status === 404, 'removing it again is a 404');
    const newPatient = await api(B, doc.cookie, '/api/patients', { method: 'POST', body: JSON.stringify({ fullName: `Legacy Test ${Date.now()}`, mrn: `LG-${crypto.randomBytes(3).toString('hex')}`, gender: 'Other', dateOfBirth: '1990-01-01' }) });
    check(newPatient.status === 201, 'a patient can be added (no panel column to fill)');

    console.log('\n>>> The real administrator on the old data');
    const admin = await login(B, 'admin', adminPassword, '203.0.113.203');
    check(admin.res.status === 200, 'admin signs in');
    const audit = await api(B, admin.cookie, '/api/admin/audit');
    const auditBody = await audit.json();
    check(audit.status === 200 && auditBody.data.available === false && auditBody.data.entries.length === 0, 'GET /api/admin/audit: 200, available:false, no entries (no audit table yet)');
    const metrics = await api(B, admin.cookie, '/api/admin/metrics');
    const mb = (await metrics.json()).data;
    check(metrics.status === 200 && mb.postgres.drugs === 10 && mb.graph.drugs === 10, 'GET /api/admin/metrics answers with the small counts');
    check((await api(B, admin.cookie, '/api/admin/grants')).status === 200 && (await api(B, admin.cookie, '/api/admin/users')).status === 200, 'grants and users are readable');
    check((await api(B, admin.cookie, '/api/dbms/roles')).status === 200 && (await api(B, admin.cookie, '/api/dbms/schema')).status === 200, 'the DBMS studio screens still answer');

    console.log('\n================================================================================');
    console.log(`ALL LEGACY-COMPATIBILITY TESTS PASSED: ${passed}/${passed} checks verified`);
    console.log('================================================================================');
  } finally {
    await app?.stop();
    await stack?.stop();
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
