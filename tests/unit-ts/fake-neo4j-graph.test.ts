/**
 * Component test: the app's real graph code (lib/neo4j/*) talking to the TEST-ONLY
 * fake Bolt server over a real socket with the real neo4j-driver. This checks the
 * app's handling of Neo4j results (type conversion, path building, auth). It does
 * NOT validate the Cypher text itself; CI does that against a real Neo4j.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeNeo4j } from '../support/fake-neo4j/fake-server';
import { closeNeo4jDriver } from '../../lib/neo4j/client';
import { findCandidateMultiHopPathways, findEnzymeHypotheses, getNeighborhood, getGraphStats } from '../../lib/neo4j/graph-service';
import { loadDataset } from '../../lib/curated/dataset';
import { getGraphOverview, getDrugStarNetwork, createGraphInteraction, updateGraphInteraction, deleteGraphInteraction } from '../../lib/neo4j/graph-rud-service';

const USER = 'neo4j';
const PASS = 'unit-test-password-123';
let handle: Awaited<ReturnType<typeof startFakeNeo4j>>;

before(async () => {
  handle = await startFakeNeo4j({ port: 0, username: USER, password: PASS });
  process.env.NEO4J_URI = `bolt://127.0.0.1:${handle.port}`;
  process.env.NEO4J_USERNAME = USER;
  process.env.NEO4J_PASSWORD = PASS;
});
after(async () => { await closeNeo4jDriver(); await handle.close(); });

test('the graph holds the whole curated dataset (matches the generated seed)', async () => {
  const ds = loadDataset();
  const o = await getGraphOverview();
  assert.equal(o.nodeCount, ds.drugs.length);
  assert.equal(o.edgeCount, ds.interactions.length);
  // the overview draws edges, so a drug with no documented pair (only enzyme roles) is counted but not drawn
  assert.equal(o.nodes.length, new Set(ds.interactions.flatMap((p) => [p.drugA, p.drugB])).size);
  assert.equal(o.edges.length, ds.interactions.length);
  // the most connected drug is the one the dataset says it is
  const degree = new Map<string, number>();
  for (const p of ds.interactions) for (const n of [p.drugAName, p.drugBName]) degree.set(n, (degree.get(n) ?? 0) + 1);
  const top = Math.max(...degree.values());
  assert.equal(o.centrality[0].degreeCentrality, top);
  assert.equal(degree.get(o.centrality[0].drug), top);
  // the new constraints are reported next to the originals
  assert.deepEqual(o.constraints.map((c) => c.name).sort(), ['unique_drug_canonical_name', 'unique_drug_id', 'unique_effect_id', 'unique_target_id']);
});

test('warfarin -> amiodarone -> simvastatin is found as a 2-hop candidate', async () => {
  const paths = await findCandidateMultiHopPathways([1, 4, 5], 2, 3); // warfarin, amiodarone, simvastatin
  assert.equal(paths.length, 1);
  assert.deepEqual(paths[0].nodes, ['warfarin', 'amiodarone', 'simvastatin']);
  assert.deepEqual(paths[0].bridge_drugs, ['amiodarone']);
  assert.equal(paths[0].hop_count, 2);
  assert.deepEqual(paths[0].edge_severities, ['Major', 'Major']);
  assert.equal(paths[0].pathway_id, 'doc:1>4>5');
  assert.equal(paths[0].documented, true);
  assert.equal(paths[0].edgeType, 'INTERACTS_WITH');
  assert.equal(paths[0].edge_notes.length, 2);
  assert.ok(paths[0].edge_notes.every((n) => typeof n === 'string' && n.length > 10), 'each edge carries its one-line note');
});

test('a chain only runs through drugs the patient actually takes', async () => {
  // aspirin(2) and simvastatin(5) are linked by aspirin-warfarin-amiodarone-simvastatin, but warfarin and
  // amiodarone are not on this regimen, so there is nothing patient-specific to report
  assert.deepEqual(await findCandidateMultiHopPathways([2, 5], 2, 3), []);
  // with the bridge drugs on the regimen the 3-hop chain appears, and depth 2 must not return it
  const three = await findCandidateMultiHopPathways([2, 1, 4, 5], 2, 3);
  assert.ok(three.some((p) => p.hop_count === 3 && p.nodes.join('>') === 'aspirin>warfarin>amiodarone>simvastatin'));
  assert.ok((await findCandidateMultiHopPathways([2, 1, 4, 5], 2, 2)).every((p) => p.hop_count === 2), 'depth 2 returns no 3-hop chain');
});

test('a chain is never reported between two drugs that interact directly', async () => {
  // warfarin and amiodarone interact directly (documented), so even with other drugs on the regimen no chain joins them
  const paths = await findCandidateMultiHopPathways([1, 4, 5, 7, 2], 2, 3);
  for (const p of paths) assert.ok(!(p.drug_a_id === 1 && p.drug_b_id === 4), 'no chain for a directly documented pair');
});

test('no path for a patient with unconnected drugs, and none for fewer than two drugs', async () => {
  assert.deepEqual(await findCandidateMultiHopPathways([8, 10], 2, 3), []); // lisinopril, tramadol
  assert.deepEqual(await findCandidateMultiHopPathways([1], 2, 3), []);
});

test('the same regimen always gives the same answer in the same order', async () => {
  const ids = [1, 2, 4, 5, 6, 7, 9, 10];
  const a = await findCandidateMultiHopPathways(ids, 2, 3);
  const b = await findCandidateMultiHopPathways([...ids].reverse(), 2, 3);
  assert.ok(a.length > 0);
  assert.deepEqual(a.map((p) => p.pathway_id), b.map((p) => p.pathway_id));
});

test('hypotheses: a shared enzyme with no documented pair is reported as a hypothesis, never as documented', async () => {
  // Tomas Vidal (patient 7 in the seed) takes amiodarone and losartan and apixaban
  const ds = loadDataset();
  const tomas = ds.patients.find((p) => p.fullName === 'Tomas Vidal')!;
  const ids = tomas.prescriptions.map((r) => r.drugId);
  const hyps = await findEnzymeHypotheses(ids);
  assert.ok(hyps.length >= 1, 'at least one hypothesis for the showcase patient');
  for (const h of hyps) {
    assert.equal(h.documented, false);
    assert.equal(h.finding_type, 'HYPOTHESIS');
    assert.ok(h.viaEnzyme || h.viaEffect, 'says which enzyme, transporter or effect they share');
    assert.match(h.explanation, /hypothesis/i);
    assert.match(h.explanation, /No documented interaction/);
    const direct = ds.interactions.some((p) => p.drugA === Math.min(h.perpetrator_id, h.victim_id) && p.drugB === Math.max(h.perpetrator_id, h.victim_id));
    assert.equal(direct, false, `${h.perpetrator_name} and ${h.victim_name} must have no documented pair`);
  }
  const chains = await findCandidateMultiHopPathways(ids, 2, 3);
  for (const c of chains) assert.equal(c.documented, true);
  assert.deepEqual(await findEnzymeHypotheses([8]), []);
});

test('chains: hop bounds are validated before any query is built', async () => {
  await assert.rejects(findCandidateMultiHopPathways([1, 4, 5], 2, 4), /Hop bounds/);
  await assert.rejects(findCandidateMultiHopPathways([1, 4, 5], 3, 2), /Hop bounds/);
  await assert.rejects(findCandidateMultiHopPathways([1, 4, 5], 0, 3), /Hop bounds/);
});

test('neighbourhood: one drug, one hop, then deeper, bounded and truncated honestly', async () => {
  const one = await getNeighborhood([4], 1, 300); // amiodarone
  assert.equal(one.centers[0], 'drug:4');
  assert.equal(one.nodes.find((n) => n.id === 'drug:4')?.hop, 0);
  assert.equal(one.nodes.find((n) => n.id === 'drug:4')?.label, 'amiodarone');
  assert.ok(one.edges.some((e) => e.type === 'INTERACTS_WITH' && e.documented && e.severity === 'Major'));
  assert.ok(one.edges.some((e) => e.type === 'INHIBITS' && e.target === 'enzyme:CYP2C9'), 'amiodarone inhibits CYP2C9');
  assert.ok(one.nodes.some((n) => n.kind === 'enzyme'));
  assert.equal(one.truncated, false);

  const deeper = await getNeighborhood([4], 2, 300);
  assert.ok(deeper.nodes.length > one.nodes.length);
  assert.ok(deeper.edges.length <= 300);
  assert.equal(deeper.truncated, true, 'two hops from a drug with ~90 documented pairs exceeds 300 edges');

  const cut = await getNeighborhood([1], 3, 40);
  assert.equal(cut.edges.length, 40);
  assert.equal(cut.truncated, true);
  assert.deepEqual((await getNeighborhood([1], 3, 40)).edges.map((e) => e.id), cut.edges.map((e) => e.id), 'deterministic');
  await assert.rejects(() => getNeighborhood([1], 4, 10), RangeError);
  await assert.rejects(() => getNeighborhood([1], 1, 301), RangeError);
});

test('neighbourhood of two drugs adds inferred edges that are marked documented:false', async () => {
  const ds = loadDataset();
  const id = (n: string) => ds.drugs.find((d) => d.name === n)!.id;
  const r = await getNeighborhood([id('amiodarone'), id('digoxin')], 1, 300, { includeHypotheses: true });
  const inferred = r.edges.filter((e) => !e.documented);
  assert.ok(inferred.length >= 1);
  for (const e of inferred) {
    assert.ok(e.viaEnzyme);
    assert.match(e.id, /^hyp:/);
  }
  assert.ok(r.edges.filter((e) => e.documented).every((e) => !e.id.startsWith('hyp:')));
  const none = await getNeighborhood([999999], 1, 50);
  assert.equal(none.nodes.length, 0);
});

test('graph statistics count the enzymes, transporters and roles', async () => {
  const ds = loadDataset();
  const s = await getGraphStats();
  assert.equal(s.drugs, ds.drugs.length);
  assert.equal(s.edges, ds.interactions.length);
  assert.equal(s.targets, ds.targets.filter((t) => t.kind !== 'effect').length);
  assert.equal(s.roles, ds.roles.filter((r) => r.role !== 'PROLONGS_QT').length);
});

test('hop bounds outside 1..3 are rejected before any query is built', async () => {
  await assert.rejects(() => findCandidateMultiHopPathways([1, 4], 2, 9), RangeError);
  await assert.rejects(() => findCandidateMultiHopPathways([1, 4], 0, 3), RangeError);
  await assert.rejects(() => findCandidateMultiHopPathways([1, 4], 3, 2), RangeError);
  await assert.rejects(() => findCandidateMultiHopPathways([1, 4], 2.5 as unknown as number, 3), RangeError);
});

test('star network, create, update, delete round trip', async () => {
  const star = await getDrugStarNetwork('Warfarin');
  assert.ok(star);
  const warfarinDegree = loadDataset().interactions.filter((p) => p.drugA === 1 || p.drugB === 1).length;
  assert.equal(star!.edges.length, warfarinDegree);
  assert.equal(await getDrugStarNetwork('not-a-drug'), null);

  const before = (await getGraphOverview()).edgeCount;
  // lisinopril and tramadol have no documented pair in the dataset, so this really adds an edge
  await createGraphInteraction('lisinopril', 'tramadol', 'Moderate', 'unit test');
  assert.equal((await getGraphOverview()).edgeCount, before + 1);
  assert.equal(await updateGraphInteraction('tramadol', 'lisinopril', 'Minor'), true);
  assert.equal(await deleteGraphInteraction('lisinopril', 'tramadol'), true);
  assert.equal(await deleteGraphInteraction('lisinopril', 'tramadol'), false);
  assert.equal((await getGraphOverview()).edgeCount, before);
});

test('a wrong password is refused by the server (credentials are really sent)', async () => {
  await closeNeo4jDriver();
  process.env.NEO4J_PASSWORD = 'wrong-password-wrong';
  try {
    await assert.rejects(() => getGraphOverview(), /unauthori[sz]ed|authentication/i);
  } finally {
    await closeNeo4jDriver();
    process.env.NEO4J_PASSWORD = PASS;
  }
});
