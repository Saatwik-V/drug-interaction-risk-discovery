/**
 * The landing-page story: the synthetic demo patient Leilani Okoro, her six medicines and every DDInter record
 * among them. A hand-copied mirror of data/curated (CC BY-NC-SA 4.0 for the DDInter severities);
 * tests/unit-ts/story-regimen.test.ts recomputes it from the dataset with the reference graph and fails if
 * anything here drifts. Nothing is left out: a pair missing from STORY_PAIRS has no record at all.
 */
export type StorySeverity = 'Major' | 'Moderate' | 'Minor' | 'Unknown';

export const STORY_PATIENT = 'Leilani Okoro';
/** The demo doctor whose panel holds this patient. */
export const STORY_DOCTOR = 'dr_iyer';

export const STORY_DRUGS = ['ibuprofen', 'simvastatin', 'amlodipine', 'hydrochlorothiazide', 'losartan', 'metformin'] as const;
export type StoryDrug = (typeof STORY_DRUGS)[number];

export const STORY_PAIRS: Array<{ a: StoryDrug; b: StoryDrug; severity: StorySeverity }> = [
  { a: 'ibuprofen', b: 'simvastatin', severity: 'Unknown' },
  { a: 'ibuprofen', b: 'amlodipine', severity: 'Moderate' },
  { a: 'ibuprofen', b: 'hydrochlorothiazide', severity: 'Moderate' },
  { a: 'ibuprofen', b: 'losartan', severity: 'Moderate' },
  { a: 'ibuprofen', b: 'metformin', severity: 'Moderate' },
  { a: 'simvastatin', b: 'amlodipine', severity: 'Major' },
  { a: 'simvastatin', b: 'hydrochlorothiazide', severity: 'Unknown' },
  { a: 'simvastatin', b: 'losartan', severity: 'Unknown' },
  { a: 'simvastatin', b: 'metformin', severity: 'Unknown' },
  { a: 'amlodipine', b: 'metformin', severity: 'Unknown' },
  { a: 'hydrochlorothiazide', b: 'metformin', severity: 'Moderate' },
  { a: 'losartan', b: 'metformin', severity: 'Unknown' },
];

export function storyRecord(a: string, b: string) {
  return STORY_PAIRS.find((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a));
}

const significant = (s?: StorySeverity) => s === 'Major' || s === 'Moderate';

/**
 * The same rule the app's Cypher applies: a chain is a path of 2 or 3 Major or Moderate records between two drugs
 * of the regimen that have no Major or Moderate record of their own.
 */
export function storyChains(): StoryDrug[][] {
  const chains: StoryDrug[][] = [];
  const order = (d: StoryDrug) => STORY_DRUGS.indexOf(d);
  const walk = (path: StoryDrug[]) => {
    const start = path[0];
    const last = path[path.length - 1];
    if (path.length >= 3 && order(start) < order(last) && !significant(storyRecord(start, last)?.severity)) chains.push(path);
    if (path.length === 4) return;
    for (const next of STORY_DRUGS) {
      if (!path.includes(next) && significant(storyRecord(last, next)?.severity)) walk([...path, next]);
    }
  };
  STORY_DRUGS.forEach((d) => walk([d]));
  return chains;
}

export function storyCounts() {
  const chains = storyChains();
  const noRecord = chains.filter((c) => !storyRecord(c[0], c[c.length - 1]));
  return {
    records: STORY_PAIRS.length,
    chains: chains.length,
    findings: STORY_PAIRS.length + chains.length,
    oneBridge: chains.filter((c) => c.length === 3).length,
    twoBridges: chains.filter((c) => c.length === 4).length,
    chainsWithNoRecord: noRecord.length,
    pairsWithNoRecord: new Set(noRecord.map((c) => [c[0], c[c.length - 1]].sort().join('|'))).size,
  };
}
