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
import { findCandidateMultiHopPathways } from '../../lib/neo4j/graph-service';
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

test('the demo graph has 10 drugs and 9 interaction edges (matches the seed file)', async () => {
  const o = await getGraphOverview();
  assert.equal(o.nodeCount, 10);
  assert.equal(o.edgeCount, 9);
  assert.equal(o.nodes.length, 10);
  assert.equal(o.edges.length, 9);
  // warfarin and amiodarone both have 3 edges (the most); ties are listed alphabetically
  assert.deepEqual(o.centrality.slice(0, 2).map((c) => [c.drug, c.degreeCentrality]), [['amiodarone', 3], ['warfarin', 3]]);
});

test('warfarin -> amiodarone -> simvastatin is found as a 2-hop candidate', async () => {
  const paths = await findCandidateMultiHopPathways([1, 4, 5], 2, 3); // warfarin, amiodarone, simvastatin
  assert.equal(paths.length, 1);
  assert.deepEqual(paths[0].nodes, ['warfarin', 'amiodarone', 'simvastatin']);
  assert.deepEqual(paths[0].bridge_drugs, ['amiodarone']);
  assert.equal(paths[0].hop_count, 2);
  assert.deepEqual(paths[0].edge_severities, ['Major', 'Major']);
});

test('a path is only reported between the patient\'s own drugs', async () => {
  // aspirin(2), simvastatin(5): reachable via warfarin-amiodarone (3 hops), but warfarin/amiodarone are not prescribed
  const paths = await findCandidateMultiHopPathways([2, 5], 2, 3);
  assert.equal(paths.length, 1);
  assert.equal(paths[0].hop_count, 3);
  assert.deepEqual(paths[0].bridge_drugs, ['warfarin', 'amiodarone']);
  assert.equal((await findCandidateMultiHopPathways([2, 5], 2, 2)).length, 0, 'depth 2 must not return the 3-hop path');
});

test('no path for a patient with unconnected drugs, and none for fewer than two drugs', async () => {
  assert.deepEqual(await findCandidateMultiHopPathways([8, 10], 2, 3), []); // lisinopril, tramadol
  assert.deepEqual(await findCandidateMultiHopPathways([1], 2, 3), []);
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
  assert.equal(star!.edges.length, 3);
  assert.equal(await getDrugStarNetwork('not-a-drug'), null);

  await createGraphInteraction('metoprolol', 'ibuprofen', 'Moderate', 'unit test');
  assert.equal((await getGraphOverview()).edgeCount, 10);
  assert.equal(await updateGraphInteraction('ibuprofen', 'metoprolol', 'Minor'), true);
  assert.equal(await deleteGraphInteraction('metoprolol', 'ibuprofen'), true);
  assert.equal(await deleteGraphInteraction('metoprolol', 'ibuprofen'), false);
  assert.equal((await getGraphOverview()).edgeCount, 9);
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
