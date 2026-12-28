/**
 * tests/integration/test_v2_api.ts
 *
 * The v2 data and backend work, end to end against a real PostgreSQL and the graph (real Neo4j in CI, the test-only
 * fake locally): the demo accounts, drug search, graph neighbourhood, doctor-owned prescription removal, the demo
 * administrator's restrictions, the admin read-only screens, hypotheses vs documented findings, timings, and the public
 * status and quality endpoints with their failure modes. Starts its own copies of the production build (demo mode on,
 * demo mode off, graph unreachable). Needs `npm run build`, a seeded database (`npm run db:setup`), the seeded graph.
 * Everything it creates is removed again.
 */
import '../../scripts/db/env';
import { spawnSync } from 'child_process';
import crypto from 'crypto';
import { Pool } from 'pg';
import { requireEnv } from '../../lib/config/env';
import { spawnApp, SpawnedApp } from '../support/spawn-app';
import { loadDataset } from '../../lib/curated/dataset';

let passed = 0;
function check(condition: boolean, name: string, detail = '') {
  if (condition) { passed++; console.log(`  [PASS] ${name}`); }
  else { console.error(`  [FAIL] ${name}${detail ? ': ' + detail : ''}`); throw new Error(`Assertion failed: ${name}`); }
}

const json = { 'Content-Type': 'application/json' };
async function login(base: string, username: string, password: string, ip = '203.0.113.1') {
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { ...json, 'x-forwarded-for': ip }, body: JSON.stringify({ username, password }) });
  return { res, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
const api = (base: string, cookie: string, path: string, init: RequestInit = {}) =>
  fetch(`${base}${path}`, { ...init, headers: { ...json, ...(cookie ? { Cookie: cookie } : {}), ...(init.headers || {}) }, redirect: 'manual' });

async function main() {
  const ds = loadDataset();
  const dba = new Pool({ connectionString: requireEnv('DATABASE_URL') });
  const demoPassword = `demo-${crypto.randomBytes(8).toString('hex')}`;
  const createdPatients: number[] = [];
  const createdUsers: string[] = [];
  const apps: SpawnedApp[] = [];
  const patientId = async (name: string) => (await dba.query('SELECT patient_id FROM patients WHERE full_name = $1', [name])).rows[0]?.patient_id as number;

  try {
    console.log('>>> Seeding the demo accounts with the real script');
    const seed = spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/db/seed-users.ts'], {
      env: { ...process.env, DEMO_MODE: 'true', DEMO_DOCTOR_PASSWORD: demoPassword }, encoding: 'utf8',
    });
    const names = ds.accounts.map((a) => a.username);
    check(seed.status === 0 && names.every((n) => seed.stdout.includes(`${n} (`)), 'db:seed-users creates all five demo logins', seed.stderr);
    const roles = await dba.query(`SELECT username, role FROM user_accounts WHERE username = ANY($1::text[]) ORDER BY username`, [names]);
    check(roles.rows.length === 5 && roles.rows.find((r) => r.username === 'demo_admin')?.role === 'ADMIN' && roles.rows.filter((r) => r.role === 'DOCTOR').length === 4, 'four DOCTOR accounts and one ADMIN account');

    const demo = await spawnApp(3106, { DEMO_MODE: 'true', DEMO_DOCTOR_PASSWORD: demoPassword });
    const plain = await spawnApp(3107, {});
    const down = await spawnApp(3108, { NEO4J_URI: 'bolt://127.0.0.1:1', DEMO_MODE: 'true', DEMO_DOCTOR_PASSWORD: demoPassword });
    apps.push(demo, plain, down);
    const D = demo.base;

    // ---------------------------------------------------------------- demo accounts
    console.log('\n>>> GET /api/demo/accounts');
    const acc = await fetch(`${D}/api/demo/accounts`);
    const accBody = (await acc.json()).data;
    check(acc.status === 200 && accBody.accounts.length === 5 && accBody.password === demoPassword, 'public, five accounts and the public demo password');
    check(Array.isArray(accBody.restrictions) && accBody.restrictions.length >= 3 && accBody.restrictions.every((r: unknown) => typeof r === 'string'), 'plain-language restrictions are included');
    const doctors = accBody.accounts.filter((a: { role: string }) => a.role === 'DOCTOR');
    check(doctors.length === 4 && doctors.every((a: { patientCount: number; title: string; blurb: string; displayName: string }) => a.patientCount >= 6 && a.title && a.blurb && a.displayName), 'every doctor has a title, a blurb and a patient count');
    check(accBody.accounts.find((a: { username: string }) => a.username === 'demo_admin').patientCount === undefined, 'the administrator has no patient count');
    const accText = JSON.stringify(accBody);
    const privates = ['SEED_ADMIN_PASSWORD', 'SEED_DOCTOR_PASSWORD', 'JWT_SECRET', 'APP_ADMIN_DB_PASSWORD', 'APP_DOCTOR_DB_PASSWORD', 'NEO4J_PASSWORD'].map((k) => process.env[k]).filter((v): v is string => !!v);
    check(!privates.some((v) => accText.includes(v)) && !accText.includes('password_hash'), 'no real secret and no hash in the response');
    const off = await fetch(`${plain.base}/api/demo/accounts`);
    check(off.status === 404 && !(await off.text()).includes(demoPassword), 'with DEMO_MODE off the endpoint is a 404 and shows nothing');
    const sessions: Record<string, string> = {};
    for (const a of ds.accounts) {
      const r = await login(D, a.username, demoPassword, `203.0.113.${10 + names.indexOf(a.username)}`);
      sessions[a.username] = r.cookie;
      const b = await r.res.json();
      check(r.res.status === 200 && b.user.role === a.role, `${a.username} signs in with the shared demo password as ${a.role}`);
    }
    let last = 0;
    for (let i = 0; i < 7; i++) last = (await login(D, 'dr_okafor', 'wrong-wrong-wrong', '203.0.113.60')).res.status;
    check(last === 401 && (await login(D, 'dr_okafor', demoPassword, '203.0.113.60')).res.status === 200, 'seven wrong guesses do not lock a public demo account');
    let adminLast = 0;
    for (let i = 0; i < 7; i++) adminLast = (await login(D, 'demo_admin', 'wrong-wrong-wrong', '203.0.113.61')).res.status;
    check(adminLast === 401 && (await login(D, 'demo_admin', demoPassword, '203.0.113.61')).res.status === 200, 'nor the demo administrator');

    // ---------------------------------------------------------------- panels
    console.log('\n>>> Patients per doctor');
    const iyer = sessions['dr_iyer'];
    const mine = (await (await api(D, iyer, '/api/patients?doctor=me')).json()).data;
    check(mine.length === ds.patients.filter((p) => p.primaryDoctor === 'dr_iyer').length && mine.every((p: { primary_doctor: string }) => p.primary_doctor === 'dr_iyer'), '?doctor=me lists only the signed-in doctor\'s panel');
    const theirs = (await (await api(D, iyer, '/api/patients?doctor=dr_okafor')).json()).data;
    check(theirs.length === ds.patients.filter((p) => p.primaryDoctor === 'dr_okafor').length, '?doctor=<username> lists another doctor\'s panel');
    const all = (await (await api(D, iyer, '/api/patients')).json()).data;
    check(all.length >= 36 && all.every((p: { active_medication_count: number }) => typeof p.active_medication_count === 'number'), 'without the filter every patient is listed');
    check((await api(D, iyer, '/api/patients?doctor=bad%20name')).status === 400, 'a malformed doctor filter is a 400');
    const created = await api(D, sessions['dr_lindqvist'], '/api/patients', { method: 'POST', body: JSON.stringify({ fullName: `V2 Panel Test ${Date.now()}`, mrn: `V2-${crypto.randomBytes(3).toString('hex')}`, gender: 'Other', dateOfBirth: '1990-01-01' }) });
    const createdBody = await created.json();
    if (createdBody.data?.patient_id) createdPatients.push(createdBody.data.patient_id);
    check(created.status === 201 && createdBody.data.primary_doctor === 'dr_lindqvist', 'a patient added by a doctor joins that doctor\'s panel');

    // ---------------------------------------------------------------- drug search
    console.log('\n>>> GET /api/drugs');
    check((await api(D, '', '/api/drugs?q=war')).status === 401, 'login required');
    const s1 = (await (await api(D, iyer, '/api/drugs?q=WAR&limit=5')).json()).data.drugs;
    check(s1[0].name === 'warfarin' && typeof s1[0].id === 'number' && typeof s1[0].therapeuticClass === 'string', 'case-insensitive prefix match, shaped like the contract');
    const warfarinPairs = (await dba.query('SELECT count(*)::int AS n FROM ddi_pairs WHERE drug_a_id = 1 OR drug_b_id = 1')).rows[0].n;
    check(s1[0].interactionCount === warfarinPairs && warfarinPairs > 3, 'interactionCount is the number of documented pairs');
    const sub = (await (await api(D, iyer, '/api/drugs?q=statin&limit=25')).json()).data.drugs;
    check(sub.length >= 3 && sub.every((d: { name: string }) => d.name.includes('statin')), 'substring matches too');
    const mixed = (await (await api(D, iyer, '/api/drugs?q=ol&limit=25')).json()).data.drugs.map((d: { name: string }) => d.name);
    const firstSub = mixed.findIndex((n: string) => !n.startsWith('ol'));
    check(mixed.length > 3 && (firstSub === -1 || mixed.slice(firstSub).every((n: string) => !n.startsWith('ol'))), 'prefix matches are listed before substring matches');
    check((await (await api(D, iyer, '/api/drugs?limit=25')).json()).data.drugs.length === 25, 'the limit is capped at 25');
    check((await (await api(D, iyer, '/api/drugs?limit=9999')).json()).data.drugs.length === 25, 'a larger limit is lowered to 25');
    check((await (await api(D, iyer, '/api/drugs?q=%25')).json()).data.drugs.length === 0, 'a LIKE wildcard in the text is matched literally');
    for (const bad of ['limit=0', 'limit=abc', 'limit=-2']) check((await api(D, iyer, `/api/drugs?${bad}`)).status === 400, `${bad} is a 400`);
    check((await (await api(D, iyer, `/api/drugs?q=${encodeURIComponent("x' OR 1=1 --")}`)).json()).data.drugs.length === 0, 'SQL in the text is just text');

    // ---------------------------------------------------------------- neighbourhood
    console.log('\n>>> GET /api/graph/neighborhood');
    check((await api(D, '', '/api/graph/neighborhood?drugs=1')).status === 401, 'login required');
    const n1 = (await (await api(D, iyer, '/api/graph/neighborhood?drugs=1&hops=1&limit=300')).json()).data;
    check(n1.centers[0] === 'drug:1' && n1.hops === 1 && n1.truncated === true, 'centres, hops and truncated are reported (warfarin has far more than 12 pairs, so the budget cuts it)');
    check(n1.hopSummary.length === 1 && n1.hopSummary[0].shown === 12 && n1.hopSummary[0].available > 12 && n1.perCenter === 12 && n1.nodeCeiling === 80 && n1.severities.join() === 'Major,Moderate', 'hopSummary reports 12 shown of the real total, the budget, the ceiling and the default severity filter');
    check(n1.centerSummary[0].label === 'warfarin' && n1.centerSummary[0].shown === 12 && n1.centerSummary[0].available === n1.hopSummary[0].available, 'centerSummary says how many of this drug\'s interactions are shown');
    check(n1.edges.filter((e: { type: string; severity?: string }) => e.type === 'INTERACTS_WITH').every((e: { severity?: string }) => e.severity === 'Major' || e.severity === 'Moderate'), 'minor and unrated pairs are hidden unless asked for');
    const nAll = (await (await api(D, iyer, '/api/graph/neighborhood?drugs=1&hops=1&severity=major,moderate,minor,unrated&perCenter=48')).json()).data;
    check(nAll.hopSummary[0].shown === 48 && nAll.hopSummary[0].available > n1.hopSummary[0].available, 'severity=...,minor,unrated raises the available count, perCenter=48 raises what is shown');
    const n3x = (await (await api(D, iyer, '/api/graph/neighborhood?drugs=1&hops=3')).json()).data;
    check(n3x.hopSummary.length === 3 && n3x.hopSummary.every((h: { shown: number }) => h.shown > 0) && n3x.nodes.filter((n: { kind: string }) => n.kind === 'drug').length <= 80, 'three hops: every hop adds drugs (none is starved) and the 80-drug ceiling holds');
    check(n1.nodes.find((n: { id: string }) => n.id === 'drug:1').hop === 0 && n1.nodes.some((n: { kind: string }) => n.kind === 'enzyme'), 'the centre is hop 0 and enzymes appear as nodes');
    check(n1.edges.some((e: { type: string; documented: boolean; severity: string }) => e.type === 'INTERACTS_WITH' && e.documented && e.severity === 'Major'), 'documented interactions carry their severity');
    check(n1.edges.every((e: { documented: boolean }) => e.documented === true), 'a single-drug view contains documented edges only');
    const n3 = (await (await api(D, iyer, '/api/graph/neighborhood?drugs=1&hops=3&limit=60')).json()).data;
    check(n3.edges.length === 60 && n3.truncated === true, 'limit bounds the result and says it was cut');
    const idOf = (name: string) => ds.drugs.find((d) => d.name === name)!.id;
    const two = (await (await api(D, iyer, `/api/graph/neighborhood?drugs=${idOf('amiodarone')},${idOf('digoxin')}&hops=1`)).json()).data;
    const inferred = two.edges.filter((e: { documented: boolean }) => !e.documented);
    check(inferred.length >= 1 && inferred.every((e: { viaEnzyme: string }) => !!e.viaEnzyme), 'two drugs: inferred edges are marked documented:false and name the shared enzyme or transporter');
    check(two.edges.filter((e: { documented: boolean }) => e.documented).every((e: { id: string }) => !e.id.startsWith('hyp:')), 'documented edges are never inferred ones');
    for (const bad of ['', 'drugs=abc', 'drugs=1&hops=4', 'drugs=1&hops=0', 'drugs=1&limit=0', 'drugs=1,2,3,4,5,6,7,8,9', 'drugs=1&severity=', 'drugs=1&severity=severe', 'drugs=1&perCenter=0', 'drugs=1&perCenter=49']) {
      check((await api(D, iyer, `/api/graph/neighborhood?${bad}`)).status === 400, `"${bad}" is a 400`);
    }
    check((await api(D, iyer, '/api/graph/neighborhood?drugs=99999')).status === 404, 'a drug that does not exist is a 404');
    const downLogin = await login(down.base, 'dr_iyer', demoPassword, '203.0.113.70');
    const gdown = await api(down.base, downLogin.cookie, '/api/graph/neighborhood?drugs=1');
    const gdownBody = await gdown.json();
    check(gdown.status === 503 && gdownBody.code === 'GRAPH_UNAVAILABLE' && gdown.headers.get('retry-after') !== null, 'graph unreachable: 503 GRAPH_UNAVAILABLE with Retry-After');

    // ---------------------------------------------------------------- risk analysis
    console.log('\n>>> Documented chains, hypotheses and timings');
    const robert = await patientId('Robert Vance');
    const ra = await api(D, sessions['demo_doctor'], `/api/patients/${robert}/analyze-risk`, { method: 'POST', body: JSON.stringify({ maxHopDepth: 3 }) });
    const rb = (await ra.json()).data;
    check(rb.summary.direct_interaction_count === 3 && rb.direct_findings.filter((f: { severity_level: string }) => f.severity_level === 'Major').length === 2 && rb.multi_hop_candidates.length === 1, 'Robert Vance at depth 3: two Major documented pairs, the Minor warfarin-simvastatin pair, and one chain', JSON.stringify(rb.summary));
    check(rb.multi_hop_candidates[0].nodes.join(' -> ') === 'warfarin -> amiodarone -> simvastatin' && rb.multi_hop_candidates[0].pathway_id === 'doc:1>4>5' && rb.multi_hop_candidates[0].documented === true, 'the showcase pathway warfarin -> amiodarone -> simvastatin is documented and has a stable id');
    check(typeof rb.timings.postgresMs === 'number' && typeof rb.timings.neo4jMs === 'number' && rb.timings.totalMs >= rb.timings.neo4jMs && rb.timings.neo4jMs >= 0, 'timings are real measurements');
    check(/postgres;dur=\d+, neo4j;dur=\d+, total;dur=\d+/.test(ra.headers.get('server-timing') || ''), 'and are sent as a Server-Timing header');
    const d1 = (await (await api(D, sessions['demo_doctor'], `/api/patients/${robert}/analyze-risk`, { method: 'POST', body: JSON.stringify({ maxHopDepth: 1 }) })).json()).data;
    check(d1.graph_status === 'skipped' && d1.multi_hop_candidates.length === 0 && d1.enzyme_hypotheses.length === 0 && d1.timings.neo4jMs === 0, 'depth 1 never touches the graph');

    const tomas = await patientId('Tomas Vidal');
    const tb = (await (await api(D, iyer, `/api/patients/${tomas}/analyze-risk`, { method: 'POST', body: JSON.stringify({ maxHopDepth: 3 }) })).json()).data;
    check(tb.enzyme_hypotheses.length >= 1 && tb.enzyme_hypotheses.every((h: { documented: boolean; finding_type: string; explanation: string }) => h.documented === false && h.finding_type === 'HYPOTHESIS' && /No documented interaction/.test(h.explanation)), 'a hypothesis patient gets hypotheses, each labelled documented:false with a plain explanation');
    check(tb.enzyme_hypotheses.every((h: { viaEnzyme?: string; viaEffect?: string }) => !!(h.viaEnzyme || h.viaEffect)), 'each names the enzyme, transporter or effect it goes through');
    check(tb.multi_hop_candidates.every((c: { documented: boolean }) => c.documented === true) && tb.summary.multi_hop_candidate_count === tb.multi_hop_candidates.length && tb.summary.hypothesis_count === tb.enzyme_hypotheses.length, 'documented chains and hypotheses are counted separately');
    const ids = tb.enzyme_hypotheses.flatMap((h: { node_ids: number[] }) => h.node_ids);
    const direct = tb.direct_findings.map((f: { drug_a_id: number; drug_b_id: number }) => `${f.drug_a_id}|${f.drug_b_id}`);
    check(tb.enzyme_hypotheses.every((h: { node_ids: number[] }) => !direct.includes(`${Math.min(...h.node_ids)}|${Math.max(...h.node_ids)}`)), 'a hypothesis never repeats a documented direct pair');
    const saved = await dba.query(`SELECT finding_type, count(*)::int AS n FROM assessment_findings WHERE assessment_id = $1 GROUP BY finding_type`, [tb.assessment_id]);
    const savedTotal = saved.rows.reduce((s, r) => s + r.n, 0);
    check(savedTotal === tb.direct_findings.length + tb.multi_hop_candidates.length && ids.length > 0, 'only documented findings are saved: hypotheses are shown, never stored as findings');
    const hypRisk = (await patientId('Marisol Quintero'));
    const noPairs = await patientId('Kwabena Tran'); // five medicines, no documented pair of any severity among them
    const clean = (await (await api(D, sessions['dr_okafor'], `/api/patients/${noPairs}/analyze-risk`, { method: 'POST', body: JSON.stringify({ maxHopDepth: 3 }) })).json()).data;
    check(clean.summary.direct_interaction_count === 0 && clean.multi_hop_candidates.length === 0 && clean.enzyme_hypotheses.length === 0 && clean.summary.max_severity_found === 'None', 'a clean patient has nothing');
    const noGraph = await api(down.base, downLogin.cookie, `/api/patients/${tomas}/analyze-risk`, { method: 'POST', body: JSON.stringify({ maxHopDepth: 3 }) });
    const ngBody = (await noGraph.json()).data;
    check(noGraph.status === 200 && ngBody.graph_status === 'unavailable' && ngBody.direct_findings.length > 0 && /could NOT be searched/.test(ngBody.scientific_disclaimer), 'with the graph down the direct findings still come back and the answer says what is missing');
    check(ngBody.timings.postgresMs >= 0 && ngBody.timings.totalMs >= 0, 'timings are present on that path too');
    check(rb.direct_findings.every((f: { evidence_sources: string }) => f.evidence_sources === 'DDInter') && tb.direct_findings.every((f: { evidence_sources: string }) => f.evidence_sources === 'DDInter'), 'every documented pair is labelled with its only source, DDInter (no mechanism source, nothing curated mixed in)');
    const unrated = (await (await api(D, iyer, `/api/patients/${hypRisk}/analyze-risk`, { method: 'POST', body: JSON.stringify({ maxHopDepth: 2 }) })).json()).data;
    check(unrated.direct_findings.length > 0 && unrated.direct_findings.every((f: { severity_level: string }) => f.severity_level === 'Unknown') && unrated.summary.max_severity_found === 'Unknown' && unrated.multi_hop_candidates.length === 0, 'DDInter pairs without a rating stay "Unknown" (shown as unrated), are never upgraded, and never form chains');

    // ---------------------------------------------------------------- prescriptions
    console.log('\n>>> Adding and removing prescriptions');
    const marisol = hypRisk;
    const okafor = sessions['dr_okafor'];
    const addRx = (cookie: string, pid: number, drugId: number) => api(D, cookie, '/api/prescriptions', { method: 'POST', body: JSON.stringify({ patientId: pid, drugId, dosage: '5 mg', frequency: 'Once daily' }) });
    const present = (await dba.query('SELECT drug_id FROM prescriptions WHERE patient_id = $1', [marisol])).rows.map((r) => r.drug_id);
    const freeDrug = ds.drugs.find((d) => !present.includes(d.id) && d.id > 10)!;
    const add = await addRx(iyer, marisol, freeDrug.id);
    const addBody = await add.json();
    check(add.status === 201 && addBody.data.prescription_id > 0, 'a doctor adds a medicine to a patient');
    const dup = await addRx(iyer, marisol, freeDrug.id);
    check(dup.status === 409 && /already has an active prescription/.test((await dup.json()).error), 'adding the same active drug again is a clean 409');
    check((await addRx(iyer, marisol, 999999)).status === 404, 'an unknown drug is a clean 404');
    check((await addRx(iyer, 999999, freeDrug.id)).status === 404, 'an unknown patient is a clean 404');
    check((await api(D, iyer, '/api/prescriptions', { method: 'POST', body: JSON.stringify({ patientId: marisol, drugId: 'x', dosage: '', frequency: '' }) })).status === 400, 'garbage input is a 400');

    const rxId = addBody.data.prescription_id;
    check((await api(D, '', `/api/prescriptions/${rxId}`, { method: 'DELETE' })).status === 401, 'removal needs a login');
    const other = await api(D, okafor, `/api/prescriptions/${rxId}`, { method: 'DELETE' });
    check(other.status === 403 && (await dba.query('SELECT 1 FROM prescriptions WHERE prescription_id = $1', [rxId])).rows.length === 1, 'another doctor cannot remove it (403) and it is still there');
    check((await api(D, sessions['demo_admin'], `/api/prescriptions/${rxId}`, { method: 'DELETE' })).status === 403, 'the administrator uses the admin route, not this one (403)');
    check((await api(D, iyer, '/api/prescriptions/abc', { method: 'DELETE' })).status === 400 && (await api(D, iyer, '/api/prescriptions/999999999', { method: 'DELETE' })).status === 404, 'a malformed id is a 400 and an unknown id a 404');
    const del = await api(D, iyer, `/api/prescriptions/${rxId}`, { method: 'DELETE' });
    const delBody = await del.json();
    check(del.status === 200 && delBody.removal === 'deleted' && (await dba.query('SELECT 1 FROM prescriptions WHERE prescription_id = $1', [rxId])).rows.length === 0, 'the owner removes it (the row is deleted)');
    check((await api(D, iyer, `/api/prescriptions/${rxId}`, { method: 'DELETE' })).status === 404, 'removing it twice is a 404');
    const audit = await dba.query(`SELECT actor, actor_role, action, entity_id FROM audit_log WHERE action = 'PRESCRIPTION_DELETED' AND entity_id = $1`, [String(rxId)]);
    check(audit.rows.length === 1 && audit.rows[0].actor === 'dr_iyer' && audit.rows[0].actor_role === 'DOCTOR', 'the removal is in the audit trail with who did it');
    const doctorDelete = await dba.query(`SELECT has_table_privilege('role_doctor', 'prescriptions', 'DELETE') AS rx, has_table_privilege('role_doctor', 'patients', 'DELETE') AS patients, has_table_privilege('role_doctor', 'audit_log', 'INSERT') AS audit_insert, has_table_privilege('role_doctor', 'audit_log', 'UPDATE') AS audit_update, has_table_privilege('role_doctor', 'audit_log', 'DELETE') AS audit_delete, has_table_privilege('role_admin', 'audit_log', 'UPDATE') AS admin_update`);
    check(doctorDelete.rows[0].rx === false && doctorDelete.rows[0].patients === false && doctorDelete.rows[0].audit_insert === true && doctorDelete.rows[0].audit_update === false && doctorDelete.rows[0].audit_delete === false && doctorDelete.rows[0].admin_update === false, 'PostgreSQL: the doctor login still cannot delete clinical rows; the audit trail can be appended to but not rewritten');
    const own = await api(D, sessions['demo_doctor'], `/api/prescriptions/${(await dba.query('SELECT prescription_id FROM prescriptions WHERE patient_id = $1 LIMIT 1', [marisol])).rows[0].prescription_id}`, { method: 'DELETE' });
    check(own.status === 403, 'a doctor cannot remove a prescription on another doctor\'s patient even by guessing its id');

    // ---------------------------------------------------------------- demo administrator
    console.log('\n>>> The demo administrator: reads everything, changes nothing shared');
    const adm = sessions['demo_admin'];
    const users = await api(D, adm, '/api/admin/users');
    const usersBody = await users.json();
    check(users.status === 200 && usersBody.data.length >= 6 && !JSON.stringify(usersBody).includes('password_hash') && !JSON.stringify(usersBody).includes('$2'), 'user list: readable, no hashes');
    const roleRes = await api(D, adm, '/api/dbms/roles');
    const roleBody = await roleRes.json();
    check(roleRes.status === 200 && !JSON.stringify(roleBody).includes('$2') && roleBody.tier2PostgresEngineRoles.some((r: { rolname: string }) => r.rolname === 'role_doctor'), 'roles and engine logins: readable, no hashes');
    const gr = (await (await api(D, adm, '/api/admin/grants')).json()).data;
    const rxRow = gr.tables.find((t: { table: string }) => t.table === 'prescriptions');
    const patRow = gr.tables.find((t: { table: string }) => t.table === 'patients');
    check(!rxRow.role_doctor.includes('DELETE') && rxRow.role_admin.includes('DELETE') && !patRow.role_doctor.includes('DELETE') && patRow.role_admin.includes('DELETE') && gr.members.some((m: { role: string; member: string }) => m.role === 'role_doctor' && m.member === 'app_doctor_user'), 'live grants come from the PostgreSQL catalog');
    const met = (await (await api(D, adm, '/api/admin/metrics')).json()).data;
    check(met.postgres.patients >= 36 && met.postgres.drugs === ds.drugs.length && met.postgres.databaseSizeBytes > 0 && met.graph.drugs === ds.drugs.length && met.demo.enabled === true, 'metrics: row counts, database size, graph counts, demo caps');
    const metDown = await api(down.base, (await login(down.base, 'demo_admin', demoPassword, '203.0.113.71')).cookie, '/api/admin/metrics');
    check(metDown.status === 200 && (await metDown.json()).data.graph === null, 'metrics still answer when the graph is paused');
    const aud = (await (await api(D, adm, '/api/admin/audit?limit=5')).json()).data;
    check(aud.available === true && aud.entries.length >= 1 && aud.entries.length <= 5, 'the audit trail is readable');
    check((await api(D, adm, '/api/admin/audit?limit=0')).status === 400, 'audit limit is validated');
    check((await api(D, iyer, '/api/admin/audit')).status === 403 && (await api(D, '', '/api/admin/grants')).status === 401, 'doctors and anonymous visitors cannot read the admin screens');
    check((await api(D, adm, '/api/alerts')).status === 200 && (await api(D, adm, '/api/dbms/schema')).status === 200, 'alerts and the schema studio are readable too');

    const usersBefore = (await dba.query('SELECT (SELECT count(*)::int FROM user_accounts) AS users, (SELECT count(*)::int FROM pg_roles) AS roles, (SELECT count(*)::int FROM patients) AS patients, (SELECT count(*)::int FROM prescriptions) AS rx')).rows[0];
    const restricted = async (label: string, method: string, path: string, body: unknown, mustContain: RegExp) => {
      const res = await api(D, adm, path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
      const b = await res.json();
      check(res.status === 403 && b.code === 'DEMO_RESTRICTED' && typeof b.explanation === 'string' && b.explanation.length > 40 && Array.isArray(b.wouldRun) && b.wouldRun.length > 0 && mustContain.test(b.wouldRun.join('\n')), `${label}: 403 DEMO_RESTRICTED with the SQL that would run`, JSON.stringify(b).slice(0, 300));
      return b;
    };
    const pwd = 'a-long-enough-password-1'; // secret-scan: allow (throw-away test value, the request is refused)
    const created1 = await restricted('creating a user', 'POST', '/api/admin/users', { username: 'v2_blocked_user', password: pwd, fullName: 'Blocked', role: 'ADMIN' }, /CREATE USER v2_blocked_user[\s\S]*GRANT role_admin TO v2_blocked_user/);
    check(!JSON.stringify(created1).includes(pwd), 'the password is never echoed');
    await restricted('deleting a user', 'DELETE', '/api/admin/users?username=dr_sharma', undefined, /DROP USER dr_sharma/);
    await restricted('creating a graph edge', 'POST', '/api/neo4j/graph-rud', { drugA: 'warfarin', drugB: 'simvastatin' }, /MERGE \(a\)-\[r:INTERACTS_WITH\]-\(b\)/);
    await restricted('updating a graph edge', 'PUT', '/api/neo4j/graph-rud', { drugA: 'warfarin', drugB: 'amiodarone', severity: 'Minor' }, /SET r\.severity_level = 'Minor'/);
    await restricted('deleting a graph edge', 'DELETE', '/api/neo4j/graph-rud?drug_a=warfarin&drug_b=amiodarone', undefined, /DELETE r/);
    await restricted('deleting a patient by name', 'DELETE', '/api/patients?full_name=Robert%20Vance', undefined, /DELETE FROM patients WHERE full_name = 'Robert Vance'/);
    await restricted('deleting a patient by id', 'DELETE', `/api/patients/${robert}`, undefined, new RegExp(`DELETE FROM patients WHERE patient_id = ${robert}`));
    await restricted('hard-deleting a prescription', 'DELETE', '/api/prescriptions?prescription_id=1', undefined, /DELETE FROM prescriptions WHERE prescription_id = 1/);
    const usersAfter = (await dba.query('SELECT (SELECT count(*)::int FROM user_accounts) AS users, (SELECT count(*)::int FROM pg_roles) AS roles, (SELECT count(*)::int FROM patients) AS patients, (SELECT count(*)::int FROM prescriptions) AS rx')).rows[0];
    check(JSON.stringify(usersBefore) === JSON.stringify(usersAfter), 'nothing changed: no user, no role, no patient, no prescription');
    check((await api(D, adm, '/api/neo4j/graph-rud?action=overview')).status === 200, 'the graph can still be read');
    const blocked = await dba.query(`SELECT count(*)::int AS n FROM audit_log WHERE actor = 'demo_admin' AND action = 'DEMO_RESTRICTED'`);
    check(blocked.rows[0].n >= 8, 'every blocked attempt was written to the audit trail');
    check((await api(D, adm, '/api/admin/users', { method: 'POST', body: JSON.stringify({ username: 'x' }) })).status === 400, 'invalid input is still a 400 (validation comes before the restriction)');

    console.log('\n>>> The real administrator is unaffected (DEMO_MODE on or off)');
    const realAdminPw = requireEnv('SEED_ADMIN_PASSWORD');
    for (const [label, base] of [['demo mode off', plain.base], ['demo mode on', D]] as const) {
      const a = await login(base, 'admin', realAdminPw, '203.0.113.80');
      const uname = `v2_real_${crypto.randomBytes(3).toString('hex')}`;
      createdUsers.push(uname);
      const make = await api(base, a.cookie, '/api/admin/users', { method: 'POST', body: JSON.stringify({ username: uname, password: `real-${crypto.randomBytes(8).toString('hex')}`, fullName: 'Real Admin Test', role: 'DOCTOR' }) });
      check(make.status === 201, `the real admin can still create a user (${label})`, String(make.status));
      const drop = await api(base, a.cookie, `/api/admin/users?username=${uname}`, { method: 'DELETE' });
      check(drop.status === 200, `and delete it again (${label})`);
    }

    // ---------------------------------------------------------------- status
    console.log('\n>>> GET /api/system/status and /api/system/quality (public)');
    const st = await fetch(`${D}/api/system/status`);
    const stBody = await st.json();
    check(st.status === 200 && stBody.overall === 'operational' && stBody.services.length === 3, 'public, operational, three services');
    const [, pgS, neoS] = stBody.services;
    check(pgS.state === 'healthy' && pgS.detail.drugs === ds.drugs.length && pgS.detail.pairs === ds.interactions.length && pgS.detail.patients >= 36 && typeof pgS.latencyMs === 'number', 'PostgreSQL: healthy with live row counts and a latency');
    check(neoS.state === 'healthy' && neoS.detail.drugs === ds.drugs.length && neoS.detail.interactions === ds.interactions.length && neoS.detail.enzymesAndTransporters === 10, 'Neo4j: healthy with live node, edge and enzyme counts');
    check(stBody.app.demoMode === true && stBody.app.repoUrl.startsWith('https://github.com/') && typeof stBody.app.builtAt === 'string' && stBody.ci && ['passing', 'failing', 'unknown'].includes(stBody.ci.state), 'app facts, build time and a CI state (unknown without internet) are present');
    const stText = JSON.stringify(stBody);
    const dbSecrets = [process.env.DOCTOR_DATABASE_URL, process.env.ADMIN_DATABASE_URL, process.env.DATABASE_URL, process.env.NEO4J_PASSWORD, process.env.JWT_SECRET, process.env.APP_DOCTOR_DB_PASSWORD, process.env.APP_ADMIN_DB_PASSWORD, demoPassword]
      .filter((v): v is string => !!v);
    check(!dbSecrets.some((v) => stText.includes(v)) && !/postgres(ql)?:\/\/|bolt:\/\/|neo4j(\+s)?:\/\//.test(stText), 'no connection string, password or secret in the response');
    const stDown = await (await fetch(`${down.base}/api/system/status`)).json();
    check(stDown.overall === 'degraded' && stDown.services[2].state === 'down' && stDown.services[1].state === 'healthy' && /not reachable|pauses/.test(stDown.services[2].note) && !/127\.0\.0\.1|ECONNREFUSED/.test(JSON.stringify(stDown)), 'graph unreachable: 200 with "degraded", the graph "down" and a plain note, not a 500');
    const q = await fetch(`${D}/api/system/quality`);
    const qb = await q.json();
    check(q.status === 200 && Array.isArray(qb.suites) && qb.dataset.drugs === ds.drugs.length && typeof qb.note === 'string', 'quality numbers are public and match the dataset');
    let limited = 0, retry = '';
    for (let i = 0; i < 70; i++) {
      const r = await fetch(`${D}/api/system/status`, { headers: { 'x-forwarded-for': '203.0.113.99' } });
      if (r.status === 429) { limited = r.status; retry = r.headers.get('retry-after') || ''; break; }
    }
    check(limited === 429 && Number(retry) >= 1, 'the status endpoint is rate limited per client address (429 with Retry-After)');
    check((await fetch(`${D}/api/system/status`, { headers: { 'x-forwarded-for': '203.0.113.98' } })).status === 200, 'another address is not affected');

    console.log('\n================================================================================');
    console.log(`ALL V2 API TESTS PASSED: ${passed}/${passed} checks verified`);
    console.log('================================================================================');
  } finally {
    if (createdPatients.length) await dba.query('DELETE FROM patients WHERE patient_id = ANY($1::int[])', [createdPatients]).catch(() => {});
    for (const u of createdUsers) {
      await dba.query(`DELETE FROM user_accounts WHERE username = $1`, [u]).catch(() => {});
      await dba.query(`DROP ROLE IF EXISTS ${u}`).catch(() => {});
    }
    await dba.query(`DELETE FROM audit_log WHERE actor IN ('demo_admin','dr_iyer') AND action IN ('DEMO_RESTRICTED','PRESCRIPTION_DELETED')`).catch(() => {});
    await dba.query(`DELETE FROM user_accounts WHERE username = ANY($1::text[])`, [ds.accounts.map((a) => a.username)]).catch(() => {});
    for (const a of apps) await a.stop();
    await dba.end();
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
