/**
 * The mapping and selection code around the Cypher in lib/neo4j/graph-service.ts, run on rows shaped exactly like
 * the ones the neo4j-driver hands back (Integer objects for ints, lists, nulls). These rows are written by hand
 * from the documented shape of the query results, NOT recorded from a live server; the Cypher itself is run by CI
 * against a real neo4j:5 container.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import neo4j from 'neo4j-driver';
import {
  buildChainCypher, buildExpandCypher, buildAmongCypher, buildCenterRolesCypher, buildRolesAmongCypher, NEIGHBOR_COUNT_CYPHER, severityParams, buildHypothesisExplanation, mapChainRow, mapHypothesisRow, mapNeighborhoodRow,
  selectChains, selectHypotheses, ENZYME_HYPOTHESIS_CYPHER, QT_HYPOTHESIS_CYPHER, CHAIN_QUERY_LIMIT,
  MAX_CHAINS_PER_PAIR, MAX_CHAINS_TOTAL, type ChainCypherRow, type HypothesisCypherRow, type NeighborhoodCypherRow,
} from '../../lib/neo4j/graph-service';

const I = neo4j.int;

const chainRow = (ids: number[], extra: Partial<ChainCypherRow> = {}): ChainCypherRow => ({
  drug_a_id: I(ids[0]),
  drug_a_name: `d${ids[0]}`,
  drug_b_id: I(ids[ids.length - 1]),
  drug_b_name: `d${ids[ids.length - 1]}`,
  hop_count: I(ids.length - 1),
  nodes: ids.map((i) => `d${i}`),
  node_ids: ids.map((i) => I(i)),
  edge_severities: ids.slice(1).map(() => 'Major'),
  edge_mechanisms: ids.slice(1).map(() => []),
  edge_sources: ids.slice(1).map(() => 'DDInter'),
  edge_notes: ids.slice(1).map((_, i) => `note ${i}`),
  major_edges: I(ids.length - 1),
  ...extra,
});

test('chain Cypher: on-regimen at every step, Major/Moderate only, no direct Major/Moderate pair, ranked, bounded, no variable-length expansion', () => {
  for (const hops of [2, 3]) {
    const q = buildChainCypher(hops).replace(/\s+/g, ' ').trim();
    assert.doesNotMatch(q, /\*\d?\.\./, 'edges are written out, not expanded with *a..b');
    assert.equal((q.match(/-\[r\d:INTERACTS_WITH\]-/g) ?? []).length, hops);
    for (let i = 0; i <= hops; i++) assert.ok(q.includes(`n${i}.drug_id IN $activeDrugIds`), `node ${i} is on the regimen`);
    for (let i = 1; i <= hops; i++) assert.ok(q.includes(`r${i}.severity_level IN ['Major', 'Moderate']`));
    assert.match(q, new RegExp(`NOT EXISTS \\{ \\(n0\\)-\\[direct:INTERACTS_WITH\\]-\\(n${hops}\\) WHERE direct\\.severity_level IN \\['Major', 'Moderate'\\] \\}`));
    assert.match(q, new RegExp(`n0\\.drug_id < n${hops}\\.drug_id`));
    assert.match(q, /ORDER BY major_edges DESC, drug_a_id ASC, drug_b_id ASC LIMIT 400$/);
    assert.doesNotMatch(q, /\$[a-z]*[Hh]ops?\b/);
  }
  assert.equal(buildChainCypher(3).includes('n0 <> n2 AND n1 <> n3'), true);
  assert.throws(() => buildChainCypher(4), RangeError);
  assert.equal(CHAIN_QUERY_LIMIT, 400);
});

test('chain rows: Integer objects become numbers, ids and notes are mapped, old graphs without notes still work', () => {
  const r = mapChainRow(chainRow([1, 4, 5]));
  assert.equal(r.drug_a_id, 1);
  assert.equal(r.hop_count, 2);
  assert.deepEqual(r.node_ids, [1, 4, 5]);
  assert.equal(r.pathway_id, 'doc:1>4>5');
  assert.deepEqual(r.bridge_drugs, ['d4']);
  assert.equal(r.documented, true);
  assert.deepEqual(r.edge_notes, ['note 0', 'note 1']);
  assert.equal(r.major_edges, 2);

  const old = mapChainRow(chainRow([1, 4, 5], { edge_notes: undefined, major_edges: undefined, edge_mechanisms: [null, ['x']] }));
  assert.deepEqual(old.edge_notes, [null, null]);
  assert.deepEqual(old.edge_mechanisms, [[], ['x']]);
  assert.equal(old.major_edges, 2);
});

test('chain selection: deterministic order, at most 3 per pair, at most 40 in total', () => {
  const rows: ReturnType<typeof mapChainRow>[] = [];
  // pair (1,9) has 6 chains, spread over many other pairs for the total cap
  for (let via = 2; via <= 7; via++) rows.push(mapChainRow(chainRow([1, via, 9])));
  for (let a = 10; a < 70; a++) rows.push(mapChainRow(chainRow([a, 200, a + 100])));
  const picked = selectChains(rows);
  assert.equal(picked.filter((p) => p.drug_a_id === 1 && p.drug_b_id === 9).length, MAX_CHAINS_PER_PAIR);
  assert.equal(picked.length, MAX_CHAINS_TOTAL);
  assert.deepEqual(selectChains([...rows].reverse()).map((p) => p.pathway_id), picked.map((p) => p.pathway_id), 'input order does not matter');
  const two = mapChainRow(chainRow([1, 2, 3, 9]));
  const mixed = selectChains([two, mapChainRow(chainRow([1, 5, 9]))]);
  assert.deepEqual(mixed.map((p) => p.hop_count), [2, 3], 'shorter chains first');
  const weak = mapChainRow(chainRow([1, 6, 9], { edge_severities: ['Moderate', 'Moderate'], major_edges: I(0) }));
  assert.deepEqual(selectChains([weak, mapChainRow(chainRow([1, 7, 9]))]).map((p) => p.pathway_id), ['doc:1>7>9', 'doc:1>6>9'], 'more Major edges first');
});

const hypRow = (over: Partial<HypothesisCypherRow> = {}): HypothesisCypherRow => ({
  perpetrator_id: I(4), perpetrator_name: 'amiodarone', relation: 'INHIBITS', strength: 'moderate',
  target_id: 'CYP2C9', target_name: 'CYP2C9', target_kind: 'enzyme', victim_id: I(15), victim_name: 'glipizide', victim_prodrug: false, sort_rank: I(1), ...over,
});

test('hypothesis queries: rank, bound, never touch pairs that have a documented interaction', () => {
  for (const q of [ENZYME_HYPOTHESIS_CYPHER, QT_HYPOTHESIS_CYPHER]) {
    const s = q.replace(/\s+/g, ' ').trim();
    assert.match(s, /NOT \(\w\)-\[:INTERACTS_WITH\]-\(\w\)/);
    assert.match(s, /\$activeDrugIds/);
    assert.match(s, /LIMIT \d+$/);
  }
  assert.match(ENZYME_HYPOTHESIS_CYPHER, /sr\.contribution = 'major'/);
  assert.match(ENZYME_HYPOTHESIS_CYPHER, /ir\.strength IN \['strong', 'moderate'\]/);
});

test('hypothesis rows are always labelled documented:false with the shared enzyme and a plain explanation', () => {
  const h = mapHypothesisRow(hypRow());
  assert.equal(h.documented, false);
  assert.equal(h.finding_type, 'HYPOTHESIS');
  assert.equal(h.viaEnzyme, 'CYP2C9');
  assert.equal(h.edgeType, 'INHIBITS');
  assert.equal(h.pathway_id, 'hyp:4>15:CYP2C9');
  assert.deepEqual(h.node_ids, [4, 15]);
  assert.match(h.explanation, /amiodarone inhibits CYP2C9/);
  assert.match(h.explanation, /hypothesis/);
  assert.match(h.explanation, /No documented interaction between amiodarone and glipizide/);

  const qt = mapHypothesisRow(hypRow({ relation: 'PROLONGS_QT', strength: null, target_id: 'QT_PROLONGATION', target_name: 'QT prolongation', target_kind: 'effect', victim_name: 'ondansetron', victim_id: I(99) }));
  assert.equal(qt.viaEffect, 'QT prolongation');
  assert.equal(qt.viaEnzyme, undefined);
  assert.match(qt.explanation, /both known to prolong the QT interval/);
});

test('hypothesis wording: prodrugs, inducers and transporters say the right thing', () => {
  const base = { perpetrator_name: 'P', victim_name: 'V', viaName: 'X' };
  assert.match(buildHypothesisExplanation({ ...base, relation: 'INHIBITS', viaKind: 'enzyme', victimProdrug: true }), /less active drug could be formed/);
  assert.match(buildHypothesisExplanation({ ...base, relation: 'INDUCES', viaKind: 'enzyme', victimProdrug: true }), /more active drug could be formed/);
  assert.match(buildHypothesisExplanation({ ...base, relation: 'INDUCES', viaKind: 'enzyme', victimProdrug: false }), /exposure to V could fall/);
  assert.match(buildHypothesisExplanation({ ...base, relation: 'INHIBITS', viaKind: 'transporter', victimProdrug: false }), /transporter/);
  for (const relation of ['INHIBITS', 'INDUCES', 'PROLONGS_QT'] as const) {
    assert.match(buildHypothesisExplanation({ ...base, relation, viaKind: relation === 'PROLONGS_QT' ? 'effect' : 'enzyme', victimProdrug: false }), /not a documented interaction/);
  }
});

test('hypothesis selection removes duplicates and ranks strong enzyme inhibitors first, QT last', () => {
  const rows = [
    mapHypothesisRow(hypRow({ relation: 'PROLONGS_QT', strength: null, target_id: 'QT_PROLONGATION', target_name: 'QT prolongation', target_kind: 'effect', victim_id: I(8) })),
    mapHypothesisRow(hypRow({ target_id: 'P-gp', target_name: 'P-gp', target_kind: 'transporter', strength: null })),
    mapHypothesisRow(hypRow({ strength: 'moderate' })),
    mapHypothesisRow(hypRow({ strength: 'strong', target_id: 'CYP3A4', target_name: 'CYP3A4' })),
    mapHypothesisRow(hypRow({ strength: 'strong', target_id: 'CYP3A4', target_name: 'CYP3A4' })),
  ];
  const picked = selectHypotheses(rows);
  assert.deepEqual(picked.map((p) => p.via.id), ['CYP3A4', 'CYP2C9', 'P-gp', 'QT_PROLONGATION']);
  assert.equal(selectHypotheses(rows, 2).length, 2);
});

const flat = (q: string) => q.replace(/\s+/g, ' ').trim();

test('neighbourhood Cypher: every query is bounded, per-parent LIMITs sit inside a subquery, nothing expands without limit', () => {
  const x = flat(buildExpandCypher(3, 72));
  assert.match(x, /^UNWIND \$parentIds AS parentId MATCH \(p:Drug \{drug_id: parentId\}\) CALL \{ WITH p MATCH \(p\)-\[r:INTERACTS_WITH\]-\(n:Drug\)/);
  assert.match(x, /NOT n\.drug_id IN \$seenIds/);
  assert.match(x, /ORDER BY sev_rank ASC, n\.canonical_name ASC LIMIT 3 \} RETURN/, 'the per-parent budget is inside the subquery');
  assert.match(x, /LIMIT 72$/, 'and the hop total is the final LIMIT');
  assert.match(x, /CASE r\.severity_level WHEN 'Major' THEN 0 WHEN 'Moderate' THEN 1 WHEN 'Minor' THEN 2 ELSE 3 END/, 'severity is ranked in the query');
  assert.match(x, /r\.severity_level IN \$severities OR \(\$includeUnrated AND NOT coalesce\(r\.severity_level, ''\) IN \['Major', 'Moderate', 'Minor'\]\)/);
  assert.doesNotMatch(x, /\*\d*\.\./, 'no variable-length expansion');
  assert.doesNotMatch(x, /\.uid/, 'works on graphs seeded without a uid property');
  assert.throws(() => buildExpandCypher(0, 10), RangeError);
  assert.throws(() => buildExpandCypher(49, 10), RangeError);
  assert.throws(() => buildExpandCypher(3, 0), RangeError);
  assert.throws(() => buildExpandCypher(1.5, 10), RangeError);

  assert.match(flat(buildAmongCypher(60)), /a\.drug_id < b\.drug_id .*WHERE between_centers OR \(r\.severity_level IN \$severities.*ORDER BY between_centers DESC.*LIMIT 60$/);
  assert.match(flat(buildCenterRolesCypher(6)), /ORDER BY role_rank ASC, coalesce\(t\.name, ''\) ASC LIMIT 6 \} RETURN/);
  assert.match(flat(buildRolesAmongCypher(40)), /d\.drug_id IN \$drugIds.*LIMIT 40$/);
  for (const bad of [0, 201, 1.5]) {
    assert.throws(() => buildAmongCypher(bad), RangeError);
    assert.throws(() => buildRolesAmongCypher(bad), RangeError);
  }
  assert.throws(() => buildCenterRolesCypher(0), RangeError);
  assert.match(flat(NEIGHBOR_COUNT_CYPHER), /count\(r\) AS pairs ORDER BY center_id ASC, severity ASC$/);
});

test('severity filter parameters', () => {
  assert.deepEqual(severityParams(['Major', 'Moderate']), { severities: ['Major', 'Moderate'], includeUnrated: false });
  assert.deepEqual(severityParams(['Minor', 'Unrated']), { severities: ['Minor'], includeUnrated: true });
  assert.deepEqual(severityParams(['Unrated']), { severities: [], includeUnrated: true });
});

const nbRow = (over: Partial<NeighborhoodCypherRow>): NeighborhoodCypherRow => ({
  from_labels: ['Drug'], from_drug_id: I(1), from_target_id: null, from_effect_id: null,
  to_labels: ['Drug'], to_drug_id: I(4), to_target_id: null, to_effect_id: null, to_name: 'amiodarone', to_class: 'Anti-Arrhythmia Agents', to_title: null,
  forward: true, rel_type: 'INTERACTS_WITH',
  props: { pair_id: I(1003), severity_level: 'Major', mechanism_categories: ['Affected intra_extra-hepatic metabolism'], evidence_sources: 'DDInter+MecDDI', note: 'n' },
  ...over,
});

test('neighbourhood rows: documented pair, enzyme role (direction kept), effect, and unknown rows ignored', () => {
  const pair = mapNeighborhoodRow(nbRow({}))!;
  assert.equal(pair.edge.id, 'ddi:1003');
  assert.equal(pair.edge.source, 'drug:1');
  assert.equal(pair.edge.target, 'drug:4');
  assert.equal(pair.edge.severity, 'Major');
  assert.equal(pair.edge.documented, true);
  assert.equal(pair.edge.pairId, 1003);
  assert.equal(pair.to.kind, 'drug');

  const role = mapNeighborhoodRow(nbRow({
    to_labels: ['Target', 'Enzyme'], to_drug_id: null, to_target_id: 'CYP2C9', to_name: null, to_class: null, to_title: 'CYP2C9',
    rel_type: 'SUBSTRATE_OF', props: { contribution: 'major', prodrug: false },
  }))!;
  assert.equal(role.edge.id, 'SUBSTRATE_OF:drug:1>enzyme:CYP2C9');
  assert.equal(role.to.uid, 'enzyme:CYP2C9');
  assert.equal(role.to_label, 'CYP2C9');
  assert.equal(role.edge.contribution, 'major');
  assert.equal(role.edge.prodrug, undefined);

  // the same relationship seen from the other end keeps its real direction
  const back = mapNeighborhoodRow(nbRow({
    from_labels: ['Target', 'Transporter'], from_drug_id: null, from_target_id: 'P-gp',
    to_labels: ['Drug'], to_drug_id: I(30), to_name: 'digoxin', forward: false, rel_type: 'SUBSTRATE_OF', props: { contribution: 'major', prodrug: false },
  }))!;
  assert.equal(back.edge.source, 'drug:30');
  assert.equal(back.edge.target, 'transporter:P-gp');

  const qt = mapNeighborhoodRow(nbRow({ to_labels: ['Effect'], to_drug_id: null, to_effect_id: 'QT_PROLONGATION', to_name: null, to_title: 'QT prolongation', rel_type: 'PROLONGS_QT', props: { risk: 'known' } }))!;
  assert.equal(qt.to.kind, 'effect');

  assert.equal(mapNeighborhoodRow(nbRow({ rel_type: 'SOMETHING_ELSE' })), null);
  assert.equal(mapNeighborhoodRow(nbRow({ to_labels: ['Mystery'] })), null);
  assert.equal(mapNeighborhoodRow(nbRow({ props: null }))!.edge.severity, undefined);
  assert.equal(mapNeighborhoodRow(nbRow({ props: { severity_level: 'Catastrophic' } }))!.edge.severity, undefined, 'an unknown severity is dropped, never invented');
});
