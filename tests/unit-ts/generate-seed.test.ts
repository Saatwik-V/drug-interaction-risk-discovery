import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { GENERATED_FILES, PAIR_CHUNK, generateAll, generateNeo4jImport, generatePostgresSeed, staleFiles } from '../../scripts/db/generate-seed';
import { loadDataset, type Dataset } from '../../lib/curated/dataset';
import { splitCypher } from '../../scripts/db/neo4j-seed';

const ds = loadDataset();

test('the generator is deterministic: same data in, same bytes out', () => {
  const a = generateAll();
  const b = generateAll(loadDataset());
  assert.deepEqual(a, b);
  assert.equal(generatePostgresSeed(ds), generatePostgresSeed(structuredClone(ds)));
  assert.equal(generateNeo4jImport(ds), generateNeo4jImport(structuredClone(ds)));
});

test('the generated files committed in the repository are current', () => {
  assert.deepEqual(staleFiles('.'), []);
});

test('the output carries no timestamp and says it is generated', () => {
  for (const content of Object.values(generateAll())) {
    assert.match(content, /GENERATED FILE: do not edit by hand/);
    assert.doesNotMatch(content, /\b20\d\d-\d\d-\d\dT\d\d:/, 'no generation timestamp (it would make --check flap)');
  }
});

test('changing the data changes the output (so a stale file is detected)', () => {
  const changed: Dataset = structuredClone(ds);
  changed.interactions[3].severity = 'Moderate';
  const dir = mkdtempSync(path.join(tmpdir(), 'gen-'));
  for (const [file, content] of Object.entries(generateAll(ds))) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content);
  }
  assert.deepEqual(staleFiles(dir, generateAll(ds)), []);
  assert.deepEqual(staleFiles(dir, generateAll(changed)).sort(), Object.values(GENERATED_FILES).sort());
  assert.deepEqual(staleFiles(path.join(dir, 'missing'), generateAll(ds)).sort(), Object.values(GENERATED_FILES).sort(), 'a missing file counts as stale');
});

test('--check exits 1 and names the stale files; exits 0 when current', () => {
  const script = path.resolve('scripts/db/generate-seed.ts');
  const tsx = path.resolve('node_modules/tsx/dist/cli.mjs');
  const dir = mkdtempSync(path.join(tmpdir(), 'gen-check-'));
  const files = generateAll();
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content);
  }
  const ok = spawnSync(process.execPath, [tsx, script, '--check'], { cwd: dir, encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  writeFileSync(path.join(dir, GENERATED_FILES.neo4j), readFileSync(path.join(dir, GENERATED_FILES.neo4j), 'utf8') + '\n// hand edit\n');
  const bad = spawnSync(process.execPath, [tsx, script, '--check'], { cwd: dir, encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /02_import\.cypher/);
  assert.doesNotMatch(bad.stderr, /03_seed_synthetic\.sql/);
});

test('the PostgreSQL seed loads every drug, pair, patient and prescription of the dataset', () => {
  const sql = generatePostgresSeed(ds);
  assert.equal((sql.match(/^\(\d+, '[^']*', '[^']*'\)[,;]$/gm) ?? []).length, ds.drugs.length);
  assert.match(sql, /INSERT INTO ddi_pairs \(pair_id, drug_a_id, drug_b_id, note\)/);
  assert.equal((sql.match(/^\(\d+, \d+, \d+, (NULL|'[^']*')\)[,;]$/gm) ?? []).length, ds.interactions.length);
  assert.equal((sql.match(/^\(\d+, '(Major|Moderate|Minor|Unknown)', 'DDInter', '[A-Z,]*'\)[,;]$/gm) ?? []).length, ds.interactions.length);
  assert.equal((sql.match(/^\(\d+, 'DDInter', 'DDInter\d+', /gm) ?? []).length, ds.drugs.length);
  assert.equal((sql.match(/, 'ACTIVE', '/g) ?? []).length, ds.patients.reduce((n, p) => n + p.prescriptions.length, 0));
  assert.doesNotMatch(sql, /INSERT INTO ddi_mechanisms/);
  assert.doesNotMatch(sql, /Affected (cellular|excretion|gastro|intra|organization)|Pharmacodynamic (additive|antagonistic)/);
  assert.match(sql, /CC BY-NC-SA 4\.0/);
  assert.doesNotMatch(sql, /password_hash|bcrypt|\$2[aby]\$/);
});

test('the Neo4j import is one idempotent statement per kind of data and splits cleanly', () => {
  const cypher = generateNeo4jImport(ds);
  const statements = splitCypher(cypher);
  assert.equal(statements.length, 8 + Math.ceil(ds.interactions.length / PAIR_CHUNK));
  for (const s of statements) {
    assert.match(s, /\bMERGE\b/);
    assert.doesNotMatch(s, /\bCREATE\s+[(\[]/, 'MERGE only, so running it twice changes nothing');
  }
  assert.equal((cypher.match(/INTERACTS_WITH/g) ?? []).length >= 1, true);
  assert.ok(statements.some((s) => /MERGE \(d\)-\[r:SUBSTRATE_OF\]->\(t\)/.test(s)));
  assert.ok(statements.some((s) => /MERGE \(d\)-\[r:PROLONGS_QT\]->\(e\)/.test(s)));
});
