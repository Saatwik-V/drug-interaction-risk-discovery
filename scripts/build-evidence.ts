/**
 * Turns docs/results/test-counts.txt (written by scripts/record-test-counts.sh from real runs) into
 * lib/ui/generated/evidence.json, which the System page reads. Nothing is invented: a suite that is
 * not in the recording is simply not listed. Never fails the build: if the file is missing the
 * committed JSON stays as it is.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const src = path.join(root, 'docs/results/test-counts.txt');
const out = path.join(root, 'lib/ui/generated/evidence.json');

interface Suite { name: string; command: string; passed: number; total?: number }
const LABEL: Record<string, string> = {
  'test:unit': 'Unit tests (TypeScript)', 'test:python': 'Data pipeline tests (Python)', 'test:integration': 'Integration: PostgreSQL and graph',
  'test:auth': 'Authentication and roles', 'test:hardening': 'Security hardening', 'test:hosted': 'Hosted-database readiness',
  'test:e2e': 'Browser tests (Playwright)', 'test:demo': 'Public demo mode', 'test:bootstrap': 'Deployment bootstrap',
};

try {
  const text = fs.readFileSync(src, 'utf8');
  const recorded = /^# recorded ([^\s,]+)/m.exec(text)?.[1] ?? null;
  const suites: Suite[] = [];
  for (const block of text.split(/\n(?=\$ )/)) {
    const cmd = /^\$ (.+)$/m.exec(block)?.[1];
    if (!cmd) continue;
    const key = /(test:[a-z0-9]+)/.exec(cmd)?.[1];
    if (!key) continue;
    let passed: number | undefined;
    let total: number | undefined;
    const slash = /(\d+)\/(\d+) (?:checks|assertions)/.exec(block);
    const hashPass = /^# pass (\d+)/m.exec(block);
    const hashTests = /^# tests (\d+)/m.exec(block);
    const ran = /^Ran (\d+) tests/m.exec(block);
    const pw = /(\d+) passed/.exec(block);
    if (slash) { passed = Number(slash[1]); total = Number(slash[2]); }
    else if (hashPass) { passed = Number(hashPass[1]); total = Number(hashTests?.[1] ?? hashPass[1]); }
    else if (ran) { passed = total = Number(ran[1]); }
    else if (pw) { passed = total = Number(pw[1]); }
    if (passed != null) suites.push({ name: LABEL[key] ?? key, command: cmd.replace('--silent ', ''), passed, total });
  }
  const sum = suites.reduce((s, x) => s + x.passed, 0);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ recordedAt: recorded, total: sum, suites }, null, 2) + '\n');
  console.log(`evidence: ${suites.length} suites, ${sum} checks`);
} catch (e) {
  console.warn('evidence: kept the committed file (' + (e as Error).message + ')');
}
