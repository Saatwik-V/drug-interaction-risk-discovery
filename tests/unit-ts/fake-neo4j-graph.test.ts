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

const idOfName = (n: string) => loadDataset().drugs.find((d) => d.name === n)!.id;
const drugCount = (r: Awaited<ReturnType<typeof getNeighborhood>>) => r.nodes.filter((n) => n.kind === 'drug').length;

test('neighbourhood: one drug, hop 1 is ranked by severity and bounded by the per-drug budget', async () => {
  const ds = loadDataset();
  const amio = idOfName('amiodarone');
  const one = await getNeighborhood([amio], 1, 150);
  assert.equal(one.centers[0], `drug:${amio}`);
  assert.equal(one.nodes.find((n) => n.id === `drug:${amio}`)?.hop, 0);
  assert.equal(one.nodes.find((n) => n.id === `drug:${amio}`)?.label, 'amiodarone');
  // 12 neighbours, all of them Major or Moderate (the default filter), Major ones first
  const hop1 = one.nodes.filter((n) => n.kind === 'drug' && n.hop === 1);
  assert.equal(hop1.length, 12);
  const pairs = one.edges.filter((e) => e.type === 'INTERACTS_WITH');
  assert.ok(pairs.every((e) => e.severity === 'Major' || e.severity === 'Moderate'), 'minor and unrated are hidden by default');
  const majors = ds.interactions.filter((p) => (p.drugA === amio || p.drugB === amio) && p.severity === 'Major').length;
  const mine = pairs.filter((e) => e.source === `drug:${amio}` || e.target === `drug:${amio}`);
  assert.equal(mine.length, 12);
  assert.equal(mine.filter((e) => e.severity === 'Major').length, Math.min(12, majors), 'every Major pair is shown before any Moderate one');
  assert.ok(one.edges.some((e) => e.type === 'INHIBITS' && e.target === 'enzyme:CYP2C9'), 'amiodarone inhibits CYP2C9');
  assert.ok(one.nodes.some((n) => n.kind === 'enzyme'));
  // honest totals: 12 of the 54 Major and Moderate pairs (21 + 33), and the split by severity for the hidden ones
  assert.deepEqual(one.hopSummary, [{ hop: 1, shown: 12, available: 54, perParent: 12 }]);
  assert.deepEqual(one.centerSummary?.[0].bySeverity, { Major: 21, Moderate: 33, Minor: 0, Unrated: 38 });
  assert.equal(one.centerSummary?.[0].shown, 12);
  assert.equal(one.centerSummary?.[0].available, 54);
  assert.equal(one.truncated, true);
  assert.deepEqual(one.severities, ['Major', 'Moderate']);
  assert.equal(one.nodeCeiling, 80);
});

test('neighbourhood: the severity filter and the per-drug budget are honoured, and Show more raises the budget', async () => {
  const amio = idOfName('amiodarone');
  const all = await getNeighborhood([amio], 1, 300, { severities: ['Major', 'Moderate', 'Minor', 'Unrated'] });
  assert.equal(all.centerSummary?.[0].available, 92);
  assert.equal(all.hopSummary?.[0].shown, 12);
  const majorOnly = await getNeighborhood([amio], 1, 300, { severities: ['Major'], perCenter: 48 });
  assert.equal(majorOnly.hopSummary?.[0].shown, 21);
  assert.equal(majorOnly.hopSummary?.[0].available, 21);
  assert.ok(majorOnly.edges.filter((e) => e.type === 'INTERACTS_WITH').every((e) => e.severity === 'Major'));
  const unrated = await getNeighborhood([amio], 1, 300, { severities: ['Unrated'], perCenter: 48 });
  assert.equal(unrated.hopSummary?.[0].shown, 38);
  assert.ok(unrated.edges.filter((e) => e.type === 'INTERACTS_WITH').every((e) => e.severity === undefined), 'unrated pairs carry no severity');
  const more = await getNeighborhood([amio], 1, 300, { perCenter: 24 });
  assert.equal(more.hopSummary?.[0].shown, 24);
  assert.equal(more.truncated, true);
  const whole = await getNeighborhood([amio], 1, 300, { perCenter: 48 });
  assert.equal(whole.hopSummary?.[0].shown, 48, 'the hard maximum is 48 per searched drug');
});

test('neighbourhood: every hop gets its own budget (hop 1 can no longer starve hops 2 and 3)', async () => {
  const amio = idOfName('amiodarone');
  const three = await getNeighborhood([amio], 3, 150);
  const [h1, h2, h3] = three.hopSummary!;
  assert.equal(h1.shown, 12);
  assert.ok(h2.shown > 0 && h2.shown <= 24, `hop 2 added ${h2.shown}`);
  assert.ok(h3.shown > 0 && h3.shown <= 16, `hop 3 added ${h3.shown}`);
  assert.equal(h2.available, null, 'no number is claimed for later hops');
  assert.equal(h3.available, null);
  assert.equal(h2.perParent, 3);
  assert.equal(h3.perParent, 2);
  // the per-hop counts add up to the drugs in the response, and the nodes carry the hop they were reached at
  assert.equal(drugCount(three), 1 + h1.shown + h2.shown + h3.shown);
  for (const hop of [1, 2, 3]) assert.equal(three.nodes.filter((n) => n.kind === 'drug' && n.hop === hop).length, three.hopSummary![hop - 1].shown);
  // the first view (hop 2) is small enough to read
  const two = await getNeighborhood([amio], 2, 150);
  assert.ok(drugCount(two) <= 40, `${drugCount(two)} drugs at hop 2`);
  // tab counts do not depend on how deep the request was: a 3-hop answer contains the 2-hop answer
  assert.deepEqual(two.hopSummary, three.hopSummary!.slice(0, 2));
  assert.deepEqual(two.nodes.map((n) => n.id), three.nodes.filter((n) => n.hop <= 2).map((n) => n.id));
  // at most 3 new drugs per hop-1 drug: every hop-2 drug is attached to a hop-1 drug, no node is shown twice
  const ids = three.nodes.map((n) => n.id);
  assert.equal(new Set(ids).size, ids.length);
  const hop1Ids = new Set(three.nodes.filter((n) => n.hop === 1 && n.kind === 'drug').map((n) => n.id));
  const hop2Ids = new Set(three.nodes.filter((n) => n.hop === 2).map((n) => n.id));
  for (const id of hop2Ids) assert.ok(three.edges.some((e) => (e.source === id && hop1Ids.has(e.target)) || (e.target === id && hop1Ids.has(e.source))), `${id} grows from a shown drug`);
  // the per-parent budget itself, checked on the rows the reference traversal returns for this very request
  const ref = new (await import('../../lib/curated/reference-graph')).ReferenceGraph(loadDataset());
  const parents = [...hop1Ids].map((id) => Number(id.slice(5)));
  const rows = ref.expandBudgeted(parents, [amio, ...parents], { severities: ['Major', 'Moderate'], includeUnrated: false }, 3, 1000);
  const tally = new Map<number, number>();
  for (const r of rows) tally.set(Number(r.from_drug_id), (tally.get(Number(r.from_drug_id)) ?? 0) + 1);
  assert.ok(Math.max(...tally.values()) <= 3, 'a parent brings at most 3 new drugs');
});

test('neighbourhood: severity ranking is deterministic and hop-1 neighbours are the most severe ones', async () => {
  const ds = loadDataset();
  const warf = idOfName('warfarin');
  const a = await getNeighborhood([warf], 3, 150);
  const b = await getNeighborhood([warf], 3, 150);
  assert.deepEqual(a.edges.map((e) => e.id), b.edges.map((e) => e.id));
  assert.deepEqual(a.nodes.map((n) => n.id), b.nodes.map((n) => n.id));
  // 37 Major pairs exist for warfarin: the 12 shown are all Major, and they are the first 12 by name
  const majors = ds.interactions
    .filter((p) => (p.drugA === warf || p.drugB === warf) && p.severity === 'Major')
    .map((p) => (p.drugA === warf ? p.drugBName : p.drugAName)).sort();
  assert.deepEqual(a.nodes.filter((n) => n.hop === 1 && n.kind === 'drug').map((n) => n.label).sort(), majors.slice(0, 12));
  assert.ok(drugCount(a) <= 80);
});

test('neighbourhood: the 80-drug ceiling holds, and every hop still reports', async () => {
  const ids = ['warfarin', 'amiodarone', 'digoxin', 'simvastatin'].map(idOfName);
  const r = await getNeighborhood(ids, 3, 300, { includeHypotheses: true });
  assert.ok(drugCount(r) <= 80, `${drugCount(r)} drugs`);
  assert.equal(r.hopSummary!.length, 3);
  assert.equal(drugCount(r), 4 + r.hopSummary!.reduce((n, h) => n + h.shown, 0));
  assert.equal(r.centerSummary!.length, 4);
  assert.ok(r.centerSummary!.every((c) => c.shown <= 12));
  // the 3-searched-drug case from the live bug: the hop tabs must differ
  const three = await getNeighborhood(ids.slice(0, 3), 3, 300);
  const per = three.hopSummary!.map((h) => h.shown);
  assert.ok(per[0] > 0 && per[1] > 0 && per[2] > 0, `hops add ${per.join(', ')}: hops 2 and 3 are no longer starved`);
  assert.ok(drugCount(three) <= 80);
  assert.equal(three.truncated, true);
});

test('neighbourhood: links between searched drugs always come first, flagged, and ignore the severity filter', async () => {
  const ds = loadDataset();
  const [a, b] = [idOfName('warfarin'), idOfName('amiodarone')];
  const pair = ds.interactions.find((p) => [p.drugA, p.drugB].sort().join() === [a, b].sort().join())!;
  const r = await getNeighborhood([a, b], 1, 150);
  const between = r.edges.filter((e) => e.betweenCenters);
  assert.equal(between.length, 1);
  assert.equal(between[0].severity, pair.severity);
  assert.equal(r.edges.find((e) => e.type === 'INTERACTS_WITH')?.betweenCenters, true, 'the searched-drug pair is the first link');
  // a pair of searched drugs rated Minor or unrated is still drawn under the default filter
  const minorPair = ds.interactions.find((p) => p.severity === 'Minor')!;
  const m = await getNeighborhood([minorPair.drugA, minorPair.drugB], 1, 150);
  const found = m.edges.find((e) => e.betweenCenters);
  assert.equal(found?.severity, 'Minor');
  // a drug that is not searched never gets the flag
  assert.ok(r.edges.filter((e) => !e.betweenCenters && e.type === 'INTERACTS_WITH').length > 0);
});

test('neighbourhood: the link limit cuts last, keeps searched pairs, and never leaves a link without its node', async () => {
  const warf = idOfName('warfarin');
  const cut = await getNeighborhood([warf], 3, 40);
  assert.equal(cut.edges.length, 40);
  assert.equal(cut.truncated, true);
  const have = new Set(cut.nodes.map((n) => n.id));
  assert.ok(cut.edges.every((e) => have.has(e.source) && have.has(e.target)), 'no dangling links');
  assert.deepEqual(cut.hopSummary!.map((h) => h.shown), [1, 2, 3].map((hop) => cut.nodes.filter((n) => n.kind === 'drug' && n.hop === hop).length), 'the summaries describe what is returned, not what the budgets allowed');
  assert.deepEqual((await getNeighborhood([warf], 3, 40)).edges.map((e) => e.id), cut.edges.map((e) => e.id), 'deterministic');
  await assert.rejects(() => getNeighborhood([warf], 4, 10), RangeError);
  await assert.rejects(() => getNeighborhood([warf], 1, 301), RangeError);
  await assert.rejects(() => getNeighborhood([warf], 1, 10, { perCenter: 49 }), RangeError);
  await assert.rejects(() => getNeighborhood([warf], 1, 10, { severities: [] }), RangeError);
});

test('neighbourhood of two drugs adds inferred edges that are marked documented:false', async () => {
  const id = idOfName;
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
  assert.deepEqual(none.hopSummary, []);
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
