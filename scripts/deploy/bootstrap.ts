/**
 * One command that prepares the hosted databases for the Vercel deployment:
 *
 *   npm run deploy:bootstrap
 *
 *   1. reads the Neon owner connection string and the Aura credentials (from the environment,
 *      from the downloaded Aura file, or by asking you; secrets are never echoed)
 *   2. generates fresh random secrets with crypto (or reuses the ones already in deploy.env.local)
 *   3. creates the tables, constraints, triggers, demo data and the two least-privilege logins in
 *      PostgreSQL, creates the admin and demo accounts, and loads the graph into Neo4j
 *   4. checks the result with read-only queries on both databases
 *   5. writes deploy.env.local (git-ignored, mode 600) with the Vercel variables
 *
 * It needs only Node: no psql, no cypher-shell. Secret values are written to deploy.env.local and
 * nowhere else; everything this script prints is passed through a filter that masks them.
 * Full guide: docs/07-deployment.md
 */
import { readFileSync, writeFileSync, existsSync, chmodSync, openSync, closeSync, statSync } from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { Client } from 'pg';
import neo4j from 'neo4j-driver';
import bcrypt from 'bcryptjs';
import { getNeo4jConfig } from '../../lib/config/env';
import { isGraphUnreachable } from '../../lib/neo4j/errors';
import { withConnectRetry } from '../../lib/postgres/retry';
import { applyNeo4jSeed } from '../db/neo4j-seed';
import { upsertAccount, ADMIN_ACCOUNT, demoAccountSpecs } from '../db/accounts';
import { datasetCounts, loadDataset } from '../../lib/curated/dataset';
import { ask, askHidden, canPrompt } from './prompt';
import {
  InputError, deriveAppUrl, generateSecrets, parseAuraCredentials, parseEnvText, parseOwnerUrl, redact,
  renderDeployEnv, splitRolesFile, findMetaCommands, vercelVariableNames, type Neo4jInput, type Secrets, SECRET_KEYS,
} from './lib';

const USAGE = `Usage: npm run deploy:bootstrap -- [options]

Prepares the hosted PostgreSQL (Neon) and Neo4j (Aura) databases and writes deploy.env.local.

Inputs (environment variable, or you are asked; secrets are not echoed):
  DEPLOY_DATABASE_URL     Neon connection string of the database OWNER (postgresql://...?sslmode=require)
  DEPLOY_NEO4J_URI        Aura URI, for example neo4j+s://<id>.databases.neo4j.io
  DEPLOY_NEO4J_USERNAME   Aura user name (usually neo4j)
  DEPLOY_NEO4J_PASSWORD   Aura password
  DEPLOY_NEO4J_DATABASE   optional, only if Aura tells you a database name other than the default
  or --aura-file <path>   the credentials .txt file that Aura lets you download

Options:
  --out <file>      where to write the values (default deploy.env.local; must be git-ignored)
  --rotate          generate new secrets even if the output file already has some
  --reset-data      drop and recreate the PostgreSQL tables and demo data, and clear and reload the graph
                    (default: keep existing data). Existing secrets and database passwords are kept: this is how
                    you load an updated dataset into the live databases without pasting anything again.
  --no-demo         do not create the public demo_doctor account or demo variables
  --help            this text
`;

interface Options { out: string; rotate: boolean; resetData: boolean; demo: boolean; auraFile?: string; help: boolean }

function parseArgs(argv: string[]): Options {
  const o: Options = { out: 'deploy.env.local', rotate: false, resetData: false, demo: true, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--rotate') o.rotate = true;
    else if (a === '--reset-data') o.resetData = true;
    else if (a === '--no-demo') o.demo = false;
    else if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--out' || a === '--aura-file') {
      const v = argv[++i];
      if (!v) throw new InputError(`${a} needs a value.`);
      if (a === '--out') o.out = v; else o.auraFile = v;
    } else throw new InputError(`Unknown option ${a}. Try --help.`);
  }
  return o;
}

// ---- output that can never contain a secret -----------------------------------------------------

const known = new Set<string>();
const say = (line = '') => console.log(redact(line, known));
const warn = (line: string) => console.error(redact(line, known));
const remember = (...values: (string | undefined)[]) => values.forEach((v) => v && known.add(v));

// ---- inputs -------------------------------------------------------------------------------------

async function getOwnerUrl(existing: Record<string, string> = {}): Promise<string> {
  // DEPLOY_DATABASE_URL, else a DATABASE_URL line that was uncommented in the output file of an earlier run.
  let value = process.env.DEPLOY_DATABASE_URL?.trim() || existing.DATABASE_URL?.trim();
  if (!value) {
    if (!canPrompt()) throw new InputError('DEPLOY_DATABASE_URL is not set (the Neon connection string of the database owner), and there is no terminal to ask in.');
    say('Neon connection string (Neon console > Connect > copy the connection string of the owner role; it is not shown as you type):');
    value = await askHidden('  PostgreSQL URL: ');
  }
  const url = parseOwnerUrl(value);
  let decoded = url.password;
  try { decoded = decodeURIComponent(url.password); } catch { /* keep the raw form */ }
  remember(value, decoded, url.password);
  return value;
}

async function getNeo4j(auraFile?: string, existing: Record<string, string> = {}): Promise<Neo4jInput> {
  // Order: environment, then the downloaded Aura file, then the NEO4J_* lines of an earlier run's output file,
  // so a reseed does not need the credentials again.
  const previous = { uri: existing.NEO4J_URI, username: existing.NEO4J_USERNAME, password: existing.NEO4J_PASSWORD, database: existing.NEO4J_DATABASE };
  const fromFile = { ...previous, ...(auraFile ? parseAuraCredentials(readFileSync(auraFile, 'utf8')) : {}) };
  const pick = (name: string, fileValue?: string) => process.env[name]?.trim() || fileValue;
  let uri = pick('DEPLOY_NEO4J_URI', fromFile.uri);
  let username = pick('DEPLOY_NEO4J_USERNAME', fromFile.username);
  let password = pick('DEPLOY_NEO4J_PASSWORD', fromFile.password);
  const database = pick('DEPLOY_NEO4J_DATABASE', fromFile.database);
  if (!uri || !username || !password) {
    if (!canPrompt()) {
      const missing = [!uri && 'DEPLOY_NEO4J_URI', !username && 'DEPLOY_NEO4J_USERNAME', !password && 'DEPLOY_NEO4J_PASSWORD'].filter(Boolean).join(', ');
      throw new InputError(`${missing} not set (or pass --aura-file <the credentials file from Aura>), and there is no terminal to ask in.`);
    }
    say('Aura credentials (from the file you downloaded when you created the instance):');
    uri ??= await ask('  NEO4J_URI (neo4j+s://...): ');
    username ??= (await ask('  NEO4J_USERNAME [neo4j]: ')) || 'neo4j';
    password ??= await askHidden('  NEO4J_PASSWORD: ');
  }
  remember(password);
  // Reuse the app's own validation so a bad URI fails here with the same message the app would give.
  const config = getNeo4jConfig({ NEO4J_URI: uri, NEO4J_USERNAME: username, NEO4J_PASSWORD: password, NODE_ENV: 'production' });
  return { uri: config.uri, username: config.username, password: config.password, ...(database ? { database } : {}) };
}

// ---- PostgreSQL ---------------------------------------------------------------------------------

const SQL_DIR = path.join('database', 'postgres');
const read = (f: string) => readFileSync(path.join(SQL_DIR, f), 'utf8');

async function connectPg(url: string, label: string): Promise<Client> {
  return withConnectRetry(
    async () => {
      const client = new Client({ connectionString: url, connectionTimeoutMillis: 20_000 });
      client.on('error', () => {});
      await client.connect();
      return client;
    },
    { retries: 2, delayMs: 2000, onRetry: () => say(`  ${label}: the database is not answering yet (a Neon compute may be waking up); trying again...`) }
  );
}

/** What psql did in 05_roles_rbac.sql with \set/\getenv/\gexec, done with the driver and proper quoting. */
async function createLoginRoles(client: Client, secrets: Secrets) {
  const lit = (v: string) => client.escapeLiteral(v);
  await client.query(`
    DO $roles$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_doctor') THEN CREATE ROLE role_doctor NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'role_admin') THEN CREATE ROLE role_admin NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_doctor_user') THEN
        EXECUTE format('CREATE USER app_doctor_user WITH PASSWORD %L', ${lit(secrets.APP_DOCTOR_DB_PASSWORD)}::text);
      ELSE
        EXECUTE format('ALTER USER app_doctor_user WITH PASSWORD %L', ${lit(secrets.APP_DOCTOR_DB_PASSWORD)}::text);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_admin_user') THEN
        EXECUTE format('CREATE USER app_admin_user WITH PASSWORD %L', ${lit(secrets.APP_ADMIN_DB_PASSWORD)}::text);
      ELSE
        EXECUTE format('ALTER USER app_admin_user WITH PASSWORD %L', ${lit(secrets.APP_ADMIN_DB_PASSWORD)}::text);
      END IF;
    END
    $roles$;
  `);
}

async function setupPostgres(ownerUrl: string, secrets: Secrets, o: Options): Promise<{ freshSchema: boolean }> {
  const client = await connectPg(ownerUrl, 'PostgreSQL');
  try {
    const has = await client.query(`SELECT to_regclass('public.patients') IS NOT NULL AS present;`);
    const present: boolean = has.rows[0].present;
    const freshSchema = !present || o.resetData;

    const { psqlPart, plainPart } = splitRolesFile(read('05_roles_rbac.sql'));
    if (findMetaCommands(plainPart).length > 0) throw new Error('05_roles_rbac.sql has psql meta-commands after the bootstrap marker; they cannot run through a driver.');
    if (!/\\gexec|\\getenv/.test(psqlPart)) throw new Error('05_roles_rbac.sql no longer matches what the bootstrap expects before its marker.');

    if (freshSchema) {
      say(present ? '-> --reset-data: dropping and recreating the tables' : '-> creating tables, constraints, triggers and demo data');
      // One transaction for all three files: either the whole schema exists or nothing does, so a
      // failed run can simply be repeated.
      await client.query('BEGIN');
      try {
        for (const f of ['01_schema.sql', '02_constraints_indexes.sql', '03_seed_synthetic.sql']) {
          say(`   database/postgres/${f}`);
          await client.query(read(f)); // no parameters: simple query protocol, several statements and $$ bodies are fine
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      }
    } else {
      say('-> tables already exist: keeping the data (use --reset-data to recreate it)');
    }

    say('-> roles role_doctor / role_admin, logins app_doctor_user / app_admin_user, grants');
    await client.query('BEGIN');
    try {
      await createLoginRoles(client, secrets);
      await client.query(plainPart);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    }

    say('-> application logins');
    const run = (sql: string, params: unknown[]) => client.query(sql, params as unknown[]);
    await upsertAccount(run, { ...ADMIN_ACCOUNT, password: secrets.SEED_ADMIN_PASSWORD });
    say('   admin (ADMIN)');
    if (o.demo) {
      for (const account of demoAccountSpecs(secrets.DEMO_DOCTOR_PASSWORD)) {
        await upsertAccount(run, account);
        say(`   ${account.username} (${account.role}, public demo account)`);
      }
    }
    return { freshSchema };
  } finally {
    await client.end().catch(() => {});
  }
}

interface PgCounts { drugs: number; interactionPairs: number; patients: number; prescriptions: number; accounts: number }

/** Read-only checks, made with the two app logins exactly as Vercel will connect. */
async function smokePostgres(doctorUrl: string, adminUrl: string, secrets: Secrets, demo: boolean): Promise<PgCounts> {
  const doctor = await connectPg(doctorUrl, 'app_doctor_user');
  const admin = await connectPg(adminUrl, 'app_admin_user');
  try {
    const n = async (c: Client, sql: string) => Number((await c.query(sql)).rows[0].n);
    const counts: PgCounts = {
      drugs: await n(doctor, 'SELECT count(*) AS n FROM drugs'),
      interactionPairs: await n(doctor, 'SELECT count(*) AS n FROM ddi_pairs'),
      patients: await n(doctor, 'SELECT count(*) AS n FROM patients'),
      prescriptions: await n(doctor, 'SELECT count(*) AS n FROM prescriptions'),
      accounts: await n(admin, 'SELECT count(*) AS n FROM user_accounts'),
    };
    // The doctor login must NOT be able to read credentials.
    let denied = false;
    try { await doctor.query('SELECT 1 FROM user_accounts LIMIT 1'); } catch (e) { denied = (e as { code?: string }).code === '42501'; }
    if (!denied) throw new Error('app_doctor_user can read user_accounts: the roles were not set up correctly.');
    // The admin password in the file really is the one stored (as a hash) for "admin".
    const hash = (await admin.query(`SELECT password_hash FROM user_accounts WHERE username = 'admin'`)).rows[0]?.password_hash;
    if (!hash || !(await bcrypt.compare(secrets.SEED_ADMIN_PASSWORD, hash))) throw new Error('The stored admin password hash does not match.');
    if (demo) {
      for (const account of demoAccountSpecs(secrets.DEMO_DOCTOR_PASSWORD)) {
        const dh = (await admin.query(`SELECT password_hash FROM user_accounts WHERE username = $1`, [account.username])).rows[0]?.password_hash;
        if (!dh || !(await bcrypt.compare(secrets.DEMO_DOCTOR_PASSWORD, dh))) throw new Error(`The stored ${account.username} password hash does not match.`);
      }
    }
    return counts;
  } finally {
    await doctor.end().catch(() => {});
    await admin.end().catch(() => {});
  }
}

// ---- Neo4j --------------------------------------------------------------------------------------

async function setupNeo4j(input: Neo4jInput, wipe: boolean): Promise<{ drugs: number; edges: number }> {
  const driver = neo4j.driver(input.uri, neo4j.auth.basic(input.username, input.password), {
    connectionTimeout: 15_000, connectionAcquisitionTimeout: 30_000, maxTransactionRetryTime: 15_000,
  });
  const session = () => driver.session(input.database ? { database: input.database } : undefined);
  try {
    // A new Aura instance needs about a minute before it accepts connections.
    const deadline = Date.now() + 120_000;
    for (let attempt = 1; ; attempt++) {
      try { await driver.verifyConnectivity(); break; } catch (err) {
        if (!isGraphUnreachable(err) || Date.now() > deadline) throw err;
        say(`  Neo4j is not answering yet (attempt ${attempt}); an Aura instance can take a minute after it is created...`);
        await new Promise((r) => setTimeout(r, 10_000));
      }
    }
    await applyNeo4jSeed(async (statement) => {
      const s = session();
      try { await s.run(statement); } finally { await s.close(); }
    }, say, undefined, { wipe });
    return await neo4jCounts(driver, input);
  } finally {
    await driver.close();
  }
}

async function neo4jCounts(driver: ReturnType<typeof neo4j.driver>, input: Neo4jInput): Promise<{ drugs: number; edges: number }> {
  const s = driver.session({ ...(input.database ? { database: input.database } : {}), defaultAccessMode: neo4j.session.READ });
  try {
    const r = await s.run('MATCH (d:Drug) WITH count(d) AS drugs OPTIONAL MATCH ()-[r:INTERACTS_WITH]->() RETURN drugs, count(r) AS edges');
    const row = r.records[0];
    return { drugs: neo4j.integer.toNumber(row.get('drugs')), edges: neo4j.integer.toNumber(row.get('edges')) };
  } finally {
    await s.close();
  }
}

// ---- output file --------------------------------------------------------------------------------

function assertOutputIsSafe(out: string) {
  const abs = path.resolve(out);
  // exit 0 = ignored, 1 = NOT ignored (refuse), 128 = not inside a git repository (nothing to leak into)
  const r = spawnSync('git', ['check-ignore', '-q', abs], { cwd: process.cwd() });
  if (r.status === 1) throw new InputError(`${out} is not git-ignored, so it could be committed by accident. Use deploy.env.local (ignored) or add the file to .gitignore.`);
  const tracked = spawnSync('git', ['ls-files', '--error-unmatch', abs], { cwd: process.cwd(), stdio: 'ignore' });
  if (tracked.status === 0) throw new InputError(`${out} is tracked by git. Refusing to write secrets into it.`);
}

function writePrivateFile(file: string, content: string) {
  const fd = openSync(file, 'w', 0o600);
  closeSync(fd);
  chmodSync(file, 0o600); // also fixes a file that already existed with looser permissions
  writeFileSync(file, content, { mode: 0o600 });
  chmodSync(file, 0o600);
}

// ---- main ---------------------------------------------------------------------------------------

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) { console.log(USAGE); return; }
  assertOutputIsSafe(options.out);

  const existing = existsSync(options.out) ? parseEnvText(readFileSync(options.out, 'utf8')) : {};
  const ownerUrl = await getOwnerUrl(existing);
  const neo = await getNeo4j(options.auraFile, existing);

  const { secrets, reused, created } = generateSecrets(existing, options.rotate);
  remember(...SECRET_KEYS.map((k) => secrets[k]), neo.password);
  say(reused.length ? `Reusing ${reused.length} secret(s) from ${options.out}; generated ${created.length}${options.rotate ? ' (--rotate)' : ''}.` : `Generated ${created.length} new secrets with crypto.randomBytes.`);

  const doctorUrl = deriveAppUrl(ownerUrl, 'app_doctor_user', secrets.APP_DOCTOR_DB_PASSWORD);
  const adminUrl = deriveAppUrl(ownerUrl, 'app_admin_user', secrets.APP_ADMIN_DB_PASSWORD);
  remember(doctorUrl, adminUrl);

  say('\nPostgreSQL');
  const { freshSchema } = await setupPostgres(ownerUrl, secrets, options);
  say('\nNeo4j');
  const graph = await setupNeo4j(neo, options.resetData);

  say('\nChecking both databases with read-only queries');
  const pg = await smokePostgres(doctorUrl, adminUrl, secrets, options.demo);
  const want = datasetCounts(loadDataset());
  say(`  PostgreSQL: ${pg.drugs} drugs, ${pg.interactionPairs} documented interaction pairs, ${pg.patients} patients, ${pg.prescriptions} prescriptions, ${pg.accounts} application accounts`);
  say(`  Neo4j:      ${graph.drugs} drugs, ${graph.edges} interaction edges`);
  say('  app_doctor_user cannot read user_accounts: confirmed');
  // Whenever the schema was just (re)created the full dataset must be there. Against tables that were kept,
  // an older, smaller dataset is allowed (the original 10 drugs and 9 pairs) but is called out.
  const minimum = freshSchema ? want : { drugs: 10, pairs: 9 };
  if (pg.drugs < minimum.drugs || pg.interactionPairs < minimum.pairs || graph.drugs < want.drugs || graph.edges < want.pairs) {
    throw new Error(`The counts are lower than the demo data should give (expected ${want.drugs} drugs and ${want.pairs} interaction pairs/edges).`);
  }
  if (!freshSchema && (pg.drugs < want.drugs || pg.patients < want.patients)) {
    say(`  NOTE: PostgreSQL still holds the older, smaller data (${pg.drugs} drugs, ${pg.patients} patients). The graph was updated to ${graph.drugs} drugs.`);
    say('        Run again with --reset-data to load the full dataset into PostgreSQL too (existing secrets are kept).');
  }

  writePrivateFile(options.out, renderDeployEnv({
    doctorUrl, adminUrl, ownerUrl, neo4j: neo, secrets, demo: options.demo, generatedAt: new Date().toISOString(),
  }));
  const mode = (statSync(options.out).mode & 0o777).toString(8);

  const names = vercelVariableNames(neo, options.demo);
  say(`\nDone. The values are in ${options.out} (permissions ${mode}, git-ignored). Nothing secret was printed above.`);
  say('\nVariable NAMES to add in Vercel (Project > Settings > Environment Variables):');
  for (const name of names) say(`  ${name}`);
  say(`\nTo copy the values, open ${options.out} on this computer and copy the block between the two "VERCEL ENVIRONMENT VARIABLES" lines:`);
  say(`  open ${options.out}        # macOS; or: code ${options.out}`);
  say('DATABASE_URL comes from the Neon integration in Vercel; do not paste it.');
  say(`The "admin" login password is SEED_ADMIN_PASSWORD in ${options.out}; keep it private.`);
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  warn(`\nbootstrap failed: ${message}`);
  if (/password authentication failed/i.test(message)) warn('  -> The PostgreSQL user or password in the connection string was refused. Copy the connection string again from the Neon console.');
  if (/unauthorized|authentication failure/i.test(message)) warn('  -> Aura refused the username or password. Check the credentials file from when you created the instance.');
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|Failed to connect/i.test(message)) warn('  -> The database could not be reached. Check the host name, your internet connection and that the Aura instance is running (not paused).');
  process.exitCode = err instanceof InputError ? 2 : 1;
});
