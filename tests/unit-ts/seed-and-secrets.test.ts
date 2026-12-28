import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'child_process';
import { mkdtempSync, writeFileSync, mkdirSync, copyFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { splitCypher } from '../../scripts/db/seed-neo4j';
import { PAIR_CHUNK } from '../../scripts/db/generate-seed';
import { loadDataset } from '../../lib/curated/dataset';

test('splitCypher drops comment lines and splits on statement-ending semicolons', () => {
  const src = '// header; with semicolon\nCREATE CONSTRAINT a IF NOT EXISTS\nFOR (d:Drug) REQUIRE d.x IS UNIQUE;\n\n// another\nUNWIND [\n  // inline comment\n  {id: 1}\n] AS d\nMERGE (n:Drug {id: d.id});\n';
  const s = splitCypher(src);
  assert.equal(s.length, 2);
  assert.match(s[0], /^CREATE CONSTRAINT a/);
  assert.match(s[1], /MERGE \(n:Drug/);
  assert.doesNotMatch(s.join('\n'), /comment/);
});

test('the real seed files split into statements without leftovers', () => {
  const c = splitCypher(readFileSync('database/neo4j/01_constraints.cypher', 'utf8'));
  const i = splitCypher(readFileSync('database/neo4j/02_import.cypher', 'utf8'));
  assert.equal(c.length, 7); // 2 Drug constraints, 3 indexes, 2 new constraints (Target, Effect)
  // drugs, 2 target kinds, effects, 3 role types, QT effect edges, plus the DDInter pairs in chunks of PAIR_CHUNK
  assert.equal(i.length, 8 + Math.ceil(loadDataset().interactions.length / PAIR_CHUNK));
  for (const s of [...c, ...i]) assert.doesNotMatch(s, /^\s*\/\//m);
});

// --- scripts/check-no-secrets.sh: a tripwire must actually trip ---------------------------
const SCRIPT = path.resolve('scripts/check-no-secrets.sh');
function scanRepoWith(files: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'secretscan-'));
  mkdirSync(path.join(dir, 'scripts'));
  copyFileSync(SCRIPT, path.join(dir, 'scripts', 'check-no-secrets.sh'));
  const run = (args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  run(['init', '-q']);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), content);
  }
  run(['add', '-A']);
  return spawnSync('bash', ['scripts/check-no-secrets.sh'], { cwd: dir, encoding: 'utf8' });
}

test('secret scan passes on a clean tree', () => {
  const r = scanRepoWith({ 'a.ts': 'const x = process.env.JWT_SECRET;\n', '.env.example': 'JWT_SECRET=change-me\nDATABASE_URL=postgresql://u:change-me@localhost:5432/db\n' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('secret scan fails on a tracked .env file', () => {
  assert.equal(scanRepoWith({ '.env': 'A=1\n' }).status, 1);
  assert.equal(scanRepoWith({ '.env.local': 'A=1\n' }).status, 1);
});

test('secret scan fails on a hard-coded password, a URL password and a private key', () => {
  assert.equal(scanRepoWith({ 'a.ts': "const password = 'hunter2hunter2';\n" }).status, 1);  // secret-scan: allow (test input)
  assert.equal(scanRepoWith({ 'a.ts': 'const u = "postgresql://app:Sup3rSecret@db:5432/x";\n' }).status, 1);  // secret-scan: allow (test input)
  assert.equal(scanRepoWith({ 'k.txt': '-----BEGIN RSA PRIVATE KEY-----\nabc\n' }).status, 1);  // secret-scan: allow (test input)
});

test('secret scan honours the explicit allow marker', () => {
  const r = scanRepoWith({ 'a.ts': "const password = 'hunter2hunter2'; // secret-scan: allow (test fixture)\n" });
  assert.equal(r.status, 0, r.stdout);
});
