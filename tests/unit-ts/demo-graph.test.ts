import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GraphStore } from '../support/fake-neo4j/graph-store';
import { DEMO_NODES, DEMO_EDGES, DEMO_PATHS } from '../../lib/demo/demo-graph';
import { loadDataset } from '../../lib/curated/dataset';

// The landing page draws lib/demo/demo-graph.ts: the first 10 drugs and their Major and Moderate DDInter
// edges, a small part of the larger graph that database/neo4j/02_import.cypher loads (generated from data/ddinter-subset).
// It must equal that part exactly, otherwise the product would show something the database does not contain.
const ds = loadDataset();
const store = GraphStore.fromSeedFile();
const originalNames = ds.drugs.filter((d) => d.id <= 10).map((d) => d.name).sort();
const originalPairs = ds.interactions.filter((p) => p.drugA <= 10 && p.drugB <= 10 && (p.severity === 'Major' || p.severity === 'Moderate'));

test('demo graph has the same 10 drugs as the original ten of the curated dataset', () => {
  assert.equal(DEMO_NODES.length, 10);
  assert.deepEqual(DEMO_NODES.map((n) => n.id).sort(), originalNames);
  for (const n of DEMO_NODES) assert.ok(store.nodes.has(n.id), `${n.id} is in the graph`);
});

test('demo graph has exactly the Major and Moderate DDInter edges between the ten drugs, with the same severities', () => {
  assert.equal(DEMO_EDGES.length, originalPairs.length);
  for (const e of DEMO_EDGES) {
    const real = originalPairs.find((p) => [p.drugAName, p.drugBName].sort().join('|') === [e.a, e.b].sort().join('|'));
    assert.ok(real, `edge ${e.a} - ${e.b} is not a Major or Moderate DDInter pair`);
    assert.equal(real.severity, e.severity, `severity of ${e.a} - ${e.b}`);
    assert.equal(store.findEdge(e.a, e.b)?.severity_level, e.severity, 'and the full graph agrees');
  }
});

test('every animated path follows real edges, and its end points have no direct Major or Moderate edge in the FULL graph', () => {
  for (const path of DEMO_PATHS) {
    for (let i = 0; i < path.length - 1; i++) {
      assert.ok(store.findEdge(path[i], path[i + 1]), `${path[i]} - ${path[i + 1]} is not an edge`);
    }
    const direct = store.findEdge(path[0], path[path.length - 1]);
    assert.ok(!direct || !['Major', 'Moderate'].includes(direct.severity_level), 'end points must not be directly connected by a Major or Moderate pair');
  }
});
