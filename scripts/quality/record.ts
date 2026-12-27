/**
 * Records and checks the quality numbers that the public /api/system/quality route serves.
 *
 *   npm run quality:check
 *       Offline and fast (CI runs it). Fails when data/quality/results.json is stale: the dataset block must equal
 *       the counts of data/curated/*.json, the suite list must be the one in lib/system/quality.ts, every suite
 *       must be recorded as passing.
 *
 *   npm run quality:record -- --from-logs <dir> [--label <label>]
 *       Reads the output of a real run of every suite (files named <script>-<label>.log, plus <script>-<label>.exit
 *       with the exit status) and writes data/quality/results.json. Counts are parsed from each suite's own summary
 *       line; nothing is typed by hand. Run all suites first (they need the full local stack, see
 *       docs/03-build-run-test.md), for example with the loop in scripts/record-test-counts.sh.
 */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { datasetCounts, loadDataset } from '../../lib/curated/dataset';
import { SUITES, loadQuality, validateQuality, type QualityFile } from '../../lib/system/quality';
import type { QualitySuite } from '../../lib/contracts/v2';

const OUT = path.join('data', 'quality', 'results.json');

export interface ParsedSummary { passed?: number; failed?: number; total?: number }

/** Pulls the pass/fail counts out of one suite's log, using the summary line each runner prints. */
export function parseSummary(id: string, log: string): ParsedSummary {
  if (id === 'unit') {
    const pass = /^# pass (\d+)/m.exec(log), fail = /^# fail (\d+)/m.exec(log);
    return pass ? { passed: Number(pass[1]), failed: Number(fail?.[1] ?? 0), total: Number(pass[1]) + Number(fail?.[1] ?? 0) } : {};
  }
  if (id === 'python') {
    const ran = /^Ran (\d+) tests?/m.exec(log);
    const ok = /^OK\b/m.test(log);
    return ran ? { passed: ok ? Number(ran[1]) : 0, failed: ok ? 0 : Number(ran[1]), total: Number(ran[1]) } : {};
  }
  if (id === 'e2e') {
    const passed = /(\d+) passed/.exec(log), failed = /(\d+) failed/.exec(log);
    return passed ? { passed: Number(passed[1]), failed: Number(failed?.[1] ?? 0), total: Number(passed[1]) + Number(failed?.[1] ?? 0) } : {};
  }
  const m = /ALL .*? PASSED: (\d+)\/(\d+)/.exec(log);
  if (m) return { passed: Number(m[1]), failed: Number(m[2]) - Number(m[1]), total: Number(m[2]) };
  const bad = /(\d+) of (\d+)|FAILED/.exec(log);
  return bad ? { passed: 0, failed: 1 } : {};
}

const logBase = (id: string) => (id === 'lint' || id === 'typecheck' ? id : `test:${id}`);

export function recordFromLogs(dir: string, label: string): QualityFile {
  const suites: QualitySuite[] = SUITES.map((spec) => {
    const base = path.join(dir, `${logBase(spec.id)}-${label}`);
    if (!existsSync(`${base}.log`)) throw new Error(`Missing ${base}.log: run every suite first.`);
    const log = readFileSync(`${base}.log`, 'utf8');
    const exit = existsSync(`${base}.exit`) ? Number(readFileSync(`${base}.exit`, 'utf8').trim()) : undefined;
    if (exit === undefined && !spec.counted) throw new Error(`Missing ${base}.exit: ${spec.id} has no summary line, so its exit status is needed.`);
    const counts = spec.counted ? parseSummary(spec.id, log) : {};
    if (spec.counted && counts.passed === undefined) throw new Error(`Could not find the summary line of ${spec.id} in ${base}.log`);
    const ok = (exit === undefined || exit === 0) && (counts.failed ?? 0) === 0;
    return { id: spec.id, label: spec.label, command: spec.command, status: ok ? 'pass' : 'fail', ...counts } as QualitySuite;
  });
  return {
    schema: 1,
    recordedAt: new Date().toISOString(),
    node: process.version,
    note: 'Recorded from one run of every suite on the developer machine and CI-equivalent stack. These are facts about the repository at that time, not a live test run. Re-run `npm run quality:record` after changing code or data.',
    dataset: datasetCounts(loadDataset()),
    suites,
  };
}

function main() {
  const args = process.argv.slice(2);
  const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  if (args.includes('--check')) {
    const problems = validateQuality(loadQuality(), datasetCounts(loadDataset()));
    if (problems.length) {
      console.error('data/quality/results.json is stale or invalid:');
      for (const p of problems) console.error(`  - ${p}`);
      process.exitCode = 1;
      return;
    }
    console.log('data/quality/results.json matches the repository.');
    return;
  }
  const dir = arg('--from-logs');
  if (!dir) {
    console.error('Usage: quality:check  |  quality:record -- --from-logs <dir> [--label <label>]');
    process.exitCode = 2;
    return;
  }
  const rec = recordFromLogs(dir, arg('--label') ?? 'run');
  writeFileSync(OUT, JSON.stringify(rec, null, 2) + '\n');
  console.log(`wrote ${OUT}: ${rec.suites.map((s) => `${s.id}=${s.passed ?? s.status}`).join(' ')}`);
}

if (require.main === module) main();
