import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPatientModel, countModel, describeChange, diffModels, findingsAtHop, visibleView } from '../../lib/ui/graph/model';
import { assessDrugs, drugByName } from '../fixtures/v2-kb';
import type { Assessment } from '../../lib/ui/api';

/** An assessment shaped like POST /api/patients/:id/analyze-risk, built from the test-only knowledge base. */
function assess(names: string[], maxHop = 3): Assessment {
  const { direct, paths, hypotheses } = assessDrugs(names, maxHop);
  return {
    assessment_id: 1,
    patient: { patient_id: 1, mrn: 'MRN-1', full_name: 'Test Patient', date_of_birth: '1950-01-01', gender: 'Female', is_synthetic: true },
    active_prescriptions: names.map((n, i) => {
      const d = drugByName(n);
      return { prescription_id: i + 1, patient_id: 1, drug_id: d.id, canonical_name: d.name, therapeutic_class: d.cls, dosage: '10 mg', frequency: 'Once daily', status: 'ACTIVE', start_date: '2026-01-01', end_date: null, prescribed_by: 'dr' };
    }),
    summary: { total_active_medications: names.length, direct_interaction_count: direct.length, multi_hop_candidate_count: paths.length, max_severity_found: 'Major', max_hop_depth_searched: maxHop },
    graph_status: 'ok',
    direct_findings: direct,
    multi_hop_candidates: paths,
    enzyme_hypotheses: hypotheses,
    scientific_disclaimer: '',
  } as unknown as Assessment;
}

const REGIMEN = ['warfarin', 'amiodarone', 'simvastatin', 'metoprolol'];

test('the prescribed drugs are anchors and every documented pair is a hop-1 finding', () => {
  const m = buildPatientModel(assess(REGIMEN));
  assert.equal(m.anchors.length, REGIMEN.length);
  const c = countModel(m);
  assert.equal(c.pairwise, c.perHop[1]);
  assert.ok(c.perHop[1] >= 3, 'warfarin-amiodarone, amiodarone-simvastatin and amiodarone-metoprolol are documented');
  assert.ok(m.findings.filter((f) => f.kind === 'direct').every((f) => f.edges.length === 1));
});

test('the graph finds more than a pairwise lookup, and the difference is the hidden count', () => {
  const m = buildPatientModel(assess(REGIMEN));
  const c = countModel(m);
  assert.ok(c.graph > c.pairwise, 'multi-hop findings exist for this regimen');
  assert.equal(c.hidden, c.graph - c.pairwise);
  const chain = m.findings.find((f) => f.kind === 'pathway' && /warfarin/.test(f.title) && /simvastatin/.test(f.title));
  assert.ok(chain, 'warfarin to simvastatin through amiodarone is found');
  assert.equal(chain!.hop, 2);
});

test('pairwise mode shows only the prescribed drugs and documented pairs', () => {
  const m = buildPatientModel(assess(REGIMEN));
  const pw = visibleView(m, 3, 'pairwise');
  assert.ok(pw.nodes.every((n) => n.anchor));
  assert.ok(pw.edges.every((e) => e.documented));
  const full = visibleView(m, 3, 'graph');
  assert.ok(full.nodes.length > pw.nodes.length);
  assert.equal(findingsAtHop(m, 3, 'pairwise').length, countModel(m).pairwise);
});

test('raising the hop adds nodes and never removes any', () => {
  const m = buildPatientModel(assess(REGIMEN));
  const n1 = visibleView(m, 1, 'graph').nodes.length;
  const n2 = visibleView(m, 2, 'graph').nodes.length;
  const n3 = visibleView(m, 3, 'graph').nodes.length;
  assert.ok(n1 <= n2 && n2 <= n3);
  assert.ok(n2 > n1);
});

test('severity filter hides findings of that severity only', () => {
  const m = buildPatientModel(assess(REGIMEN));
  const onlyMajor = findingsAtHop(m, 3, 'graph', { severities: new Set(['Major']), showDocumented: true, showHypotheses: true });
  assert.ok(onlyMajor.every((f) => f.severity === 'Major' || f.severity === 'Unknown'));
  const none = findingsAtHop(m, 3, 'graph', { severities: new Set(), showDocumented: true, showHypotheses: true });
  assert.ok(none.length <= onlyMajor.length);
});

test('adding a drug is described with the number of new pathways and how many are Major', () => {
  const before = buildPatientModel(assess(REGIMEN));
  const after = buildPatientModel(assess([...REGIMEN, 'clarithromycin']));
  const diff = diffModels(before, after);
  assert.ok(diff.added.length > 0);
  assert.equal(diff.removed.length, 0);
  assert.ok(diff.addedEdgeIds.length > 0);
  const text = describeChange('add', 'clarithromycin', diff);
  assert.match(text, new RegExp(`Adding clarithromycin created ${diff.added.length} new pathway`));
  assert.match(text, /Major|none are Major/);
});

test('removing the same drug clears exactly what adding it created', () => {
  const base = buildPatientModel(assess(REGIMEN));
  const withDrug = buildPatientModel(assess([...REGIMEN, 'clarithromycin']));
  const added = diffModels(base, withDrug).added.map((f) => f.key).sort();
  const removed = diffModels(withDrug, base).removed.map((f) => f.key).sort();
  assert.deepEqual(removed, added);
  assert.match(describeChange('remove', 'clarithromycin', diffModels(withDrug, base)), /Removing clarithromycin cleared \d+ pathway/);
});

test('finding keys and node ids are stable between runs, so positions can be kept', () => {
  const a = buildPatientModel(assess(REGIMEN));
  const b = buildPatientModel(assess(REGIMEN));
  assert.deepEqual(a.findings.map((f) => f.key), b.findings.map((f) => f.key));
  assert.deepEqual(a.nodes.map((n) => n.id), b.nodes.map((n) => n.id));
});

test('a regimen with no interactions gives an empty, honest model', () => {
  const m = buildPatientModel(assess(['aspirin']));
  assert.equal(m.findings.length, 0);
  assert.equal(countModel(m).graph, 0);
});

test('an enzyme hypothesis is drawn through the enzyme, dashed, and never counted as documented', () => {
  // amiodarone inhibits CYP3A4 and atorvastatin is cleared by it, in the test knowledge base
  const m = buildPatientModel(assess(['amiodarone', 'atorvastatin', 'metoprolol']));
  const hyp = m.findings.filter((f) => f.kind === 'hypothesis');
  assert.ok(hyp.length >= 1, 'a hypothesis exists for this regimen');
  for (const f of hyp) {
    assert.equal(f.documented, false);
    assert.equal(f.nodes.length, 3, 'drug, enzyme, drug');
    assert.ok(f.viaEnzyme);
    const es = f.edges.map((id) => m.edges.find((e) => e.id === id)!);
    assert.ok(es.every((e) => e.documented === false));
  }
  const c = countModel(m);
  assert.equal(c.hypotheses, hyp.length);
  const noHyp = findingsAtHop(m, 3, 'graph', { severities: new Set(['Major', 'Moderate', 'Minor']), showDocumented: true, showHypotheses: false });
  assert.ok(noHyp.every((f) => f.kind !== 'hypothesis'));
});

import { evidenceLabel } from '../../lib/ui/graph/severity';
test('evidence labels credit only DDInter', () => {
  assert.equal(evidenceLabel('DDInter+MecDDI'), 'DDInter');
  assert.equal(evidenceLabel('DDInter'), 'DDInter');
  assert.equal(evidenceLabel(null), 'DDInter');
});
