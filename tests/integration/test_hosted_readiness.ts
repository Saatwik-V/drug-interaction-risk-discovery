/**
 * tests/integration/test_hosted_readiness.ts
 *
 * Checks the behaviour a hosted deployment relies on: the deep health check, and what the app
 * does when the graph database (or PostgreSQL) cannot be reached. It starts its own copies of the
 * production build on ports 3101-3103 with changed settings, so it needs `npm run build`, a seeded
 * PostgreSQL and the seeded demo users, and the (real or test-only fake) Neo4j for the healthy case.
 */
import '../../scripts/db/env';
import { requireEnv } from '../../lib/config/env';
import { spawnApp } from '../support/spawn-app';
import { datasetCounts, loadDataset } from '../../lib/curated/dataset';

const want = datasetCounts(loadDataset());

let passed = 0;
function check(condition: boolean, name: string, detail = '') {
  if (condition) { passed++; console.log(`  [PASS] ${name}`); }
  else { console.error(`  [FAIL] ${name}${detail ? ': ' + detail : ''}`); throw new Error(`Assertion failed: ${name}`); }
}

async function login(base: string, username: string, password: string) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }),
  });
  return (res.headers.get('set-cookie') || '').split(';')[0];
}

const secretsInEnv = () =>
  ['POSTGRES_PASSWORD', 'APP_DOCTOR_DB_PASSWORD', 'APP_ADMIN_DB_PASSWORD', 'NEO4J_PASSWORD', 'JWT_SECRET']
    .map((k) => process.env[k])
    .filter((v): v is string => !!v && v.length > 8);

function leaks(text: string): string | null {
  for (const s of secretsInEnv()) if (text.includes(s)) return 'a secret value';
  for (const re of [/ECONNREFUSED/, /127\.0\.0\.1/, /localhost/, /:5432/, /:7687/, /\bat [A-Za-z.<>]+ \(/, /node_modules/, /password authentication/i]) {
    if (re.test(text)) return String(re);
  }
  return null;
}

async function main() {
  const doctorPassword = requireEnv('SEED_DOCTOR_PASSWORD');

  console.log('>>> Deep health check with both databases up');
  // COOKIE_SECURE is left unset here (the helper sets it to "false" by default), as on Vercel.
  const ok = await spawnApp(3101, { COOKIE_SECURE: undefined });
  try {
    const res = await fetch(`${ok.base}/api/system/health?deep=1`);
    const body = await res.json();
    check(res.status === 200, 'deep health returns 200 when PostgreSQL is fine');
    check(res.headers.get('cache-control') === 'no-store', 'deep health is not cacheable by browsers or CDNs');
    check(body.deep === true && body.status === 'operational', 'status is "operational" when both databases answer');
    check(body.services.postgres.status === 'healthy' && typeof body.services.postgres.latencyMs === 'number', 'PostgreSQL reports status and latency');
    check(body.services.neo4j.status === 'healthy' && typeof body.services.neo4j.latencyMs === 'number', 'Neo4j reports status and latency');
    const ids = body.services.postgres.identities;
    check(ids.doctor === 'healthy' && ids.admin === 'healthy' && ids.owner === 'healthy', 'all three PostgreSQL identities (doctor, admin, owner) were checked');
    check(body.services.postgres.detail.drugs === want.drugs, `the relational side has the ${want.drugs} seeded drugs`, JSON.stringify(body.services.postgres.detail));
    check(body.services.neo4j.detail.drugs === want.drugs && body.services.neo4j.detail.edges === want.pairs, `the graph has ${want.drugs} drugs and ${want.pairs} interaction edges`, JSON.stringify(body.services.neo4j.detail));
    check(leaks(JSON.stringify(body)) === null, 'deep health contains no secrets, hosts, ports or stack traces', String(leaks(JSON.stringify(body))));
    const plain = await (await fetch(`${ok.base}/api/system/health`)).json();
    check(plain.services.postgres.latencyMs === undefined, 'the plain health check still shows status only to anonymous callers');

    console.log('\n>>> Production settings that Vercel relies on');
    const page = await fetch(`${ok.base}/login`);
    const csp = page.headers.get('content-security-policy') ?? '';
    check(/connect-src 'self'(;|$)/.test(csp) && !/connect-src[^;]*(https?:|wss?:|\*)/.test(csp), "the CSP allows only same-origin connections (connect-src 'self'): the browser never talks to a database host");
    check(/max-age=\d+/.test(page.headers.get('strict-transport-security') ?? ''), 'Strict-Transport-Security is sent in production');
    const signIn = await fetch(`${ok.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'dr_sharma', password: doctorPassword }) });
    const cookie = signIn.headers.get('set-cookie') ?? '';
    check(signIn.status === 200 && /;\s*Secure/i.test(cookie) && /HttpOnly/i.test(cookie), 'the session cookie is Secure and HttpOnly when COOKIE_SECURE is not overridden');
  } finally {
    await ok.stop();
  }

  console.log('\n>>> Graph database unreachable: the app degrades, it does not crash');
  const noGraph = await spawnApp(3102, { NEO4J_URI: 'bolt://127.0.0.1:1' });
  try {
    const res = await fetch(`${noGraph.base}/api/system/health?deep=1`);
    const body = await res.json();
    check(res.status === 200, 'deep health still returns 200 when only Neo4j is down');
    check(body.status === 'degraded' && body.services.neo4j.status === 'down' && body.services.postgres.status === 'healthy', 'status is "degraded": PostgreSQL healthy, Neo4j down');
    check(/paused or waking up/.test(body.services.neo4j.hint ?? ''), 'the response carries a safe, human hint for the graph');
    check(leaks(JSON.stringify(body)) === null, 'the degraded response leaks no error text', String(leaks(JSON.stringify(body))));

    const cookie = await login(noGraph.base, 'dr_sharma', doctorPassword);
    check(cookie.length > 10, 'doctor can still sign in (PostgreSQL features keep working)');
    const overview = await fetch(`${noGraph.base}/api/neo4j/graph-rud?action=overview`, { headers: { Cookie: cookie } });
    const overviewBody = await overview.json();
    check(overview.status === 503 && overviewBody.code === 'GRAPH_UNAVAILABLE', 'a graph page gets HTTP 503 with code GRAPH_UNAVAILABLE');
    check(/waking up, try again in a minute/.test(overviewBody.error), 'the message says the graph database is waking up');
    check(Number(overview.headers.get('retry-after')) > 0, 'the 503 carries Retry-After');
    check(leaks(JSON.stringify(overviewBody)) === null, 'the 503 body leaks no driver error text', String(leaks(JSON.stringify(overviewBody))));

    const patients = await (await fetch(`${noGraph.base}/api/patients`, { headers: { Cookie: cookie } })).json();
    check(patients.success === true && patients.count > 0, 'relational pages (patients) still work');
    const withMeds = patients.data.find((p: { active_medication_count: number }) => p.active_medication_count >= 2);
    const analysis = await fetch(`${noGraph.base}/api/patients/${withMeds.patient_id}/analyze-risk`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ maxHopDepth: 3 }),
    });
    const analysisBody = await analysis.json();
    check(analysis.status === 200 && analysisBody.data.graph_status === 'unavailable', 'risk analysis still returns the documented interactions and says graph_status "unavailable"');
    check(analysisBody.data.multi_hop_candidates.length === 0 && /could NOT be searched/.test(analysisBody.data.scientific_disclaimer), 'and it says the multi-hop search did not run');
  } finally {
    await noGraph.stop();
  }

  console.log('\n>>> PostgreSQL unreachable');
  const dead = 'postgresql://nobody:abc123def456@127.0.0.1:1/none'; // secret-scan: allow (made-up value for a database that does not exist)
  const noPg = await spawnApp(3103, { DATABASE_URL: dead, DOCTOR_DATABASE_URL: dead, ADMIN_DATABASE_URL: dead });
  try {
    const res = await fetch(`${noPg.base}/api/system/health?deep=1`);
    const text = await res.text();
    const body = JSON.parse(text);
    check(res.status === 503 && body.status === 'down', 'deep health returns 503 and status "down" when PostgreSQL is down');
    check(leaks(text) === null && !text.includes('abc123def456') && !text.includes('nobody'), 'and still leaks nothing (no user, password, host or port)', String(leaks(text)));
  } finally {
    await noPg.stop();
  }

  console.log('\n================================================================================');
  console.log(`ALL HOSTED-READINESS TESTS PASSED: ${passed}/${passed} checks verified`);
  console.log('================================================================================');
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
