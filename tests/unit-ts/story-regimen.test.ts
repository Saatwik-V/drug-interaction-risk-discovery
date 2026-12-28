import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDataset } from '../../lib/curated/dataset';
import { ReferenceGraph } from '../../lib/curated/reference-graph';
import { STORY_DOCTOR, STORY_DRUGS, STORY_PAIRS, STORY_PATIENT, storyChains, storyCounts, storyRecord } from '../../lib/demo/story-regimen';

const ds = loadDataset();
const patient = ds.patients.find((p) => p.fullName === STORY_PATIENT)!;
const ids = patient.prescriptions.map((r) => r.drugId);
const nameOf = new Map(ds.drugs.map((d) => [d.id, d.name]));
const key = (names: string[]) => [names.join('>'), [...names].reverse().join('>')].sort()[0];

test('the story patient and regimen are the seeded ones', () => {
  assert.equal(patient.primaryDoctor, STORY_DOCTOR);
  assert.deepEqual(ids.map((i) => nameOf.get(i)).sort(), [...STORY_DRUGS].sort());
});

test('every record among the six medicines is listed, with the dataset severity', () => {
  const real = ds.interactions.filter((i) => ids.includes(i.drugA) && ids.includes(i.drugB));
  assert.equal(STORY_PAIRS.length, real.length);
  for (const i of real) assert.equal(storyRecord(nameOf.get(i.drugA)!, nameOf.get(i.drugB)!)?.severity, i.severity);
});

test('the headline gap really is a gap', () => {
  assert.equal(storyRecord('hydrochlorothiazide', 'losartan'), undefined);
  assert.equal(storyRecord('hydrochlorothiazide', 'ibuprofen')?.severity, 'Moderate');
  assert.equal(storyRecord('ibuprofen', 'losartan')?.severity, 'Moderate');
});

test('the chains are the same ones the graph rules find', () => {
  const reference = new ReferenceGraph(ds).documentedChains(ids).map((c) => key(c.nodes));
  assert.deepEqual(storyChains().map(key).sort(), reference.sort());
});

test('the numbers on the landing page', () => {
  assert.deepEqual(storyCounts(), { records: 12, chains: 13, findings: 25, oneBridge: 6, twoBridges: 7, chainsWithNoRecord: 5, pairsWithNoRecord: 3 });
});
