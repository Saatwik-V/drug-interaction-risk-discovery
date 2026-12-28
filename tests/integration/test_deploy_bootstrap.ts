/**
 * tests/integration/test_deploy_bootstrap.ts
 *
 * Runs `npm run deploy:bootstrap` (scripts/deploy/bootstrap.ts) for real against a THROW-AWAY
 * PostgreSQL database that it creates next to the app's own database, and against the Neo4j from
 * the environment (the test-only fake locally, a real neo4j container in CI). Checks: what it
 * builds, that secrets never reach the terminal, the permissions of deploy.env.local, and that a
 * second run is idempotent (--rotate and --reset-data behave as documented).
 *
 * PostgreSQL logins are cluster-wide, so this test changes the passwords of app_doctor_user and
 * app_admin_user; the `finally` block puts the ones from .env.local back.
 */
import '../../scripts/db/env';
import { spawnSync } from 'child_process';
import { mkdtempSync, writeFileSync, readFileSync, statSync, existsSync, copyFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import crypto from 'crypto';
import { Pool } from 'pg';
import bcrypt from 'bcryptjs';
import { requireEnv } from '../../lib/config/env';
import { parseEnvText, SECRET_KEYS } from '../../scripts/deploy/lib';
import { datasetCounts, loadDataset } from '../../lib/curated/dataset';
import { createLegacyDatabase } from '../support/legacy-stack';
import { demoAccountUsernames } from '../../lib/demo/accounts';

let passed = 0;
function check(condition: boolean, name: string, detail = '') {
  if (condition) { passed++; console.log(`  [PASS] ${name}`); }
  else { console.error(`  [FAIL] ${name}${detail ? ': ' + detail : ''}`); throw new Error(`Assertion failed: ${name}`); }
}

const tsx = path.resolve('node_modules/tsx/dist/cli.mjs');

function bootstrap(env: Record<string, string | undefined>, args: string[]) {
  const clean: Record<string, string | undefined> = { ...process.env };
  for (const k of Object.keys(clean)) if (k.startsWith('DEPLOY_')) delete clean[k];
  const r = spawnSync(process.execPath, [tsx, 'scripts/deploy/bootstrap.ts', ...args], { env: { ...clean, ...env } as NodeJS.ProcessEnv, encoding: 'utf8', input: '' });
  return { status: r.status, out: (r.stdout ?? '') + (r.stderr ?? ''), stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

async function main() {
  const want = datasetCounts(loadDataset());
  const demoUsers = demoAccountUsernames();
  const dba = new Pool({ connectionString: requireEnv('DATABASE_URL') });
  const dbName = `rx_bootstrap_${crypto.randomBytes(4).toString('hex')}`;
  const owner = new URL(requireEnv('DATABASE_URL'));
  owner.pathname = `/${dbName}`;
  const ownerUrl = owner.toString();
  const dir = mkdtempSync(path.join(tmpdir(), 'rx-bootstrap-'));
  const out = path.join(dir, 'deploy.env.test');
  const neoEnv = { DEPLOY_NEO4J_URI: requireEnv('NEO4J_URI'), DEPLOY_NEO4J_USERNAME: requireEnv('NEO4J_USERNAME'), DEPLOY_NEO4J_PASSWORD: requireEnv('NEO4J_PASSWORD') };
  const base = { DEPLOY_DATABASE_URL: ownerUrl, ...neoEnv };
  let throwaway: Pool | null = null;
  let dropLegacy: (() => Promise<void>) | null = null;
  const pools: Pool[] = [];
  const open = (url: string) => { const p = new Pool({ connectionString: url, max: 1 }); pools.push(p); return p; };

  try {
    await dba.query(`CREATE DATABASE ${dbName}`);
    throwaway = open(ownerUrl);

    console.log('>>> First run (Aura credentials taken from a downloaded-style file)');
    const auraFile = path.join(dir, 'aura-credentials.txt');
    writeFileSync(auraFile, `# Wait 60 seconds before connecting\nNEO4J_URI=${neoEnv.DEPLOY_NEO4J_URI}\nNEO4J_USERNAME=${neoEnv.DEPLOY_NEO4J_USERNAME}\nNEO4J_PASSWORD=${neoEnv.DEPLOY_NEO4J_PASSWORD}\nAURA_INSTANCEID=abc123\n`);
    const first = bootstrap({ DEPLOY_DATABASE_URL: ownerUrl }, ['--out', out, '--aura-file', auraFile]);
    check(first.status === 0, 'the bootstrap exits 0', first.out.slice(-1500));
    check(existsSync(out) && (statSync(out).mode & 0o777) === 0o600, 'deploy.env.local is written with mode 600');
    const v1 = parseEnvText(readFileSync(out, 'utf8'));
    const everySecret = [...SECRET_KEYS.map((k) => v1[k]), neoEnv.DEPLOY_NEO4J_PASSWORD, owner.password];
    check(everySecret.every((s) => s && s.length > 6 && !first.out.includes(s)), 'no secret value appears in what the script printed');
    check(!first.out.includes(v1.DOCTOR_DATABASE_URL) && !first.out.includes(v1.ADMIN_DATABASE_URL), 'neither do the connection strings');
    check(new RegExp(`Neo4j: +${want.drugs} drugs, ${want.pairs} interaction edges`).test(first.out), `it printed the Neo4j counts: ${want.drugs} drugs and ${want.pairs} interaction edges`, first.out.slice(-800));
    check(new RegExp(`PostgreSQL: ${want.drugs} drugs, ${want.pairs} documented interaction pairs, ${want.patients} patients, ${want.prescriptions} prescriptions, ${1 + demoUsers.length} application accounts`).test(first.out), 'and the PostgreSQL counts, including the demo patients and accounts');
    check(/DOCTOR_DATABASE_URL\n\s+ADMIN_DATABASE_URL\n\s+NEO4J_URI\n\s+NEO4J_USERNAME\n\s+NEO4J_PASSWORD\n\s+JWT_SECRET\n\s+DEMO_MODE\n\s+DEMO_DOCTOR_PASSWORD/.test(first.out), 'it listed the Vercel variable names (names only)');
    check(v1.JWT_SECRET.length >= 48 && v1.DEMO_MODE === 'true' && v1.NEO4J_URI === neoEnv.DEPLOY_NEO4J_URI, 'the file holds a 48+ character JWT secret, DEMO_MODE=true and the Neo4j URI');

    console.log('\n>>> What it built in PostgreSQL');
    const counts = await throwaway.query(`SELECT (SELECT count(*)::int FROM drugs) AS drugs, (SELECT count(*)::int FROM user_accounts) AS users,
      (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal) AS triggers,
      (SELECT count(*)::int FROM pg_proc WHERE proname LIKE 'fn\\_%') AS functions`);
    check(counts.rows[0].drugs === want.drugs && counts.rows[0].users === 1 + demoUsers.length, `schema and demo data: ${want.drugs} drugs, ${1 + demoUsers.length} application accounts (admin and the demo logins)`);
    check(counts.rows[0].triggers >= 2 && counts.rows[0].functions >= 2, 'the triggers and stored functions exist');
    const members = await throwaway.query(`SELECT m.rolname AS member, r.rolname AS role FROM pg_auth_members a JOIN pg_roles r ON r.oid = a.roleid JOIN pg_roles m ON m.oid = a.member WHERE m.rolname IN ('app_doctor_user','app_admin_user')`);
    const pairs = members.rows.map((r) => `${r.member}>${r.role}`);
    check(pairs.includes('app_doctor_user>role_doctor') && pairs.includes('app_admin_user>role_admin'), 'the two logins are members of role_doctor and role_admin');

    const doctorPool = open(v1.DOCTOR_DATABASE_URL);
    const adminPool = open(v1.ADMIN_DATABASE_URL);
    check((await doctorPool.query('SELECT count(*)::int AS n FROM drugs')).rows[0].n === want.drugs, 'the generated app_doctor_user password works');
    let doctorDenied = '';
    try { await doctorPool.query('SELECT 1 FROM user_accounts'); } catch (e) { doctorDenied = (e as { code: string }).code; }
    check(doctorDenied === '42501', 'app_doctor_user cannot read user_accounts');
    check((await adminPool.query('SELECT count(*)::int AS n FROM user_accounts')).rows[0].n === 1 + demoUsers.length, 'the generated app_admin_user password works');
    const hashes = (await adminPool.query(`SELECT username, password_hash FROM user_accounts`)).rows as { username: string; password_hash: string }[];
    const hash = (u: string) => hashes.find((h) => h.username === u)!.password_hash;
    let demoHashesMatch = true;
    for (const u of demoUsers) demoHashesMatch = demoHashesMatch && await bcrypt.compare(v1.DEMO_DOCTOR_PASSWORD, hash(u));
    check(await bcrypt.compare(v1.SEED_ADMIN_PASSWORD, hash('admin')) && demoHashesMatch, 'the admin password and the one shared demo password in the file match the stored bcrypt hashes of all demo logins');
    check(!hashes.some((h) => h.password_hash.includes(v1.SEED_ADMIN_PASSWORD)), 'only hashes are stored');

    console.log('\n>>> Second run is idempotent');
    await throwaway.query(`INSERT INTO patients (mrn, full_name, gender, date_of_birth, is_synthetic) VALUES ('KEEP-ME-1', 'Marker Patient', 'Other', '1990-01-01', TRUE)`);
    const before = readFileSync(out, 'utf8');
    const second = bootstrap(base, ['--out', out]);
    check(second.status === 0, 'the second run exits 0', second.out.slice(-1500));
    const v2 = parseEnvText(readFileSync(out, 'utf8'));
    check(SECRET_KEYS.every((k) => v2[k] === v1[k]) && v2.DOCTOR_DATABASE_URL === v1.DOCTOR_DATABASE_URL, 'the secrets in the output file are unchanged');
    check(/Reusing 5 secret\(s\)/.test(second.out) && /tables already exist/.test(second.out), 'it says it reused the secrets and kept the tables');
    check(readFileSync(out, 'utf8').replace(/on \d{4}-[^.]+\.\d+Z/, '') === before.replace(/on \d{4}-[^.]+\.\d+Z/, ''), 'the file is otherwise identical');
    check((await throwaway.query(`SELECT count(*)::int AS n FROM patients WHERE mrn = 'KEEP-ME-1'`)).rows[0].n === 1, 'existing data was not touched');
    check((await open(v2.DOCTOR_DATABASE_URL).query('SELECT 1 AS n')).rows[0].n === 1, 'the old database passwords still work');

    console.log('\n>>> --rotate replaces the secrets everywhere');
    const rotated = bootstrap(base, ['--out', out, '--rotate']);
    check(rotated.status === 0, '--rotate exits 0', rotated.out.slice(-1500));
    const v3 = parseEnvText(readFileSync(out, 'utf8'));
    check(SECRET_KEYS.every((k) => v3[k] !== v1[k]), 'all five secrets changed');
    let oldDenied = '';
    try { await new Pool({ connectionString: v1.DOCTOR_DATABASE_URL, max: 1 }).query('SELECT 1'); } catch (e) { oldDenied = (e as { code: string }).code; }
    check(oldDenied === '28P01', 'the old app_doctor_user password is refused (28P01)');
    check((await open(v3.DOCTOR_DATABASE_URL).query('SELECT 1 AS n')).rows[0].n === 1, 'the new one works');
    const hashes3 = (await open(v3.ADMIN_DATABASE_URL).query(`SELECT password_hash FROM user_accounts WHERE username = 'admin'`)).rows[0].password_hash;
    check(await bcrypt.compare(v3.SEED_ADMIN_PASSWORD, hashes3) && !(await bcrypt.compare(v1.SEED_ADMIN_PASSWORD, hashes3)), 'the admin login uses the new password');
    check((await throwaway.query(`SELECT count(*)::int AS n FROM patients WHERE mrn = 'KEEP-ME-1'`)).rows[0].n === 1, 'data survived the rotation');

    console.log('\n>>> --reset-data recreates the tables');
    const reset = bootstrap(base, ['--out', out, '--reset-data']);
    check(reset.status === 0 && /dropping and recreating/.test(reset.out), '--reset-data exits 0 and says what it does', reset.out.slice(-1500));
    check((await throwaway.query(`SELECT count(*)::int AS n FROM patients WHERE mrn = 'KEEP-ME-1'`)).rows[0].n === 0, 'the marker patient is gone');
    const v4 = parseEnvText(readFileSync(out, 'utf8'));
    check(SECRET_KEYS.every((k) => v4[k] === v3[k]), 'secrets stay the same');
    check((await open(v4.DOCTOR_DATABASE_URL).query('SELECT count(*)::int AS n FROM drugs')).rows[0].n === want.drugs, 'and the logins still work after the reset');


    console.log("\n>>> The owner's reseed: --reset-data (no --rotate) over a database that still holds the pre-v2 data");
    const legacy = await createLegacyDatabase();
    dropLegacy = legacy.drop;
    const legacyPool = open(legacy.ownerUrl);
    const oldShape = (await legacyPool.query(`SELECT (SELECT count(*)::int FROM drugs) AS drugs, to_regclass('public.audit_log') IS NOT NULL AS audit`)).rows[0];
    check(oldShape.drugs === 10 && oldShape.audit === false, 'the throw-away database starts as the live one is today: 10 drugs, no audit table');
    const reseedOut = path.join(dir, 'deploy.env.reseed');
    copyFileSync(out, reseedOut); // the values the owner already pasted into Vercel
    const reseed = bootstrap({ DEPLOY_DATABASE_URL: legacy.ownerUrl, ...neoEnv }, ['--out', reseedOut, '--reset-data']);
    check(reseed.status === 0 && /Reusing 5 secret\(s\)/.test(reseed.out) && /dropping and recreating/.test(reseed.out), 'it exits 0, reuses the five secrets and recreates the tables', reseed.out.slice(-1500));
    const vr = parseEnvText(readFileSync(reseedOut, 'utf8'));
    check(SECRET_KEYS.every((k) => vr[k] === v4[k]) && vr.NEO4J_PASSWORD === v4.NEO4J_PASSWORD && vr.JWT_SECRET === v4.JWT_SECRET && vr.DEMO_DOCTOR_PASSWORD === v4.DEMO_DOCTOR_PASSWORD, 'every secret is unchanged, so nothing has to be changed in Vercel');
    const after = (await legacyPool.query(`SELECT (SELECT count(*)::int FROM drugs) AS drugs, (SELECT count(*)::int FROM ddi_pairs) AS pairs, (SELECT count(*)::int FROM patients) AS patients,
      (SELECT count(*)::int FROM prescriptions) AS rx, to_regclass('public.audit_log') IS NOT NULL AS audit, (SELECT array_agg(username ORDER BY username) FROM user_accounts) AS users`)).rows[0];
    check(after.drugs === want.drugs && after.pairs === want.pairs && after.patients === want.patients && after.rx === want.prescriptions && after.audit === true, 'the old database now holds the full dataset and the new tables', JSON.stringify(after));
    check(JSON.stringify(after.users) === JSON.stringify(['admin', ...demoUsers].sort()), 'all demo logins exist, including the demo administrator');
    const previous = new URL(v4.DOCTOR_DATABASE_URL); previous.pathname = new URL(legacy.ownerUrl).pathname;
    check((await open(previous.toString()).query('SELECT count(*)::int AS n FROM patients')).rows[0].n === want.patients, 'the database logins from before the reseed still work');
    const adminHash = (await legacyPool.query(`SELECT password_hash FROM user_accounts WHERE username = 'demo_admin'`)).rows[0].password_hash;
    check(await bcrypt.compare(v4.DEMO_DOCTOR_PASSWORD, adminHash), 'and so does the shared demo password on the new demo_admin login');

    console.log('\n>>> Refusals and errors');
    const nothing = bootstrap({}, ['--out', out]);
    check(nothing.status === 2 && /DEPLOY_DATABASE_URL/.test(nothing.out), 'without input and without a terminal it stops and names the missing variable');
    const notIgnored = path.resolve('bootstrap-not-ignored.tmp.txt');
    const refused = bootstrap(base, ['--out', notIgnored]);
    check(refused.status === 2 && /not git-ignored/.test(refused.out) && !existsSync(notIgnored), 'it refuses to write to a path that git does not ignore');
    const wrong = new URL(ownerUrl); wrong.password = 'wrong-password-123456'; // secret-scan: allow (made-up test value)
    const bad = bootstrap({ ...base, DEPLOY_DATABASE_URL: wrong.toString() }, ['--out', path.join(dir, 'never.txt')]);
    check(bad.status === 1 && /PostgreSQL user or password in the connection string was refused/.test(bad.out) && !bad.out.includes('wrong-password-123456') && !existsSync(path.join(dir, 'never.txt')), 'a wrong password gives a friendly error, never prints the password and writes no file');
    const badNeo = bootstrap({ ...base, DEPLOY_NEO4J_URI: 'http://db.test-host.net' }, ['--out', path.join(dir, 'never2.txt')]);
    check(badNeo.status !== 0 && /NEO4J_URI must start with/.test(badNeo.out), 'a Neo4j URI with the wrong scheme is refused before anything is changed');

    console.log('\n================================================================================');
    console.log(`ALL BOOTSTRAP TESTS PASSED: ${passed}/${passed} checks verified`);
    console.log('================================================================================');
  } finally {
    await Promise.all(pools.map((p) => p.end().catch(() => {})));
    // put the app's own logins back to the passwords in .env.local (PostgreSQL logins are cluster-wide)
    for (const [role, key] of [['app_doctor_user', 'APP_DOCTOR_DB_PASSWORD'], ['app_admin_user', 'APP_ADMIN_DB_PASSWORD']] as const) {
      const pw = process.env[key];
      if (!pw) continue;
      const { rows } = await dba.query(`SELECT format('ALTER ROLE ${role} PASSWORD %L', $1::text) AS s`, [pw]);
      await dba.query(rows[0].s).catch(() => {});
    }
    await dropLegacy?.();
    await dba.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch((e) => console.error('could not drop', dbName, e.message));
    await dba.end();
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
