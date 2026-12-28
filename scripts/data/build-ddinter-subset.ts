/**
 * Maintainer step: derive the committed DDInter demo subset (data/ddinter-subset/) from the raw DDInter
 * download files. CI and the app never run this: they use the committed subset, whose checksums are
 * verified by tests/unit-ts/ddinter-subset.test.ts.
 *
 *   DDINTER_RAW_DIR=/path/to/ddinter_downloads npm run data:ddinter-subset
 *   DDINTER_RAW_DIR=/path/to/ddinter_downloads npm run data:ddinter-subset -- --check   (rebuild in memory and compare)
 *
 * The raw directory comes from an environment variable only (never a command-line argument), must be an
 * existing directory, and only files named ddinter_downloads_code_<LETTER>.csv inside it are read.
 *
 * Data licence: DDInter is CC BY-NC-SA 4.0 (Xiong et al., Nucleic Acids Research 50(D1):D1200-D1207, 2022).
 * The derived subset is therefore kept in its own directory with its own notice and licence; see
 * data/ddinter-subset/NOTICE.md. Nothing from MecDDI (all rights reserved) is read or written here.
 *
 * Rules (also recorded in manifest.json):
 *   1. Drugs: the name roster in scripts/data/subset-selection.ts, matched case-insensitively against the
 *      DDInter drug name. The original ten demo drugs get ids 1-10; every other drug gets the next id in
 *      alphabetical order of name.
 *   2. Pairs: every DDInter pair whose two drugs are both in the roster. Pairs are unordered, so a pair that
 *      appears in several files (one per ATC group) is kept once; the ATC letters of the files it appears in
 *      are kept as atc. If two files disagree on a severity the more severe label is kept (never happens in
 *      the data checked so far; the rule only makes the build deterministic).
 *   3. Severity is DDInter's own level: Major, Moderate, Minor, or Unknown (shown to users as "unrated").
 *      Nothing is invented, upgraded or downgraded.
 *   4. Pair ids are 1..N in order of (drug_a id, drug_b id) with drug_a id < drug_b id.
 */
import { createHash } from 'crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'fs';
import path from 'path';
import { DISPLAY_NAME, ORIGINAL_TEN, ROSTER } from './subset-selection';

export const SUBSET_DIR = path.join('data', 'ddinter-subset');
export const SUBSET_FILES = { drugs: 'drugs.json', pairs: 'pairs.json', manifest: 'manifest.json' } as const;
const RAW_FILE = /^ddinter_downloads_code_([A-Z])\.csv$/;

export type Level = 'Major' | 'Moderate' | 'Minor' | 'Unknown';
const RANK: Record<Level, number> = { Major: 3, Moderate: 2, Minor: 1, Unknown: 0 };
const LEVELS = new Set<string>(Object.keys(RANK));

export interface SubsetDrug { id: number; name: string; ddinterId: string; ddinterName: string; class: string }
/** [drug_a id, drug_b id, severity, ATC letters of the DDInter files the pair appears in] */
export type SubsetPair = [number, number, Level, string];

export interface SubsetBuild {
  drugs: SubsetDrug[];
  pairs: SubsetPair[];
  rawFiles: { file: string; rows: number; sha256: string }[];
  rosterNotInDdinter: string[];
  ddinterDrugCount: number;
  ddinterPairCount: number;
}

/** Validates the environment variable and returns the real path of the directory. Throws on anything odd. */
export function resolveRawDir(value: string | undefined): string {
  if (!value) throw new Error('Set DDINTER_RAW_DIR to the directory that holds ddinter_downloads_code_*.csv');
  if (value.includes('\0')) throw new Error('DDINTER_RAW_DIR contains a NUL byte');
  if (!path.isAbsolute(value)) throw new Error('DDINTER_RAW_DIR must be an absolute path');
  if (!existsSync(value)) throw new Error('DDINTER_RAW_DIR does not exist');
  const real = realpathSync(value);
  if (!statSync(real).isDirectory()) throw new Error('DDINTER_RAW_DIR is not a directory');
  return real;
}

/** Minimal RFC 4180 parser (quoted fields, doubled quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const sha256 = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex');

export function buildSubset(rawDir: string): SubsetBuild {
  const files = readdirSync(rawDir).filter((f) => RAW_FILE.test(f)).sort();
  if (!files.length) throw new Error('No ddinter_downloads_code_<LETTER>.csv files found in DDINTER_RAW_DIR');

  const nameById = new Map<string, string>();
  const pairs = new Map<string, { a: string; b: string; level: Level; atc: Set<string> }>();
  const rawFiles: SubsetBuild['rawFiles'] = [];
  for (const f of files) {
    const letter = RAW_FILE.exec(f)![1];
    const buf = readFileSync(path.join(rawDir, f));
    const rows = parseCsv(buf.toString('utf8').replace(/^\uFEFF/, ''));
    const head = rows.shift() ?? [];
    if (head.join(',') !== 'DDInterID_A,Drug_A,DDInterID_B,Drug_B,Level') throw new Error(`${f}: unexpected header ${head.join(',')}`);
    for (const [ida, na, idb, nb, level] of rows) {
      if (!LEVELS.has(level)) throw new Error(`${f}: unknown level "${level}"`);
      nameById.set(ida, na);
      nameById.set(idb, nb);
      const [a, b] = ida < idb ? [ida, idb] : [idb, ida];
      const key = `${a}|${b}`;
      const cur = pairs.get(key);
      if (!cur) pairs.set(key, { a, b, level: level as Level, atc: new Set([letter]) });
      else {
        cur.atc.add(letter);
        if (RANK[level as Level] > RANK[cur.level]) cur.level = level as Level;
      }
    }
    rawFiles.push({ file: f, rows: rows.length, sha256: sha256(buf) });
  }

  const idByName = new Map<string, string>();
  for (const [id, n] of nameById) idByName.set(n.toLowerCase(), id);

  const classOf = new Map<string, string>();
  for (const [cls, names] of Object.entries(ROSTER)) for (const n of names) if (!classOf.has(n)) classOf.set(n, cls);
  const roster = [...classOf.keys()];
  const present = roster.filter((n) => idByName.has(n));
  const rosterNotInDdinter = roster.filter((n) => !idByName.has(n)).sort();
  for (const o of ORIGINAL_TEN) if (!idByName.has(o)) throw new Error(`original drug ${o} is not in DDInter`);

  const rest = present.filter((n) => !(ORIGINAL_TEN as readonly string[]).includes(n)).sort();
  const order = [...ORIGINAL_TEN, ...rest];
  const drugs: SubsetDrug[] = order.map((n, i) => ({
    id: i + 1,
    name: DISPLAY_NAME[n] ?? n,
    ddinterId: idByName.get(n)!,
    ddinterName: nameById.get(idByName.get(n)!)!,
    class: classOf.get(n)!,
  }));
  const idOfDdinter = new Map(drugs.map((d) => [d.ddinterId, d.id]));

  const out: SubsetPair[] = [];
  for (const p of pairs.values()) {
    const x = idOfDdinter.get(p.a);
    const y = idOfDdinter.get(p.b);
    if (x === undefined || y === undefined) continue;
    out.push([Math.min(x, y), Math.max(x, y), p.level, [...p.atc].sort().join(',')]);
  }
  out.sort((l, r) => l[0] - r[0] || l[1] - r[1]);
  return { drugs, pairs: out, rawFiles, rosterNotInDdinter, ddinterDrugCount: nameById.size, ddinterPairCount: pairs.size };
}

export function severityBreakdown(pairs: SubsetPair[]): Record<Level, number> {
  const c: Record<Level, number> = { Major: 0, Moderate: 0, Minor: 0, Unknown: 0 };
  for (const p of pairs) c[p[2]]++;
  return c;
}

export function serializeDrugs(drugs: SubsetDrug[]): string {
  return '[\n' + drugs.map((d) => '  ' + JSON.stringify(d)).join(',\n') + '\n]\n';
}
export function serializePairs(pairs: SubsetPair[]): string {
  return '[\n' + pairs.map((p) => '  ' + JSON.stringify(p)).join(',\n') + '\n]\n';
}

export function buildManifest(b: SubsetBuild, drugsText: string, pairsText: string) {
  return {
    dataset: 'DDInter demo subset',
    source: 'DDInter, http://ddinter.scbdd.com',
    citation: 'Xiong G, et al. DDInter: an online drug-drug interaction database towards improving clinical decision-making and patient safety. Nucleic Acids Research 50(D1):D1200-D1207, 2022.',
    licence: 'CC BY-NC-SA 4.0 (see NOTICE.md and LICENSE.md in this directory)',
    selectionRule: 'Generic-name roster in scripts/data/subset-selection.ts; every DDInter pair with both drugs in the roster is kept with its DDInter severity.',
    severityRule: 'DDInter level as published (Major, Moderate, Minor, Unknown). Unknown is shown as "unrated". Nothing invented.',
    counts: {
      drugs: b.drugs.length,
      pairs: b.pairs.length,
      severity: severityBreakdown(b.pairs),
      ddinterDrugsSeen: b.ddinterDrugCount,
      ddinterUnorderedPairsSeen: b.ddinterPairCount,
    },
    rosterNamesNotInDdinter: b.rosterNotInDdinter,
    rawInputs: b.rawFiles,
    derived: {
      'drugs.json': sha256(drugsText),
      'pairs.json': sha256(pairsText),
    },
  };
}

export function renderSubset(b: SubsetBuild): Record<string, string> {
  const drugsText = serializeDrugs(b.drugs);
  const pairsText = serializePairs(b.pairs);
  return {
    [SUBSET_FILES.drugs]: drugsText,
    [SUBSET_FILES.pairs]: pairsText,
    [SUBSET_FILES.manifest]: JSON.stringify(buildManifest(b, drugsText, pairsText), null, 2) + '\n',
  };
}

function main() {
  const check = process.argv.includes('--check');
  const rendered = renderSubset(buildSubset(resolveRawDir(process.env.DDINTER_RAW_DIR)));
  let stale = 0;
  for (const [name, text] of Object.entries(rendered)) {
    const file = path.join(SUBSET_DIR, name);
    if (check) {
      if (!existsSync(file) || readFileSync(file, 'utf8') !== text) { console.error(`stale: ${file}`); stale++; }
    } else {
      writeFileSync(file, text);
      console.log(`wrote ${file} (${Buffer.byteLength(text)} bytes)`);
    }
  }
  if (check) {
    if (stale) process.exitCode = 1;
    else console.log('The committed DDInter subset matches the raw files.');
  }
}

if (require.main === module) main();
