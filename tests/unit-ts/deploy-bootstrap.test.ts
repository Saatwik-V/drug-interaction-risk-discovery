import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { requireEnv, getJwtSecret, getNeo4jConfig } from '../../lib/config/env';
import {
  generateSecrets, isAcceptableSecret, SECRET_KEYS, parseEnvText, renderDeployEnv, parseAuraCredentials, parseOwnerUrl,
  deriveAppUrl, splitRolesFile, findMetaCommands, vercelVariableNames, redact, InputError, BLOCK_START, BLOCK_END,
} from '../../scripts/deploy/lib';

const OWNER = 'postgresql://neondb_owner:npg_Ab12Cd34@ep-quiet-name-123456-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require'; // secret-scan: allow (made-up test value)

test('generated secrets are long, accepted by the app, and different every time', () => {
  const a = generateSecrets().secrets;
  const b = generateSecrets().secrets;
  assert.ok(a.JWT_SECRET.length >= 48, 'JWT_SECRET is at least 48 characters');
  assert.doesNotThrow(() => getJwtSecret({ JWT_SECRET: a.JWT_SECRET }));
  for (const key of SECRET_KEYS) {
    assert.doesNotThrow(() => requireEnv(key, { [key]: a[key] }), key); // not a placeholder
    assert.notEqual(a[key], b[key], `${key} differs between runs`);
  }
  assert.match(a.APP_DOCTOR_DB_PASSWORD, /^[0-9a-f]{48}$/);
  assert.match(a.APP_ADMIN_DB_PASSWORD, /^[0-9a-f]{48}$/);
  assert.notEqual(a.APP_DOCTOR_DB_PASSWORD, a.APP_ADMIN_DB_PASSWORD);
  assert.match(a.DEMO_DOCTOR_PASSWORD, /^demo-[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  assert.ok(a.SEED_ADMIN_PASSWORD.length >= 20 && a.SEED_ADMIN_PASSWORD !== a.DEMO_DOCTOR_PASSWORD);
});

test('existing secrets are kept unless --rotate; weak or placeholder ones are replaced', () => {
  const first = generateSecrets().secrets;
  const again = generateSecrets({ ...first });
  assert.deepEqual(again.secrets, first);
  assert.equal(again.created.length, 0);
  assert.equal(again.reused.length, SECRET_KEYS.length);

  const partial = generateSecrets({ JWT_SECRET: first.JWT_SECRET, APP_DOCTOR_DB_PASSWORD: 'short', SEED_ADMIN_PASSWORD: 'change-me-change-me-change-me' });
  assert.equal(partial.secrets.JWT_SECRET, first.JWT_SECRET);
  assert.notEqual(partial.secrets.APP_DOCTOR_DB_PASSWORD, 'short');
  assert.notEqual(partial.secrets.SEED_ADMIN_PASSWORD, 'change-me-change-me-change-me');
  assert.deepEqual([...partial.reused], ['JWT_SECRET']);

  const rotated = generateSecrets({ ...first }, true);
  for (const key of SECRET_KEYS) assert.notEqual(rotated.secrets[key], first[key], `${key} rotated`);
  assert.equal(rotated.reused.length, 0);
});

test('isAcceptableSecret rejects short, placeholder and whitespace values', () => {
  assert.equal(isAcceptableSecret('JWT_SECRET', 'x'.repeat(47)), false);
  assert.equal(isAcceptableSecret('JWT_SECRET', 'x'.repeat(48)), true);
  assert.equal(isAcceptableSecret('JWT_SECRET', 'change-me-' + 'x'.repeat(48)), false);
  assert.equal(isAcceptableSecret('JWT_SECRET', 'a b '.repeat(20)), false);
});

const sample = () => {
  const secrets = generateSecrets().secrets;
  return {
    secrets,
    input: {
      doctorUrl: deriveAppUrl(OWNER, 'app_doctor_user', secrets.APP_DOCTOR_DB_PASSWORD),
      adminUrl: deriveAppUrl(OWNER, 'app_admin_user', secrets.APP_ADMIN_DB_PASSWORD),
      ownerUrl: OWNER,
      neo4j: { uri: 'neo4j+s://abc123.databases.neo4j.io', username: 'neo4j', password: 'aura-pass-0123456789' }, // secret-scan: allow (made-up test value)
      secrets, demo: true, generatedAt: '2026-12-27T00:00:00.000Z',
    },
  };
};

test('the output file has a copy block with exactly the Vercel variable names, and the owner URL only as a comment', () => {
  const { input, secrets } = sample();
  const text = renderDeployEnv(input);
  const block = text.slice(text.indexOf(BLOCK_START), text.indexOf(BLOCK_END));
  assert.deepEqual(Object.keys(parseEnvText(block)), vercelVariableNames({}, true));
  assert.deepEqual(vercelVariableNames({}, true), ['DOCTOR_DATABASE_URL', 'ADMIN_DATABASE_URL', 'NEO4J_URI', 'NEO4J_USERNAME', 'NEO4J_PASSWORD', 'JWT_SECRET', 'DEMO_MODE', 'DEMO_DOCTOR_PASSWORD']);
  const parsed = parseEnvText(text);
  assert.equal(parsed.DATABASE_URL, undefined, 'DATABASE_URL is commented out (the Neon integration provides it)');
  assert.ok(text.includes(`# DATABASE_URL=${OWNER}`));
  assert.equal(parsed.JWT_SECRET, secrets.JWT_SECRET);
  assert.equal(parsed.DEMO_MODE, 'true');
  // keys the next run needs to stay idempotent
  for (const key of SECRET_KEYS) assert.equal(parsed[key], secrets[key], key);
});

test('the Vercel block is not polluted by private values (admin password, database passwords)', () => {
  const { input, secrets } = sample();
  const text = renderDeployEnv(input);
  const block = text.slice(text.indexOf(BLOCK_START), text.indexOf(BLOCK_END));
  assert.ok(!block.includes(secrets.SEED_ADMIN_PASSWORD), 'the admin password is not in the paste block');
  assert.doesNotMatch(block, /SEED_ADMIN_PASSWORD|APP_(DOCTOR|ADMIN)_DB_PASSWORD|DATABASE_URL=postgres.*neondb_owner/);
});

test('--no-demo leaves the demo variables out; a Neo4j database name is added when given', () => {
  const { input } = sample();
  const text = renderDeployEnv({ ...input, demo: false, neo4j: { ...input.neo4j, database: 'abc123' } });
  const parsed = parseEnvText(text);
  assert.equal(parsed.DEMO_MODE, undefined);
  assert.equal(parsed.NEO4J_DATABASE, 'abc123');
  assert.ok(vercelVariableNames({ database: 'abc123' }, false).includes('NEO4J_DATABASE'));
  assert.ok(!vercelVariableNames({}, false).includes('DEMO_MODE'));
});

test('the Neo4j values written for Vercel are accepted by the app in production', () => {
  const { input } = sample();
  const parsed = parseEnvText(renderDeployEnv(input));
  assert.doesNotThrow(() => getNeo4jConfig({ NODE_ENV: 'production', NEO4J_URI: parsed.NEO4J_URI, NEO4J_USERNAME: parsed.NEO4J_USERNAME, NEO4J_PASSWORD: parsed.NEO4J_PASSWORD }));
});

test('parseEnvText ignores comments and blank lines, strips quotes and "export"', () => {
  assert.deepEqual(parseEnvText('# c\n\nA=1\nexport B="two words"\nC=\'3\'\n  D = 4  \nnot a line\n#E=5\n'), { A: '1', B: 'two words', C: '3', D: '4' });
});

test('parseAuraCredentials reads the downloaded credentials file', () => {
  const file = '# Wait 60 seconds before connecting using these details\nNEO4J_URI=neo4j+s://abc123.databases.neo4j.io\nNEO4J_USERNAME=neo4j\nNEO4J_PASSWORD=Zx9-made-up-password\nNEO4J_DATABASE=neo4j\nAURA_INSTANCEID=abc123\nAURA_INSTANCENAME=Instance01\n'; // secret-scan: allow (made-up test value)
  assert.deepEqual(parseAuraCredentials(file), { uri: 'neo4j+s://abc123.databases.neo4j.io', username: 'neo4j', password: 'Zx9-made-up-password', database: 'neo4j' }); // secret-scan: allow (made-up test value)
  assert.deepEqual(parseAuraCredentials('nothing useful'), {});
});

test('parseOwnerUrl: accepts a Neon string; refuses others with a message that never repeats the password', () => {
  assert.equal(parseOwnerUrl(OWNER).username, 'neondb_owner');
  for (const bad of ['mysql://u:secretpw99@h/db', 'postgresql://u@h/db', 'postgresql://u:secretpw99@h', 'not a url secretpw99']) { // secret-scan: allow (made-up test value)
    try { parseOwnerUrl(bad); assert.fail(`${bad} should be refused`); } catch (e) {
      assert.ok(e instanceof InputError);
      assert.doesNotMatch((e as Error).message, /secretpw99/);
    }
  }
});

test('deriveAppUrl keeps host and database, swaps the login, requires TLS, drops channel_binding', () => {
  const url = new URL(deriveAppUrl(OWNER, 'app_doctor_user', 'abc123def456'));
  assert.equal(url.protocol, 'postgresql:');
  assert.equal(url.username, 'app_doctor_user');
  assert.equal(url.password, 'abc123def456');
  assert.equal(url.hostname, 'ep-quiet-name-123456-pooler.us-east-2.aws.neon.tech');
  assert.equal(url.pathname, '/neondb');
  assert.equal(url.searchParams.get('sslmode'), 'require');
  assert.equal(url.searchParams.get('channel_binding'), null);
  assert.ok(!url.toString().includes('neondb_owner') && !url.toString().includes('npg_Ab12Cd34'));
});

test('deriveAppUrl adds sslmode=require to a remote URL that lacks it, keeps verify-full, leaves localhost plain', () => {
  assert.equal(new URL(deriveAppUrl('postgresql://o:ownerpw99@db.example-host.net:5432/app', 'u', 'p4ssw0rd1')).searchParams.get('sslmode'), 'require'); // secret-scan: allow (made-up test value)
  assert.equal(new URL(deriveAppUrl('postgresql://o:ownerpw99@db.example-host.net/app?sslmode=verify-full', 'u', 'p4ssw0rd1')).searchParams.get('sslmode'), 'verify-full'); // secret-scan: allow (made-up test value)
  assert.equal(new URL(deriveAppUrl('postgresql://o:ownerpw99@localhost:5433/app', 'u', 'p4ssw0rd1')).searchParams.get('sslmode'), null); // secret-scan: allow (made-up test value)
});

test('deriveAppUrl encodes characters that would break a URL', () => {
  const url = new URL(deriveAppUrl('postgresql://o:ownerpw99@localhost/app', 'u', 'a/b@c:d#e?f')); // secret-scan: allow (made-up test value)
  assert.equal(decodeURIComponent(url.password), 'a/b@c:d#e?f');
  assert.equal(url.hostname, 'localhost');
});

test('05_roles_rbac.sql: psql-only part before the marker, plain SQL after it', () => {
  const sql = readFileSync('database/postgres/05_roles_rbac.sql', 'utf8');
  const { psqlPart, plainPart } = splitRolesFile(sql);
  assert.ok(findMetaCommands(psqlPart).length > 0, 'the part before the marker still uses psql');
  assert.deepEqual(findMetaCommands(plainPart), [], 'nothing after the marker needs psql');
  assert.match(plainPart, /GRANT role_doctor TO app_doctor_user;/);
  assert.match(plainPart, /REVOKE ALL ON TABLE user_accounts FROM role_doctor;/);
  assert.match(psqlPart, /CREATE USER app_doctor_user/);
  assert.doesNotMatch(plainPart, /CREATE USER app_/, 'the logins are created by the script, not after the marker');
  assert.throws(() => splitRolesFile('SELECT 1;'), /marker/);
});

test('the other SQL files the bootstrap sends through the driver contain no psql meta-commands', () => {
  for (const f of ['01_schema.sql', '02_constraints_indexes.sql', '03_seed_synthetic.sql']) {
    assert.deepEqual(findMetaCommands(readFileSync(`database/postgres/${f}`, 'utf8')), [], f);
  }
});

test('redact masks every known secret and ignores very short values', () => {
  assert.equal(redact('connect postgresql://u:hunter2hunter2@h/db failed', ['hunter2hunter2']), 'connect postgresql://u:***@h/db failed'); // secret-scan: allow (made-up test value)
  assert.equal(redact('abc', ['a']), 'abc');
  assert.equal(redact('x secretvalue1 y secretvalue1', ['secretvalue1']), 'x *** y ***');
});
