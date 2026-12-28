import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeNeighborhood, severityQuery, SHOW_MORE_MAX } from '../../lib/ui/graph/explore';
import { buildNeighborhoodModel, limitToHop } from '../../lib/ui/graph/model';
import type { NeighborhoodResponse } from '../../lib/contracts/v2';

function resp(over: Partial<NeighborhoodResponse> = {}): NeighborhoodResponse {
  const drug = (id: number, label: string, hop: number) => ({ id: `drug:${id}`, kind: 'drug' as const, label, hop, therapeuticClass: null });
  return {
  centers: ['drug:1'],
  hops: 3,
  truncated: true,
  nodes: [drug(1, 'amiodarone', 0), drug(2, 'a', 1), drug(3, 'b', 1), drug(4, 'c', 2), drug(5, 'd', 3)],
  edges: [
    { id: 'e1', source: 'drug:1', target: 'drug:2', type: 'INTERACTS_WITH', documented: true, severity: 'Major' },
    { id: 'e2', source: 'drug:1', target: 'drug:3', type: 'INTERACTS_WITH', documented: true, severity: 'Moderate' },
    { id: 'e3', source: 'drug:2', target: 'drug:4', type: 'INTERACTS_WITH', documented: true, severity: 'Major' },
    { id: 'e4', source: 'drug:4', target: 'drug:5', type: 'INTERACTS_WITH', documented: true, severity: 'Major' },
  ],
  hopSummary: [
    { hop: 1, shown: 2, available: 54, perParent: 12 },
    { hop: 2, shown: 1, available: null, perParent: 3 },
    { hop: 3, shown: 1, available: null, perParent: 2 },
  ],
  centerSummary: [{ id: 'drug:1', label: 'amiodarone', shown: 2, available: 54, bySeverity: { Major: 21, Moderate: 33, Minor: 0, Unrated: 38 } }],
  ...over,
} as NeighborhoodResponse;
}

test('explorer: states what is shown of how much, and what the filter hides', () => {
  const s = summarizeNeighborhood(resp(), 1, ['Major', 'Moderate'], 12);
  assert.equal(s.headline, 'Showing the 2 most severe of 54 Major or Moderate direct interactions of amiodarone.');
  assert.ok(String(s.lines.join(' ')).includes('38 more interactions have no severity rating and are hidden by the severity filter'));
  assert.equal(s.canShowMore, true);
  assert.equal(s.nextPerCenter, 24);
});

test('explorer: tab counts come from hopSummary and add up to what the deepest tab shows', () => {
  const s = summarizeNeighborhood(resp(), 1, ['Major', 'Moderate'], 12);
  assert.deepEqual(s.tabs.map((t) => t.total), [3, 4, 5]);
  assert.deepEqual(s.tabs.map((t) => t.added), [2, 1, 1]);
});

test('explorer: is identical whichever tab is selected (counts are stable)', () => {
  const a = summarizeNeighborhood(resp(), 1, ['Major'], 12).tabs;
  const b = summarizeNeighborhood(resp(), 3, ['Major'], 12).tabs;
  assert.deepEqual(a, b);
});

test('explorer: stops offering Show more at the hard maximum or when everything is shown', () => {
  assert.equal(summarizeNeighborhood(resp(), 1, ['Major'], SHOW_MORE_MAX).canShowMore, false);
  const done = resp({ centerSummary: [{ id: 'drug:1', label: 'amiodarone', shown: 2, available: 2, bySeverity: { Major: 1, Moderate: 1, Minor: 0, Unrated: 0 } }] });
  const s = summarizeNeighborhood(done, 1, ['Major', 'Moderate'], 12);
  assert.equal(s.canShowMore, false);
  assert.equal(s.headline, 'Showing all 2 Major or Moderate direct interactions of amiodarone.');
});

test('explorer: describes several drugs and the pairs between them', () => {
  const r = resp({
    centerSummary: [
      { id: 'drug:1', label: 'amiodarone', shown: 12, available: 54, bySeverity: { Major: 21, Moderate: 33, Minor: 0, Unrated: 0 } },
      { id: 'drug:9', label: 'warfarin', shown: 12, available: 136, bySeverity: { Major: 37, Moderate: 99, Minor: 0, Unrated: 0 } },
    ],
  });
  r.edges[0] = { ...r.edges[0], betweenCenters: true } as never;
  const s = summarizeNeighborhood(r, 1, ['Major', 'Moderate'], 12);
  assert.ok(String(s.headline).includes('amiodarone 12 of 54, warfarin 12 of 136'));
  assert.equal(s.betweenCenters, 1);
  assert.ok(String(s.lines.join(' ')).includes('between the drugs you searched'));
});

test('explorer: falls back to counting nodes against an older server', () => {
  const s = summarizeNeighborhood(resp({ hopSummary: undefined, centerSummary: undefined }), 2, ['Major'], 12);
  assert.deepEqual(s.tabs.map((t) => t.total), [3, 4, 5]);
  assert.ok(String(s.headline).includes('Showing 5 drugs and enzymes'));
});

test('explorer: builds the severity query in a fixed order', () => {
  assert.equal(severityQuery(['Unrated', 'Major', 'Minor']), 'major,minor,unrated');
});

test('explorer: hides the nodes a tab has not reached and the links that touch them', () => {
  const m = buildNeighborhoodModel(resp());
  const one = limitToHop(m, 1);
  assert.deepEqual(one.nodes.map((n) => n.id).sort(), ['drug:1', 'drug:2', 'drug:3']);
  assert.deepEqual(one.edges.map((e) => e.id).sort(), ['e1', 'e2']);
  assert.equal(limitToHop(m, 3).nodes.length, 5);
});
test('explorer: keeps the between-searched-drugs flag on the model edge', () => {
  const r = resp();
  r.edges[0] = { ...r.edges[0], betweenCenters: true } as never;
  assert.equal(buildNeighborhoodModel(r).edges.find((e) => e.id === 'e1')?.betweenCenters, true);
});
