import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import os from 'os';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync } from 'fs';
import {
  buildSubset, parseCsv, renderSubset, resolveRawDir, severityBreakdown, SUBSET_DIR,
} from '../../scripts/data/build-ddinter-subset';
import { loadDataset } from '../../lib/curated/dataset';

const read = (f: string) => readFileSync(path.join(SUBSET_DIR, f), 'utf8');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const manifest = JSON.parse(read('manifest.json'));

test('the committed subset matches its manifest (checksums, counts, severity breakdown)', () => {
  assert.equal(sha(read('drugs.json')), manifest.derived['drugs.json']);
  assert.equal(sha(read('pairs.json')), manifest.derived['pairs.json']);
  const ds = loadDataset();
  assert.equal(ds.drugs.length, manifest.counts.drugs);
  assert.equal(ds.interactions.length, manifest.counts.pairs);
  const sev = severityBreakdown(JSON.parse(read('pairs.json')));
  assert.deepEqual(sev, manifest.counts.severity);
  assert.equal(sev.Major + sev.Moderate + sev.Minor + sev.Unknown, manifest.counts.pairs);
  assert.match(manifest.licence, /CC BY-NC-SA 4\.0/);
  assert.ok(manifest.rawInputs.length >= 1 && manifest.rawInputs.every((f: { sha256: string }) => /^[0-9a-f]{64}$/.test(f.sha256)));
});

test('the subset directory carries its own notice and licence, and no MecDDI data', () => {
  for (const f of ['NOTICE.md', 'LICENSE.md']) assert.ok(existsSync(path.join(SUBSET_DIR, f)), f);
  assert.match(read('NOTICE.md'), /CC BY-NC-SA 4\.0/);
  assert.match(read('NOTICE.md'), /NonCommercial/);
  assert.match(read('NOTICE.md'), /ShareAlike/);
  assert.match(read('NOTICE.md'), /50\(D1\):D1200-D1207, 2022/);
  for (const f of ['drugs.json', 'pairs.json', 'manifest.json']) assert.doesNotMatch(read(f), /mecddi|mechanism/i, f);
});

test('pairs are canonical, unique, ids resolve, and severities are DDInter levels only', () => {
  const drugs = JSON.parse(read('drugs.json')) as { id: number }[];
  const ids = new Set(drugs.map((d) => d.id));
  const seen = new Set<string>();
  for (const [a, b, level] of JSON.parse(read('pairs.json')) as [number, number, string, string][]) {
    assert.ok(a < b && ids.has(a) && ids.has(b));
    assert.ok(['Major', 'Moderate', 'Minor', 'Unknown'].includes(level));
    assert.ok(!seen.has(`${a}|${b}`));
    seen.add(`${a}|${b}`);
  }
});

test('the seed files stay small enough for the free tiers', () => {
  for (const f of ['database/postgres/03_seed_synthetic.sql', 'database/neo4j/02_import.cypher']) {
    assert.ok(readFileSync(f).length < 3 * 1024 * 1024, `${f} under 3 MB`);
  }
});

// ---- the builder, on a tiny synthetic set of raw files (never real DDInter data) ----------------

function rawDir(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ddinter-test-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir;
}
const HEAD = 'DDInterID_A,Drug_A,DDInterID_B,Drug_B,Level\n';
const names = ['warfarin', 'acetylsalicylic acid', 'ibuprofen', 'amiodarone', 'simvastatin', 'clarithromycin', 'metoprolol', 'lisinopril', 'fluoxetine', 'tramadol', 'metformin'];
const idOf = (n: string) => `DDInter${names.indexOf(n) + 1}`;
const row = (a: string, b: string, l: string) => `${idOf(a)},${a},${idOf(b)},${b},${l}\n`;
/** Mentions every drug once (as a Minor pair with metformin) so the original ten are all present. */
const FILL = names.filter((n) => n !== 'metformin').map((n) => row(n, 'metformin', 'Minor')).join('');

test('builder: dedupes unordered pairs across files, keeps the more severe label on conflict, records ATC letters, is deterministic', () => {
  const dir = rawDir({
    'ddinter_downloads_code_A.csv': HEAD + row('warfarin', 'amiodarone', 'Moderate') + row('lisinopril', 'fluoxetine', 'Unknown') + FILL,
    'ddinter_downloads_code_B.csv': HEAD + row('amiodarone', 'warfarin', 'Major') + row('lisinopril', 'warfarin', 'Minor'),
    'notes.txt': 'not read',
  });
  const b1 = buildSubset(dir);
  const b2 = buildSubset(dir);
  assert.deepEqual(renderSubset(b1), renderSubset(b2));
  assert.equal(b1.drugs[0].name, 'warfarin');
  assert.equal(b1.drugs[1].name, 'aspirin', 'display alias, DDInter name kept');
  assert.equal(b1.drugs[1].ddinterName, 'acetylsalicylic acid');
  const wa = b1.pairs.find(([a, b]) => a === 1 && b === 4)!;
  assert.deepEqual(wa.slice(2), ['Major', 'A,B']);
  assert.equal(b1.pairs.find(([a, b]) => a === 1 && b === 8)![2], 'Minor');
  assert.equal(b1.pairs.filter(([a, b]) => a === 1 && b === 4).length, 1);
  assert.ok(b1.pairs.some(([, , l]) => l === 'Unknown'), 'Unknown stays Unknown');
  assert.deepEqual(b1.rawFiles.map((f) => f.file), ['ddinter_downloads_code_A.csv', 'ddinter_downloads_code_B.csv']);
});

test('builder: rejects a bad header, an unknown level, and a missing original drug', () => {
  assert.throws(() => buildSubset(rawDir({ 'ddinter_downloads_code_A.csv': 'a,b\n1,2\n' })), /unexpected header/);
  assert.throws(() => buildSubset(rawDir({ 'ddinter_downloads_code_A.csv': HEAD + row('warfarin', 'amiodarone', 'Severe') + FILL })), /unknown level/);
  assert.throws(() => buildSubset(rawDir({ 'ddinter_downloads_code_A.csv': HEAD + `DDInter1,warfarin,DDInter2,amiodarone,Major\n` })), /original drug/);
  assert.throws(() => buildSubset(rawDir({ 'other.csv': 'x' })), /No ddinter_downloads_code/);
});

test('raw directory comes from a validated environment value only', () => {
  assert.throws(() => resolveRawDir(undefined), /DDINTER_RAW_DIR/);
  assert.throws(() => resolveRawDir('relative/dir'), /absolute/);
  assert.throws(() => resolveRawDir('/definitely/not/here'), /does not exist/);
  assert.throws(() => resolveRawDir('/tmp/x\0y'), /NUL/);
  const dir = rawDir({});
  const file = path.join(dir, 'f.txt');
  writeFileSync(file, 'x');
  assert.throws(() => resolveRawDir(file), /not a directory/);
  mkdirSync(path.join(dir, 'real'));
  symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'));
  assert.equal(resolveRawDir(path.join(dir, 'link')), path.join(require('fs').realpathSync(dir), 'real'));
});

test('csv parser handles quotes, doubled quotes, CRLF and a trailing line without newline', () => {
  assert.deepEqual(parseCsv('a,"b,c","d""e"\r\nx,y,z'), [['a', 'b,c', 'd"e'], ['x', 'y', 'z']]);
});
