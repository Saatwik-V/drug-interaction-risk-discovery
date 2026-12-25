import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GraphStore } from '../support/fake-neo4j/graph-store';
import { DEMO_NODES, DEMO_EDGES, DEMO_PATHS } from '../../lib/demo/demo-graph';

// The landing page draws lib/demo/demo-graph.ts. It must equal the graph that
// database/neo4j/02_import.cypher really loads, otherwise the product would show
// something the database does not contain.
const store = GraphStore.fromSeedFile();

test('demo graph has the same 10 drugs as the Cypher seed', () => {
  assert.equal(DEMO_NODES.length, 10);
  assert.deepEqual(DEMO_NODES.map((n) => n.id).sort(), [...store.nodes.keys()].sort());
});

test('demo graph has the same 9 edges and severities as the Cypher seed', () => {
  assert.equal(DEMO_EDGES.length, 9);
  for (const e of DEMO_EDGES) {
    const real = store.findEdge(e.a, e.b);
    assert.ok(real, `edge ${e.a} - ${e.b} missing from the Cypher seed`);
    assert.equal(real.severity_level, e.severity, `severity of ${e.a} - ${e.b}`);
  }
  assert.equal(store.edges.length, DEMO_EDGES.length);
});

test('every animated path follows real edges, and its end points have no direct edge', () => {
  for (const path of DEMO_PATHS) {
    for (let i = 0; i < path.length - 1; i++) {
      assert.ok(store.findEdge(path[i], path[i + 1]), `${path[i]} - ${path[i + 1]} is not an edge`);
    }
    assert.equal(store.findEdge(path[0], path[path.length - 1]), undefined, 'end points must not be directly connected');
  }
});
