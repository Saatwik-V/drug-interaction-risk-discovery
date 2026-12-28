import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStatus, getStatus, resetStatusCache, STATUS_CACHE_MS, type StatusDeps } from '../../lib/system/status';
import { getCiStatus, resetCiCache, CI_RUNS_URL, CI_CACHE_MS } from '../../lib/system/ci-status';
import { neo4jLocation, postgresLocation, vercelRegionLabel } from '../../lib/system/locations';
import { GraphUnavailableError } from '../../lib/neo4j/errors';
import { ConfigError } from '../../lib/config/env';
import { RateLimiter } from '../../lib/security/rate-limit';
import { loadQuality, validateQuality, SUITES, type QualityFile } from '../../lib/system/quality';
import { datasetCounts, loadDataset } from '../../lib/curated/dataset';

const OWNER_URL = 'postgresql://neondb_owner:S3cretPassw0rd@ep-cool-sun-123456-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';  // secret-scan: allow (made-up test value)
const AURA_URI = 'neo4j+s://a1b2c3d4.databases.neo4j.io';

const deps = (over: Partial<StatusDeps> = {}): StatusDeps => ({
  now: () => Date.parse('2026-12-01T10:00:00Z'),
  env: { VERCEL_GIT_COMMIT_SHA: 'abcdef1234567890abcdef1234567890abcdef12', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_REGION: 'sin1', VERCEL_ENV: 'production', DEMO_MODE: 'true', RX_BUILT_AT: '2026-12-01T09:00:00.000Z' },
  pgCounts: async () => ({ drugs: 107, pairs: 432, patients: 36, prescriptions: 213 }),
  graphStats: async () => ({ drugs: 107, edges: 432, targets: 10, roles: 121 }),
  ci: async () => ({ state: 'passing', url: 'https://github.com/x/y/actions/runs/1', at: '2026-12-01T08:00:00Z' }),
  pgLocation: () => postgresLocation(OWNER_URL),
  neoLocation: () => neo4jLocation(AURA_URI),
  ...over,
});

test('status: everything healthy reports operational with counts, regions and build facts', async () => {
  const s = await buildStatus(deps());
  assert.equal(s.overall, 'operational');
  assert.deepEqual(s.services.map((x) => x.state), ['healthy', 'healthy', 'healthy']);
  const [app, pg, neo] = s.services;
  assert.equal(app.name, 'Application (Vercel)');
  assert.equal(app.location, 'Vercel, Singapore (sin1)');
  assert.equal(pg.location, 'Neon, Singapore (ap-southeast-1)');
  assert.deepEqual(pg.detail, { drugs: 107, pairs: 432, patients: 36, prescriptions: 213 });
  assert.equal(neo.location, 'Neo4j Aura');
  assert.equal(neo.detail?.drugs, 107);
  assert.equal(neo.detail?.enzymesAndTransporters, 10);
  assert.equal(s.app.commit, 'abcdef1');
  assert.equal(s.app.commitUrl, 'https://github.com/Saatwik-V/drug-interaction-risk-discovery/commit/abcdef1234567890abcdef1234567890abcdef12');
  assert.equal(s.app.branch, 'main');
  assert.equal(s.app.region, 'sin1');
  assert.equal(s.app.regionLabel, 'Singapore');
  assert.equal(s.app.environment, 'production');
  assert.equal(s.app.demoMode, true);
  assert.equal(s.app.builtAt, '2026-12-01T09:00:00.000Z');
  assert.equal(s.app.repoUrl, 'https://github.com/Saatwik-V/drug-interaction-risk-discovery');
  assert.equal(s.ci?.state, 'passing');
  assert.equal(s.checkedAt, '2026-12-01T10:00:00.000Z');
});

test('status: a paused graph database is "degraded" overall with a plain note, not an error', async () => {
  const s = await buildStatus(deps({ graphStats: async () => { throw new GraphUnavailableError(); } }));
  assert.equal(s.overall, 'degraded');
  const neo = s.services[2];
  assert.equal(neo.state, 'down');
  assert.match(neo.note!, /pauses an instance|not reachable/);
  assert.match(neo.note!, /pairwise|direct/);
  assert.equal(s.services[1].state, 'healthy');
});

test('status: PostgreSQL down means overall down; an unconfigured service is "unconfigured"', async () => {
  const down = await buildStatus(deps({ pgCounts: async () => { throw new Error('connect ECONNREFUSED 10.0.0.5:5432'); } }));
  assert.equal(down.overall, 'down');
  assert.equal(down.services[1].state, 'down');
  assert.doesNotMatch(JSON.stringify(down), /ECONNREFUSED|10\.0\.0\.5/, 'the driver error text never reaches the response');
  const unconf = await buildStatus(deps({ graphStats: async () => { throw new ConfigError('NEO4J_URI is not set'); } }));
  assert.equal(unconf.services[2].state, 'unconfigured');
  assert.equal(unconf.overall, 'degraded');
});

test('status: an empty graph is degraded, an old graph without enzyme data is healthy but says so', async () => {
  const empty = await buildStatus(deps({ graphStats: async () => ({ drugs: 0, edges: 0, targets: 0, roles: 0 }) }));
  assert.equal(empty.services[2].state, 'degraded');
  const old = await buildStatus(deps({ graphStats: async () => ({ drugs: 10, edges: 9, targets: 0, roles: 0 }) }));
  assert.equal(old.services[2].state, 'healthy');
  assert.match(old.services[2].note!, /original small seed/);
});

test('status: the response never contains a host, a user, a password, a connection string or an instance id', async () => {
  const s = await buildStatus(deps());
  const text = JSON.stringify(s);
  for (const secret of ['S3cretPassw0rd', 'neondb_owner', 'ep-cool-sun-123456', 'a1b2c3d4', 'postgresql://', 'neo4j+s://', '.neon.tech', '.databases.neo4j.io']) {
    assert.ok(!text.includes(secret), `leaks ${secret}`);
  }
});

test('status: a failed CI lookup never fails the status', async () => {
  const s = await buildStatus(deps({ ci: async () => { throw new Error('boom'); } }));
  assert.equal(s.ci?.state, 'unknown');
  assert.equal(s.overall, 'operational');
});

test('status: answers are cached for 15 seconds and shared by concurrent callers', async () => {
  resetStatusCache();
  let calls = 0;
  let now = 1_000_000;
  const d = deps({ now: () => now, pgCounts: async () => { calls++; return { drugs: 1, pairs: 1, patients: 1, prescriptions: 1 }; } });
  await Promise.all([getStatus(d), getStatus(d), getStatus(d)]);
  assert.equal(calls, 1);
  now += STATUS_CACHE_MS - 1;
  await getStatus(d);
  assert.equal(calls, 1);
  now += 2;
  await getStatus(d);
  assert.equal(calls, 2);
  resetStatusCache();
});

test('locations: only provider and region come out of a connection string', () => {
  assert.equal(postgresLocation(OWNER_URL), 'Neon, Singapore (ap-southeast-1)');
  assert.equal(postgresLocation('postgresql://u:p@ep-x-1.us-east-2.aws.neon.tech/db'), 'Neon, Ohio (us-east-2)');
  assert.equal(postgresLocation('postgresql://u:p@ep-x-1.eastus2.azure.neon.tech/db'), 'Neon on Azure, East US 2 (eastus2)');
  assert.equal(postgresLocation('postgresql://u:p@ep-x-1.mars-north-9.aws.neon.tech/db'), 'Neon', 'an unknown region still says only the provider');
  assert.equal(postgresLocation('postgresql://u:p@localhost:5432/db'), 'Local PostgreSQL');
  assert.equal(postgresLocation('postgresql://u:p@db.example.com/db'), undefined, 'an unrecognised provider shows nothing');
  assert.equal(postgresLocation(undefined), undefined);
  assert.equal(postgresLocation('not a url'), undefined);
  assert.equal(neo4jLocation(AURA_URI), 'Neo4j Aura');
  assert.equal(neo4jLocation('bolt://localhost:7687'), 'Local Neo4j');
  assert.equal(neo4jLocation('neo4j+s://other.example.org'), undefined);
  assert.equal(vercelRegionLabel('bom1'), 'Mumbai');
  assert.equal(vercelRegionLabel('zzz9'), undefined);
});

// ---- CI status from GitHub --------------------------------------------------------------------

const run = (conclusion: string | null) => ({
  ok: true, status: 200,
  json: async () => ({ workflow_runs: [{ conclusion, html_url: 'https://github.com/Saatwik-V/drug-interaction-risk-discovery/actions/runs/42', updated_at: '2026-12-01T08:00:00Z' }] }),
});

test('ci: passing, failing, unknown conclusions', async () => {
  resetCiCache();
  assert.deepEqual(await getCiStatus({ fetchImpl: async () => run('success') }), { state: 'passing', url: 'https://github.com/Saatwik-V/drug-interaction-risk-discovery/actions/runs/42', at: '2026-12-01T08:00:00Z' });
  resetCiCache();
  assert.equal((await getCiStatus({ fetchImpl: async () => run('failure') })).state, 'failing');
  resetCiCache();
  assert.equal((await getCiStatus({ fetchImpl: async () => run('timed_out') })).state, 'failing');
  resetCiCache();
  assert.equal((await getCiStatus({ fetchImpl: async () => run('cancelled') })).state, 'unknown');
  resetCiCache();
  assert.equal((await getCiStatus({ fetchImpl: async () => run(null) })).state, 'unknown');
  resetCiCache();
});

test('ci: asks the public API for the latest completed ci.yml run on main, without a token', async () => {
  resetCiCache();
  let seen: { url: string; headers?: Record<string, string> } | null = null;
  await getCiStatus({ fetchImpl: async (url, init) => { seen = { url, headers: init?.headers }; return run('success'); } });
  assert.equal(seen!.url, CI_RUNS_URL);
  assert.match(CI_RUNS_URL, /workflows\/ci\.yml\/runs\?branch=main&status=completed&per_page=1$/);
  assert.ok(!Object.keys(seen!.headers ?? {}).some((h) => h.toLowerCase() === 'authorization'));
  resetCiCache();
});

test('ci: rate limited, server error, bad JSON, no runs, a hostile link and a missing fetch all give "unknown"', async () => {
  const cases: Array<() => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>> = [
    async () => ({ ok: false, status: 403, json: async () => ({ message: 'API rate limit exceeded' }) }),
    async () => ({ ok: false, status: 500, json: async () => ({}) }),
    async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } }),
    async () => ({ ok: true, status: 200, json: async () => ({ workflow_runs: [] }) }),
    async () => { throw new Error('network down'); },
  ];
  for (const c of cases) {
    resetCiCache();
    assert.equal((await getCiStatus({ fetchImpl: c })).state, 'unknown');
  }
  resetCiCache();
  const hostile = await getCiStatus({ fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ workflow_runs: [{ conclusion: 'success', html_url: 'https://evil.example/x' }] }) }) });
  assert.equal(hostile.state, 'passing');
  assert.equal(hostile.url, undefined, 'only github.com links are passed on');
  resetCiCache();
});

test('ci: a slow GitHub is cut off at the timeout and cannot slow the page', async () => {
  resetCiCache();
  const started = Date.now();
  const r = await getCiStatus({ timeoutMs: 80, fetchImpl: (_url, init) => new Promise((_res, rej) => { init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))); }) });
  assert.equal(r.state, 'unknown');
  assert.ok(Date.now() - started < 1500, 'returned quickly');
  resetCiCache();
});

test('ci: results are cached for ten minutes, failures for a shorter time', async () => {
  resetCiCache();
  let calls = 0;
  const f = async () => { calls++; return run('success'); };
  await getCiStatus({ fetchImpl: f, now: 0 });
  await getCiStatus({ fetchImpl: f, now: CI_CACHE_MS - 1 });
  assert.equal(calls, 1);
  await getCiStatus({ fetchImpl: f, now: CI_CACHE_MS + 1 });
  assert.equal(calls, 2);
  resetCiCache();
  let failures = 0;
  const bad = async () => { failures++; throw new Error('x'); };
  await getCiStatus({ fetchImpl: bad, now: 0 });
  await getCiStatus({ fetchImpl: bad, now: 30_000 });
  assert.equal(failures, 1, 'a failed lookup is not retried on every request');
  await getCiStatus({ fetchImpl: bad, now: 5 * 60_000 });
  assert.equal(failures, 2);
  resetCiCache();
});

// ---- rate limiting ---------------------------------------------------------------------------

test('rate limiter: allows the limit, then refuses with a retry time, per key, and recovers', () => {
  const l = new RateLimiter(3, 60_000);
  for (let i = 0; i < 3; i++) assert.equal(l.check('a', 1000).allowed, true);
  const refused = l.check('a', 2000);
  assert.equal(refused.allowed, false);
  assert.equal(refused.retryAfterSeconds, 59);
  assert.equal(l.check('b', 2000).allowed, true, 'another client is unaffected');
  assert.equal(l.check('a', 61_001).allowed, true, 'a new window starts');
});

// ---- recorded quality numbers -----------------------------------------------------------------

test('quality file: committed numbers match the repository, or the check names what is stale', () => {
  const q = loadQuality();
  assert.deepEqual(validateQuality(q, datasetCounts(loadDataset())), [], 'run npm run quality:record after changing code or data');
  assert.deepEqual(q.suites.map((s) => s.id), SUITES.map((s) => s.id));
  const stale: QualityFile = { ...q, dataset: { ...q.dataset, drugs: q.dataset.drugs + 1 } };
  assert.match(validateQuality(stale, datasetCounts(loadDataset())).join('\n'), /dataset\.drugs/);
  const missing: QualityFile = { ...q, suites: q.suites.slice(1) };
  assert.match(validateQuality(missing, datasetCounts(loadDataset())).join('\n'), /suites must be exactly/);
  const failing: QualityFile = { ...q, suites: q.suites.map((s, i) => (i === 2 ? { ...s, status: 'fail' as const } : s)) };
  assert.match(validateQuality(failing, datasetCounts(loadDataset())).join('\n'), /recorded as fail/);
});
