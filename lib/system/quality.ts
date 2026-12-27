/**
 * The recorded quality numbers (data/quality/results.json), written by `npm run quality:record` from the logs of a
 * real run of every suite, and checked against the repository by `npm run quality:check`. They are facts about the
 * repository at the time of that run, not a live test run, and the API says so.
 */
import resultsJson from '../../data/quality/results.json';
import type { QualityResponse, QualitySuite } from '../contracts/v2';

export interface QualityFile extends QualityResponse {
  schema: 1;
  node?: string;
}

/** The suites the file must list, in display order. `npm run quality:check` fails if a suite is added or removed without re-recording. */
export const SUITES: Array<{ id: string; label: string; command: string; counted: boolean }> = [
  { id: 'lint', label: 'Lint', command: 'npm run lint', counted: false },
  { id: 'typecheck', label: 'Type check', command: 'npm run typecheck', counted: false },
  { id: 'unit', label: 'Unit tests', command: 'npm run test:unit', counted: true },
  { id: 'python', label: 'Python preprocessing tests', command: 'npm run test:python', counted: true },
  { id: 'integration', label: 'Integration tests', command: 'npm run test:integration', counted: true },
  { id: 'auth', label: 'Authentication and RBAC tests', command: 'npm run test:auth', counted: true },
  { id: 'hardening', label: 'Hardening tests', command: 'npm run test:hardening', counted: true },
  { id: 'hosted', label: 'Hosted-readiness tests', command: 'npm run test:hosted', counted: true },
  { id: 'demo', label: 'Public demo tests', command: 'npm run test:demo', counted: true },
  { id: 'v2', label: 'v2 API and data tests', command: 'npm run test:v2', counted: true },
  { id: 'legacy', label: 'Pre-v2 database compatibility tests', command: 'npm run test:legacy', counted: true },
  { id: 'bootstrap', label: 'Deployment bootstrap tests', command: 'npm run test:bootstrap', counted: true },
  { id: 'e2e', label: 'Browser end-to-end tests', command: 'npm run test:e2e', counted: true },
];

export function loadQuality(): QualityFile {
  return resultsJson as unknown as QualityFile;
}

export function validateQuality(q: QualityFile, currentDataset: QualityFile['dataset']): string[] {
  const errs: string[] = [];
  if (q.schema !== 1) errs.push('schema must be 1');
  if (!q.recordedAt || Number.isNaN(Date.parse(q.recordedAt))) errs.push('recordedAt is missing or not a date');
  for (const k of Object.keys(currentDataset) as Array<keyof typeof currentDataset>) {
    if (q.dataset?.[k] !== currentDataset[k]) errs.push(`dataset.${k} is ${q.dataset?.[k]} but the curated data has ${currentDataset[k]}: run npm run quality:record`);
  }
  const ids = (q.suites ?? []).map((s: QualitySuite) => s.id);
  if (ids.join(',') !== SUITES.map((s) => s.id).join(',')) errs.push(`suites must be exactly: ${SUITES.map((s) => s.id).join(', ')}`);
  for (const s of q.suites ?? []) {
    const spec = SUITES.find((x) => x.id === s.id);
    if (!spec) continue;
    if (s.command !== spec.command) errs.push(`suite ${s.id}: command must be "${spec.command}"`);
    if (s.status !== 'pass') errs.push(`suite ${s.id} is recorded as ${s.status}`);
    if (spec.counted && !(Number.isInteger(s.passed) && (s.passed as number) > 0)) errs.push(`suite ${s.id} needs a passed count above zero`);
    if (spec.counted && (s.failed ?? 0) !== 0) errs.push(`suite ${s.id} records failures`);
  }
  return errs;
}
