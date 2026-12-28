import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  datasetCounts, loadDataset, validateDataset,
} from '../../lib/curated/dataset';
import { ReferenceGraph } from '../../lib/curated/reference-graph';

const ds = loadDataset();
const graph = new ReferenceGraph(ds);
const patient = (name: string) => ds.patients.find((p) => p.fullName === name)!;
const ids = (name: string) => patient(name).prescriptions.map((r) => r.drugId);

test('the curated dataset is internally consistent', () => {
  assert.deepEqual(validateDataset(ds), []);
});

test('the dataset has the intended size and keeps the original ids', () => {
  const c = datasetCounts(ds);
  assert.ok(c.drugs >= 250 && c.drugs <= 400, `drugs ${c.drugs}`);
  assert.ok(c.targets >= 10 && c.targets <= 14, `targets ${c.targets}`);
  assert.ok(c.pairs >= 5000, `pairs ${c.pairs}`);
  assert.equal(c.patients, 36);
  assert.equal(c.doctors, 4);
  assert.deepEqual(ds.drugs.slice(0, 10).map((d) => d.name), ['warfarin', 'aspirin', 'ibuprofen', 'amiodarone', 'simvastatin', 'clarithromycin', 'metoprolol', 'lisinopril', 'fluoxetine', 'tramadol']);
  assert.deepEqual(ds.patients.slice(0, 4).map((p) => p.fullName), ['Robert Vance', 'Eleanor Wright', 'Marcus Chen', 'Sarah Jenkins']);
});

test('provenance: every drug and every pair is DDInter, with its DDInter id; no mechanism data of any kind', () => {
  for (const p of ds.interactions) {
    assert.equal(p.source, 'DDInter');
    assert.deepEqual(p.mechanisms, []);
  }
  assert.equal(ds.mappings.length, ds.drugs.length, 'one DDInter mapping per drug');
  assert.ok(ds.mappings.every((m) => m.source === 'DDInter' && /^DDInter\d+$/.test(m.sourceDrugId)));
  const aspirin = ds.mappings.find((m) => m.drugId === 2)!;
  assert.equal(aspirin.sourceDrugName, 'Acetylsalicylic acid');
  assert.equal(aspirin.matchMethod, 'COMMON_NAME_ALIAS');
  // The short educational notes are curated text and are the only non-DDInter text on an edge.
  assert.ok(ds.interactions.filter((p) => p.note).length >= 10);
});

test('every pair is a canonical unordered pair with a recognised severity', () => {
  const seen = new Set<string>();
  for (const p of ds.interactions) {
    assert.ok(p.drugA < p.drugB);
    assert.ok(['Major', 'Moderate', 'Minor', 'Unknown'].includes(p.severity));
    const k = `${p.drugA}|${p.drugB}`;
    assert.ok(!seen.has(k), `duplicate ${k}`);
    seen.add(k);
  }
});

test('patients: 4-9 prescriptions for the added patients, spread over four doctors, a few clean ones', () => {
  const added = ds.patients.filter((p) => p.patientId > 4);
  assert.equal(added.length, 32);
  assert.ok(added.every((p) => p.prescriptions.length >= 4 && p.prescriptions.length <= 9));
  const byDoctor = new Map<string, number>();
  for (const p of ds.patients) byDoctor.set(p.primaryDoctor, (byDoctor.get(p.primaryDoctor) ?? 0) + 1);
  assert.equal(byDoctor.size, 4);
  assert.ok([...byDoctor.values()].every((n) => n >= 6));
  const clean = ds.patients.filter((p) => graph.documentedChains(p.prescriptions.map((r) => r.drugId)).length === 0 && graph.hypotheses(p.prescriptions.map((r) => r.drugId)).length === 0
    && ds.interactions.filter((x) => (x.severity === 'Major' || x.severity === 'Moderate') && p.prescriptions.some((r) => r.drugId === x.drugA) && p.prescriptions.some((r) => r.drugId === x.drugB)).length === 0);
  assert.ok(clean.length >= 3, `clean patients ${clean.length}`);
});

test('the original showcase patients keep their medicines; direct counts follow DDInter', () => {
  const direct = (name: string) => ds.interactions.filter((x) => ids(name).includes(x.drugA) && ids(name).includes(x.drugB));
  assert.deepEqual(patient('Robert Vance').prescriptions.map((r) => r.drug), ['warfarin', 'amiodarone', 'simvastatin']);
  // warfarin/amiodarone and amiodarone/simvastatin are Major in DDInter; this DDInter copy also rates warfarin/simvastatin Minor.
  assert.deepEqual(direct('Robert Vance').map((x) => x.severity).sort(), ['Major', 'Major', 'Minor']);
  assert.equal(direct('Eleanor Wright').length, 2);
  assert.equal(direct('Marcus Chen').length, 2);
  assert.equal(direct('Sarah Jenkins').length, 1);
  const chains = graph.documentedChains(ids('Robert Vance'));
  assert.equal(chains.length, 1);
  assert.deepEqual(chains[0].nodes, ['warfarin', 'amiodarone', 'simvastatin']);
});

test('showcase patients have multi-hop chains and hypotheses', () => {
  assert.ok(graph.documentedChains(ids('Rufus Aldous-Banerjee')).some((c) => c.hop_count === 3), 'a 3-hop chain');
  assert.ok(ds.patients.filter((p) => graph.documentedChains(p.prescriptions.map((r) => r.drugId)).some((c) => c.hop_count === 2)).length >= 6, 'several patients with 2-hop chains');
  const hyp = (name: string) => graph.hypotheses(ids(name));
  assert.ok(hyp('Tomas Vidal').some((h) => h.target_id === 'CYP2C9' || h.target_id === 'P-gp'));
  assert.ok(graph.hypotheses(ids('Henrietta Vasilakis')).some((h) => h.target_id === 'CYP3A4'));
  assert.ok(ds.patients.filter((p) => hyp(p.fullName).length > 0).length >= 6);
});

test('hypotheses never cover a pair that has a documented interaction, and chains never do either', () => {
  for (const p of ds.patients) {
    const list = p.prescriptions.map((r) => r.drugId);
    for (const h of graph.hypotheses(list)) assert.equal(graph.hasDirect(h.perpetrator_id, h.victim_id), false, `${p.fullName}: ${h.perpetrator_name}/${h.victim_name}`);
    for (const c of graph.documentedChains(list)) {
      assert.equal(graph.hasSignificantDirect(c.drug_a_id, c.drug_b_id), false);
      assert.ok(c.node_ids.every((n) => list.includes(n)), 'every drug on a chain is on the regimen');
      assert.ok(c.edge_severities.every((s) => s === 'Major' || s === 'Moderate'));
    }
  }
});

test('enzyme roles: strengths and contributions are only set where they apply, prodrugs are substrates', () => {
  for (const r of ds.roles) {
    if (r.role === 'SUBSTRATE_OF') assert.ok(r.contribution === 'major' || r.contribution === 'minor');
    if (r.prodrug) assert.equal(r.role, 'SUBSTRATE_OF');
    if (r.role === 'PROLONGS_QT') assert.equal(r.target, 'QT_PROLONGATION');
  }
  const qt = ds.roles.filter((r) => r.role === 'PROLONGS_QT').map((r) => r.drug);
  for (const d of ['amiodarone', 'sotalol', 'haloperidol', 'methadone', 'clarithromycin']) assert.ok(qt.includes(d), d);
});

test('demo accounts: four doctors with distinct specialities and one administrator', () => {
  const doctors = ds.accounts.filter((a) => a.role === 'DOCTOR');
  assert.equal(doctors.length, 4);
  assert.equal(new Set(doctors.map((d) => d.title)).size, 4);
  assert.deepEqual(ds.accounts.filter((a) => a.role === 'ADMIN').map((a) => a.username), ['demo_admin']);
});
