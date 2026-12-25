import { test } from 'node:test';
import assert from 'node:assert/strict';
import { severityRank, worstSeverity, pathSeverity } from '../../lib/risk-analysis/severity';
import { determineMaxSeverity } from '../../lib/risk-analysis/orchestrator';
import { explainPathway } from '../../lib/risk-analysis/explain';

test('severity ranking: Major > Moderate > Minor > Unknown > None', () => {
  assert.ok(severityRank('Major') > severityRank('Moderate'));
  assert.ok(severityRank('Moderate') > severityRank('Minor'));
  assert.ok(severityRank('Minor') > severityRank('Unknown'));
  assert.ok(severityRank('Unknown') > severityRank('None'));
  assert.equal(severityRank('nonsense'), severityRank('Unknown'));
  assert.equal(severityRank(null), severityRank('Unknown'));
});

test('worstSeverity picks the most severe label and handles empty input', () => {
  assert.equal(worstSeverity([]), 'None');
  assert.equal(worstSeverity(['Minor', 'Major', 'Moderate']), 'Major');
  assert.equal(worstSeverity(['Minor', null, 'Moderate']), 'Moderate');
  assert.equal(worstSeverity(['weird']), 'Unknown');
});

test('pathSeverity uses the WORST edge, not the first (regression)', () => {
  assert.equal(pathSeverity(['Minor', 'Major']), 'Major');
  assert.equal(pathSeverity(['Moderate']), 'Moderate');
  assert.equal(pathSeverity([]), 'Unknown');
});

test('determineMaxSeverity looks at direct findings and every path edge', () => {
  assert.equal(determineMaxSeverity([], []), 'None');
  assert.equal(determineMaxSeverity([{ severity_level: 'Minor' }], []), 'Minor');
  assert.equal(determineMaxSeverity([{ severity_level: 'Minor' }], [{ edge_severities: ['Moderate', 'Major'] }]), 'Major');
});

const warfarinPath = {
  nodes: ['warfarin', 'amiodarone', 'simvastatin'],
  edge_severities: ['Major', 'Major'],
  edge_mechanisms: [['Affected intra_extra-hepatic metabolism'], ['Affected intra_extra-hepatic metabolism']],
  edge_sources: ['DDInter+MecDDI', 'DDInter+MecDDI'],
  bridge_drugs: ['amiodarone'],
  hop_count: 2,
};

test('explainPathway restates the data and always carries the hypothesis caveat', () => {
  const e = explainPathway(warfarinPath);
  assert.equal(e.edges.length, 2);
  assert.match(e.headline, /warfarin and simvastatin have no documented direct interaction/);
  assert.match(e.headline, /amiodarone/);
  assert.equal(e.edges[0].from, 'warfarin');
  assert.equal(e.edges[1].to, 'simvastatin');
  assert.match(e.edges[0].sentence, /Major/);
  assert.match(e.edges[0].sentence, /intra_extra-hepatic metabolism/);
  assert.match(e.caveat, /hypothesis/i);
});

test('explainPathway copes with missing mechanisms and a 3-hop chain', () => {
  const e = explainPathway({
    nodes: ['a', 'b', 'c', 'd'], edge_severities: ['Minor'], edge_mechanisms: [], edge_sources: [],
    bridge_drugs: ['b', 'c'], hop_count: 3,
  });
  assert.equal(e.edges.length, 3);
  assert.equal(e.edges[1].severity, 'Unknown');
  assert.match(e.headline, /b and c/);
  assert.match(e.headline, /3 hops/);
});
