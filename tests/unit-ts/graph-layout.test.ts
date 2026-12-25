import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEdges, layoutNodes, findingMembers, edgeKey } from '../../lib/risk-analysis/graph-layout';

const direct = [{ drug_a_name: 'warfarin', drug_b_name: 'amiodarone', severity_level: 'Major' }];
const pathways = [
  { nodes: ['warfarin', 'amiodarone', 'simvastatin'], edge_severities: ['Major', 'Moderate'], bridge_drugs: ['amiodarone'] },
];

test('edgeKey ignores order and case', () => {
  assert.equal(edgeKey('Warfarin', 'amiodarone'), edgeKey('AMIODARONE', 'warfarin'));
});

test('a pair that is both direct and inside a pathway becomes one DIRECT edge', () => {
  const edges = buildEdges(direct, pathways);
  assert.equal(edges.length, 2);
  const wa = edges.find((e) => e.key === edgeKey('warfarin', 'amiodarone'))!;
  assert.equal(wa.direct, true);
  assert.equal(wa.severity, 'Major');
  const as = edges.find((e) => e.key === edgeKey('amiodarone', 'simvastatin'))!;
  assert.equal(as.direct, false);
});

test('prescribed drugs are placed on the ellipse and the bridge sits between them', () => {
  const nodes = layoutNodes(['warfarin', 'simvastatin'], pathways, { width: 700, height: 400 });
  assert.equal(nodes.length, 3);
  const bridge = nodes.find((n) => n.name === 'amiodarone')!;
  assert.equal(bridge.kind, 'bridge');
  const [w, s] = [nodes[0], nodes[1]];
  assert.ok(bridge.x > Math.min(w.x, s.x) - 60 && bridge.x < Math.max(w.x, s.x) + 60);
  for (const n of nodes) {
    assert.ok(n.x >= 0 && n.x <= 700 && n.y >= 0 && n.y <= 400, `${n.name} is inside the canvas`);
  }
});

test('layout is deterministic', () => {
  const a = layoutNodes(['warfarin', 'simvastatin'], pathways, { width: 700, height: 400 });
  const b = layoutNodes(['warfarin', 'simvastatin'], pathways, { width: 700, height: 400 });
  assert.deepEqual(a, b);
});

test('two bridges never land on the same spot', () => {
  const two = [
    { nodes: ['a', 'x', 'b'], edge_severities: ['Major', 'Major'], bridge_drugs: ['x'] },
    { nodes: ['a', 'y', 'b'], edge_severities: ['Major', 'Major'], bridge_drugs: ['y'] },
  ];
  const nodes = layoutNodes(['a', 'b'], two, { width: 700, height: 400 });
  const x = nodes.find((n) => n.id === 'x')!;
  const y = nodes.find((n) => n.id === 'y')!;
  assert.ok(Math.hypot(x.x - y.x, x.y - y.y) > 10);
});

test('findingMembers returns every edge and node of a pathway', () => {
  const m = findingMembers({ type: 'path', index: 0 }, direct, pathways);
  assert.equal(m.edgeKeys.size, 2);
  assert.deepEqual([...m.nodeIds].sort(), ['amiodarone', 'simvastatin', 'warfarin']);
});
