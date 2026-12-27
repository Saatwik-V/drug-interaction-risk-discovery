import neo4j from 'neo4j-driver';
import { runCypher } from './client';
import type { EdgeType, GraphEdge, GraphNode, HypothesisFinding, NeighborhoodResponse, Severity } from '../contracts/v2';

/** Neo4j returns 64-bit Integer objects; convert to a JS number (safe for our small values). */
export function toNum(val: unknown): number {
  if (neo4j.isInt(val)) return (val as { toNumber(): number }).toNumber();
  return Number(val);
}

/** Counts used by the seed script, the bootstrap smoke test and the deep health check. */
export const GRAPH_COUNTS_CYPHER =
  'MATCH (d:Drug) WITH count(d) AS drugs OPTIONAL MATCH ()-[r:INTERACTS_WITH]->() RETURN drugs, count(r) AS edges';

export async function getGraphCounts(): Promise<{ drugs: number; edges: number }> {
  const [row] = await runCypher<{ drugs: unknown; edges: unknown }>(GRAPH_COUNTS_CYPHER);
  return { drugs: toNum(row?.drugs ?? 0), edges: toNum(row?.edges ?? 0) };
}

/** Fuller counts for the public status page. Against a graph seeded before v2, targets and roles are simply 0. */
export const GRAPH_STATS_CYPHER =
  'MATCH (d:Drug) WITH count(d) AS drugs ' +
  'OPTIONAL MATCH ()-[r:INTERACTS_WITH]->() WITH drugs, count(r) AS edges ' +
  'OPTIONAL MATCH (t:Target) WITH drugs, edges, count(t) AS targets ' +
  'OPTIONAL MATCH ()-[x:INHIBITS|INDUCES|SUBSTRATE_OF]->() RETURN drugs, edges, targets, count(x) AS roles';

export interface GraphStats { drugs: number; edges: number; targets: number; roles: number }

export async function getGraphStats(): Promise<GraphStats> {
  const [row] = await runCypher<Record<keyof GraphStats, unknown>>(GRAPH_STATS_CYPHER);
  return {
    drugs: toNum(row?.drugs ?? 0),
    edges: toNum(row?.edges ?? 0),
    targets: toNum(row?.targets ?? 0),
    roles: toNum(row?.roles ?? 0),
  };
}

// -----------------------------------------------------------------------------
// Documented multi-hop chains
// -----------------------------------------------------------------------------

export interface CandidatePathway {
  drug_a_id: number;
  drug_a_name: string;
  drug_b_id: number;
  drug_b_name: string;
  hop_count: number;
  nodes: string[];
  node_ids: number[];
  edge_severities: string[];
  edge_mechanisms: string[][];
  edge_sources: string[];
  bridge_drugs: string[];
  finding_type: 'CANDIDATE_PATHWAY';
  // Additive (v2): see DocumentedChainExtras in lib/contracts/v2.ts
  pathway_id: string;
  documented: true;
  edgeType: 'INTERACTS_WITH';
  edge_notes: Array<string | null>;
}

/** The most chains reported for one pair of end drugs, and in total: keeps the answer readable and bounded. */
export const MAX_CHAINS_PER_PAIR = 3;
export const MAX_CHAINS_TOTAL = 40;
export const CHAIN_QUERY_LIMIT = 400;

/**
 * The documented-chain query for ONE hop count (2 or 3). Rules, all enforced inside the query:
 *  - both end points, and every drug on the way, are on the patient's active list (a chain through a drug the
 *    patient does not take is not a patient-specific finding);
 *  - only Major or Moderate documented pairs are walked (Minor and unrated pairs make chains that are noise);
 *  - the two end drugs have no documented direct Major or Moderate interaction (a chain between them would only
 *    repeat it; a Minor or unrated direct pair does not hide a chain of stronger pairs);
 *  - simple paths only (no drug twice), each unordered pair once (d1 < d2);
 *  - ranked by hop count, then number of Major edges (most first), then drug ids, and bounded by LIMIT.
 * The pattern is written out edge by edge (not as a variable-length *2..3 expansion) so every intermediate drug is
 * checked against the active list as soon as it is reached: with ~20,000 documented pairs in the graph an
 * unfiltered expansion would visit millions of paths. Hop counts are small validated integers, never user text.
 */
export function buildChainCypher(hops: number): string {
  if (hops !== 2 && hops !== 3) throw new RangeError(`A chain has 2 or 3 hops (got ${hops}).`);
  const idx = Array.from({ length: hops + 1 }, (_, i) => i);
  const pattern = idx.map((i) => `(n${i}:Drug)` + (i < hops ? `-[r${i + 1}:INTERACTS_WITH]-` : '')).join('');
  const last = `n${hops}`;
  const inActive = idx.map((i) => `n${i}.drug_id IN $activeDrugIds`).join('\n      AND ');
  const significant = idx.slice(1).map((i) => `r${i}.severity_level IN ['Major', 'Moderate']`).join('\n      AND ');
  const distinct = hops === 3 ? '\n      AND n0 <> n2 AND n1 <> n3' : '';
  const majors = idx.slice(1).map((i) => `CASE WHEN r${i}.severity_level = 'Major' THEN 1 ELSE 0 END`).join(' + ');
  const rels = idx.slice(1).map((i) => `r${i}`).join(', ');
  const nodes = idx.map((i) => `n${i}`).join(', ');
  return `
    MATCH path = ${pattern}
    WHERE ${inActive}
      AND n0.drug_id < ${last}.drug_id${distinct}
      AND ${significant}
      AND NOT EXISTS { (n0)-[direct:INTERACTS_WITH]-(${last}) WHERE direct.severity_level IN ['Major', 'Moderate'] }
    WITH path, n0, ${last} AS dn, ${hops} AS hop_count, ${majors} AS major_edges
    RETURN
      n0.drug_id AS drug_a_id,
      n0.canonical_name AS drug_a_name,
      dn.drug_id AS drug_b_id,
      dn.canonical_name AS drug_b_name,
      hop_count,
      [n IN nodes(path) | n.canonical_name] AS nodes,
      [n IN nodes(path) | n.drug_id] AS node_ids,
      [rel IN relationships(path) | rel.severity_level] AS edge_severities,
      [rel IN relationships(path) | rel.mechanism_categories] AS edge_mechanisms,
      [rel IN relationships(path) | rel.evidence_sources] AS edge_sources,
      [rel IN relationships(path) | rel.note] AS edge_notes,
      major_edges
    ORDER BY major_edges DESC, drug_a_id ASC, drug_b_id ASC
    LIMIT ${CHAIN_QUERY_LIMIT}
  `;
}

export interface ChainCypherRow {
  drug_a_id: unknown;
  drug_a_name: string;
  drug_b_id: unknown;
  drug_b_name: string;
  hop_count: unknown;
  nodes: string[];
  node_ids: unknown[];
  edge_severities: string[];
  edge_mechanisms: Array<string[] | null>;
  edge_sources: string[];
  edge_notes?: Array<string | null> | null;
  major_edges?: unknown;
}

/** Maps one Cypher row to the API shape. Tolerates a graph seeded before v2 (no notes on the edges). */
export function mapChainRow(r: ChainCypherRow): CandidatePathway & { major_edges: number } {
  const node_ids = r.node_ids.map(toNum);
  const edge_severities = r.edge_severities;
  return {
    drug_a_id: toNum(r.drug_a_id),
    drug_a_name: r.drug_a_name,
    drug_b_id: toNum(r.drug_b_id),
    drug_b_name: r.drug_b_name,
    hop_count: toNum(r.hop_count),
    nodes: r.nodes,
    node_ids,
    edge_severities,
    edge_mechanisms: r.edge_mechanisms.map((m) => m ?? []),
    edge_sources: r.edge_sources,
    // Every node strictly between the two end points is a bridge drug.
    bridge_drugs: r.nodes.slice(1, -1),
    finding_type: 'CANDIDATE_PATHWAY' as const,
    pathway_id: `doc:${node_ids.join('>')}`,
    documented: true,
    edgeType: 'INTERACTS_WITH',
    edge_notes: edge_severities.map((_, i) => r.edge_notes?.[i] || null), // an empty note counts as no note
    major_edges: r.major_edges === undefined ? edge_severities.filter((s) => s === 'Major').length : toNum(r.major_edges),
  };
}

/**
 * Deterministic selection from the ranked rows: re-sort with a total order (so ties never depend on the
 * database), keep at most MAX_CHAINS_PER_PAIR chains per pair of end drugs and MAX_CHAINS_TOTAL overall.
 */
export function selectChains<T extends CandidatePathway & { major_edges: number }>(
  rows: T[],
  perPair = MAX_CHAINS_PER_PAIR,
  total = MAX_CHAINS_TOTAL
): T[] {
  const cmpIds = (x: number[], y: number[]) => {
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
    return x.length - y.length;
  };
  const sorted = [...rows].sort(
    (p, q) =>
      p.hop_count - q.hop_count ||
      q.major_edges - p.major_edges ||
      p.drug_a_id - q.drug_a_id ||
      p.drug_b_id - q.drug_b_id ||
      cmpIds(p.node_ids, q.node_ids)
  );
  const perPairCount = new Map<string, number>();
  const out: T[] = [];
  for (const r of sorted) {
    const key = `${r.drug_a_id}|${r.drug_b_id}`;
    const n = perPairCount.get(key) ?? 0;
    if (n >= perPair) continue;
    perPairCount.set(key, n + 1);
    out.push(r);
    if (out.length >= total) break;
  }
  return out;
}

/**
 * Discovers documented multi-hop interaction chains between prescribed medications (2 to 3 hops).
 * Every drug on a chain is on the active list, so every chain is a statement about this patient's regimen.
 * These are chains of DOCUMENTED pairs; they are still candidates for clinical review, not proof of a combined effect.
 */
export async function findCandidateMultiHopPathways(
  activeDrugIds: number[],
  minHops = 2,
  maxHops = 3
): Promise<CandidatePathway[]> {
  if (activeDrugIds.length < 2) {
    return [];
  }
  // The hop count is written into the query text (Cypher cannot parameterise it), so it must be a small integer.
  if (!Number.isInteger(minHops) || !Number.isInteger(maxHops) || minHops < 1 || maxHops > 3 || minHops > maxHops) {
    throw new RangeError(`Hop bounds must be integers with 1 <= min <= max <= 3 (got ${minHops}..${maxHops}).`);
  }
  // A one-hop "chain" is just a direct pair, which PostgreSQL reports; chains start at two hops.
  const rows: ChainCypherRow[] = [];
  for (let hops = Math.max(2, minHops); hops <= maxHops; hops++) {
    rows.push(...(await runCypher<ChainCypherRow>(buildChainCypher(hops), { activeDrugIds })));
  }
  return selectChains(rows.map(mapChainRow)).map(({ major_edges: _major, ...rest }) => rest);
}

// -----------------------------------------------------------------------------
// Hypotheses: a shared enzyme, transporter or clinical effect, and NO documented pair
// -----------------------------------------------------------------------------

/**
 * An inhibitor or inducer (strong or moderate on an enzyme; any transporter perpetrator) of a target that another
 * active drug depends on as a MAJOR substrate, when the two drugs have no documented interaction. Ranked: strong
 * enzyme perpetrators first, then moderate, then transporters. Bounded by LIMIT.
 */
export const ENZYME_HYPOTHESIS_CYPHER = `
    MATCH (p:Drug)-[ir:INHIBITS|INDUCES]->(t:Target)<-[sr:SUBSTRATE_OF]-(v:Drug)
    WHERE p.drug_id IN $activeDrugIds
      AND v.drug_id IN $activeDrugIds
      AND p.drug_id <> v.drug_id
      AND sr.contribution = 'major'
      AND (t:Transporter OR ir.strength IN ['strong', 'moderate'])
      AND NOT (p)-[:INTERACTS_WITH]-(v)
    RETURN
      p.drug_id AS perpetrator_id,
      p.canonical_name AS perpetrator_name,
      type(ir) AS relation,
      ir.strength AS strength,
      t.target_id AS target_id,
      t.name AS target_name,
      CASE WHEN t:Transporter THEN 'transporter' ELSE 'enzyme' END AS target_kind,
      v.drug_id AS victim_id,
      v.canonical_name AS victim_name,
      coalesce(sr.prodrug, false) AS victim_prodrug,
      CASE WHEN t:Transporter THEN 2 WHEN ir.strength = 'strong' THEN 0 ELSE 1 END AS sort_rank
    ORDER BY sort_rank ASC, perpetrator_id ASC, victim_id ASC, target_id ASC
    LIMIT 60
  `;

/** Two drugs that each prolong the QT interval and have no documented pair between them. */
export const QT_HYPOTHESIS_CYPHER = `
    MATCH (a:Drug)-[:PROLONGS_QT]->(e:Effect)<-[:PROLONGS_QT]-(b:Drug)
    WHERE a.drug_id IN $activeDrugIds
      AND b.drug_id IN $activeDrugIds
      AND a.drug_id < b.drug_id
      AND NOT (a)-[:INTERACTS_WITH]-(b)
    RETURN
      a.drug_id AS perpetrator_id,
      a.canonical_name AS perpetrator_name,
      'PROLONGS_QT' AS relation,
      null AS strength,
      e.effect_id AS target_id,
      e.name AS target_name,
      'effect' AS target_kind,
      b.drug_id AS victim_id,
      b.canonical_name AS victim_name,
      false AS victim_prodrug,
      3 AS sort_rank
    ORDER BY perpetrator_id ASC, victim_id ASC
    LIMIT 30
  `;

export const MAX_HYPOTHESES = 20;

export interface HypothesisCypherRow {
  perpetrator_id: unknown;
  perpetrator_name: string;
  relation: 'INHIBITS' | 'INDUCES' | 'PROLONGS_QT';
  strength: string | null;
  target_id: string;
  target_name: string;
  target_kind: 'enzyme' | 'transporter' | 'effect';
  victim_id: unknown;
  victim_name: string;
  victim_prodrug: boolean;
  sort_rank?: unknown;
}

/** Plain-language explanation. Always says it is a hypothesis and that no documented pair exists. */
export function buildHypothesisExplanation(h: {
  relation: HypothesisFinding['edgeType'];
  perpetrator_name: string;
  victim_name: string;
  viaName: string;
  viaKind: 'enzyme' | 'transporter' | 'effect';
  victimProdrug: boolean;
}): string {
  const tail = ` No documented interaction between ${h.perpetrator_name} and ${h.victim_name} exists in this dataset, so this is a mechanism-based hypothesis for clinical review, not a documented interaction.`;
  if (h.relation === 'PROLONGS_QT') {
    return `${h.perpetrator_name} and ${h.victim_name} are both known to prolong the QT interval, so their effects on heart rhythm could add up.${tail}`;
  }
  if (h.viaKind === 'transporter') {
    return h.relation === 'INHIBITS'
      ? `${h.perpetrator_name} inhibits the ${h.viaName} transporter, which ${h.victim_name} depends on, so exposure to ${h.victim_name} could rise.${tail}`
      : `${h.perpetrator_name} induces the ${h.viaName} transporter, which ${h.victim_name} depends on, so exposure to ${h.victim_name} could fall.${tail}`;
  }
  if (h.victimProdrug) {
    return h.relation === 'INHIBITS'
      ? `${h.victim_name} must be activated by ${h.viaName}, and ${h.perpetrator_name} inhibits ${h.viaName}, so less active drug could be formed.${tail}`
      : `${h.victim_name} must be activated by ${h.viaName}, and ${h.perpetrator_name} induces ${h.viaName}, so more active drug could be formed.${tail}`;
  }
  return h.relation === 'INHIBITS'
    ? `${h.perpetrator_name} inhibits ${h.viaName}, a major route by which ${h.victim_name} is cleared, so exposure to ${h.victim_name} could rise.${tail}`
    : `${h.perpetrator_name} induces ${h.viaName}, a major route by which ${h.victim_name} is cleared, so exposure to ${h.victim_name} could fall.${tail}`;
}

export function mapHypothesisRow(r: HypothesisCypherRow): HypothesisFinding {
  const perpetrator_id = toNum(r.perpetrator_id);
  const victim_id = toNum(r.victim_id);
  const victimProdrug = r.victim_prodrug === true;
  return {
    pathway_id: `hyp:${perpetrator_id}>${victim_id}:${r.target_id}`,
    documented: false,
    finding_type: 'HYPOTHESIS',
    edgeType: r.relation,
    ...(r.target_kind === 'effect' ? { viaEffect: r.target_name } : { viaEnzyme: r.target_name }),
    perpetrator_id,
    perpetrator_name: r.perpetrator_name,
    victim_id,
    victim_name: r.victim_name,
    via: { id: r.target_id, name: r.target_name, kind: r.target_kind },
    strength: r.strength ?? null,
    victim_is_prodrug: victimProdrug,
    nodes: [r.perpetrator_name, r.victim_name],
    node_ids: [perpetrator_id, victim_id],
    explanation: buildHypothesisExplanation({
      relation: r.relation,
      perpetrator_name: r.perpetrator_name,
      victim_name: r.victim_name,
      viaName: r.target_name,
      viaKind: r.target_kind,
      victimProdrug,
    }),
  };
}

const hypothesisRank = (h: HypothesisFinding) =>
  h.edgeType === 'PROLONGS_QT' ? 3 : h.via.kind === 'transporter' ? 2 : h.strength === 'strong' ? 0 : 1;

/** Merge, de-duplicate and rank hypotheses deterministically, then cap. */
export function selectHypotheses(rows: HypothesisFinding[], total = MAX_HYPOTHESES): HypothesisFinding[] {
  const seen = new Set<string>();
  return [...rows]
    .sort(
      (p, q) =>
        hypothesisRank(p) - hypothesisRank(q) ||
        p.perpetrator_id - q.perpetrator_id ||
        p.victim_id - q.victim_id ||
        p.via.id.localeCompare(q.via.id)
    )
    .filter((h) => (seen.has(h.pathway_id) ? false : (seen.add(h.pathway_id), true)))
    .slice(0, total);
}

/**
 * Mechanism-based hypotheses for a regimen. A graph seeded before v2 has no enzyme data and simply returns none.
 * Hypotheses are never documented interactions and callers must never present them as such.
 */
export async function findEnzymeHypotheses(activeDrugIds: number[]): Promise<HypothesisFinding[]> {
  if (activeDrugIds.length < 2) return [];
  const [enzymeRows, qtRows] = await Promise.all([
    runCypher<HypothesisCypherRow>(ENZYME_HYPOTHESIS_CYPHER, { activeDrugIds }),
    runCypher<HypothesisCypherRow>(QT_HYPOTHESIS_CYPHER, { activeDrugIds }),
  ]);
  return selectHypotheses([...enzymeRows, ...qtRows].map(mapHypothesisRow));
}

// -----------------------------------------------------------------------------
// Neighbourhood exploration
// -----------------------------------------------------------------------------

export const NEIGHBORHOOD_MAX_HOPS = 3;
export const NEIGHBORHOOD_MAX_LIMIT = 300;
export const NEIGHBORHOOD_MAX_CENTERS = 8;

/**
 * The edges that touch the current frontier, in both directions. The frontier is given as three id lists so it
 * works on a graph seeded before v2 (which has no `uid` property). LIMIT is a validated integer written into the
 * text: the driver sends JavaScript numbers as floats, which LIMIT rejects.
 */
export function buildNeighborhoodCypher(limit: number): string {
  if (!Number.isInteger(limit) || limit < 1 || limit > NEIGHBORHOOD_MAX_LIMIT) {
    throw new RangeError(`limit must be an integer between 1 and ${NEIGHBORHOOD_MAX_LIMIT}.`);
  }
  return `
    MATCH (a)-[r]-(b)
    WHERE ((a:Drug AND a.drug_id IN $drugIds) OR (a:Target AND a.target_id IN $targetIds) OR (a:Effect AND a.effect_id IN $effectIds))
      AND type(r) IN ['INTERACTS_WITH', 'INHIBITS', 'INDUCES', 'SUBSTRATE_OF', 'PROLONGS_QT']
    RETURN
      labels(a) AS from_labels, a.drug_id AS from_drug_id, a.target_id AS from_target_id, a.effect_id AS from_effect_id,
      labels(b) AS to_labels, b.drug_id AS to_drug_id, b.target_id AS to_target_id, b.effect_id AS to_effect_id,
      b.canonical_name AS to_name, b.therapeutic_class AS to_class, b.name AS to_title,
      startNode(r) = a AS forward,
      type(r) AS rel_type,
      properties(r) AS props
    ORDER BY CASE type(r) WHEN 'INTERACTS_WITH' THEN 0 ELSE 1 END ASC,
             CASE r.severity_level WHEN 'Major' THEN 0 WHEN 'Moderate' THEN 1 ELSE 2 END ASC,
             from_drug_id ASC, from_target_id ASC, from_effect_id ASC,
             to_drug_id ASC, to_target_id ASC, to_effect_id ASC, rel_type ASC
    LIMIT ${limit}
  `;
}

export interface NeighborhoodCypherRow {
  from_labels: string[];
  from_drug_id: unknown;
  from_target_id: string | null;
  from_effect_id: string | null;
  to_labels: string[];
  to_drug_id: unknown;
  to_target_id: string | null;
  to_effect_id: string | null;
  to_name: string | null;
  to_class: string | null;
  to_title: string | null;
  forward: boolean;
  rel_type: string;
  props: Record<string, unknown> | null;
}

interface NodeRef { uid: string; kind: GraphNode['kind'] }

function nodeRef(labels: string[], drugId: unknown, targetId: string | null, effectId: string | null): NodeRef | null {
  if (labels.includes('Drug') && drugId !== null && drugId !== undefined) return { uid: `drug:${toNum(drugId)}`, kind: 'drug' };
  if (labels.includes('Enzyme') && targetId) return { uid: `enzyme:${targetId}`, kind: 'enzyme' };
  if (labels.includes('Transporter') && targetId) return { uid: `transporter:${targetId}`, kind: 'transporter' };
  if (labels.includes('Effect') && effectId) return { uid: `effect:${effectId}`, kind: 'effect' };
  return null;
}

const EDGE_TYPES = new Set<string>(['INTERACTS_WITH', 'INHIBITS', 'INDUCES', 'SUBSTRATE_OF', 'PROLONGS_QT']);
const SEVERITIES = new Set<string>(['Major', 'Moderate', 'Minor']);
const STRENGTHS = new Set<string>(['strong', 'moderate', 'weak']);

/** Turns one raw row into a node and an edge of the public shape. Returns null for rows it does not recognise. */
export function mapNeighborhoodRow(row: NeighborhoodCypherRow): { from: NodeRef; to: NodeRef; to_label: string; to_class: string | null; edge: GraphEdge } | null {
  const from = nodeRef(row.from_labels, row.from_drug_id, row.from_target_id, row.from_effect_id);
  const to = nodeRef(row.to_labels, row.to_drug_id, row.to_target_id, row.to_effect_id);
  if (!from || !to || !EDGE_TYPES.has(row.rel_type)) return null;
  const type = row.rel_type as EdgeType;
  const source = row.forward ? from.uid : to.uid;
  const target = row.forward ? to.uid : from.uid;
  const props = row.props ?? {};
  const edge: GraphEdge = { id: type === 'INTERACTS_WITH' && props.pair_id !== undefined ? `ddi:${toNum(props.pair_id)}` : `${type}:${source}>${target}`, source, target, type, documented: true };
  if (type === 'INTERACTS_WITH') {
    if (typeof props.severity_level === 'string' && SEVERITIES.has(props.severity_level)) edge.severity = props.severity_level as Severity;
    if (Array.isArray(props.mechanism_categories)) edge.mechanisms = props.mechanism_categories.map(String);
    if (typeof props.evidence_sources === 'string') edge.evidence = props.evidence_sources;
    if (typeof props.note === 'string') edge.note = props.note;
    if (props.pair_id !== undefined) edge.pairId = toNum(props.pair_id);
  } else {
    if (typeof props.strength === 'string' && STRENGTHS.has(props.strength)) edge.strength = props.strength as GraphEdge['strength'];
    if (props.contribution === 'major' || props.contribution === 'minor') edge.contribution = props.contribution;
    if (props.prodrug === true) edge.prodrug = true;
    edge.evidence = 'Curated educational subset (standard pharmacology references)';
  }
  return { from, to, to_label: to.kind === 'drug' ? (row.to_name ?? to.uid) : (row.to_title ?? to.uid), to_class: row.to_class, edge };
}

export const CENTER_LOOKUP_CYPHER =
  'MATCH (d:Drug) WHERE d.drug_id IN $drugIds RETURN d.drug_id AS drug_id, d.canonical_name AS canonical_name, d.therapeutic_class AS therapeutic_class ORDER BY drug_id ASC';

export interface CenterCypherRow { drug_id: unknown; canonical_name: string; therapeutic_class: string | null }

export interface NeighborhoodOptions {
  /** Hypothesis edges between the centres (documented: false). Needs two or more drug centres. */
  includeHypotheses?: boolean;
}

/**
 * Breadth-first neighbourhood of one or more drugs, `hops` levels deep, at most `limit` edges. Each level is one
 * bounded query. A level's edges are added in rank order (documented pairs first, Major before Moderate), so a
 * truncated answer keeps the most important edges. With two or more centres, hypothesis edges (documented: false)
 * between the centres are added; they carry viaEnzyme and are never mixed up with documented pairs.
 */
export async function getNeighborhood(
  centerDrugIds: number[],
  hops: number,
  limit: number,
  options: NeighborhoodOptions = {}
): Promise<NeighborhoodResponse> {
  if (!Number.isInteger(hops) || hops < 1 || hops > NEIGHBORHOOD_MAX_HOPS) throw new RangeError(`hops must be an integer between 1 and ${NEIGHBORHOOD_MAX_HOPS}.`);
  const cypher = buildNeighborhoodCypher(limit);

  const centers = [...new Set(centerDrugIds)];
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  let truncated = false;
  let frontier = { drugIds: [...centers], targetIds: [] as string[], effectIds: [] as string[] };
  const visited = new Set<string>(centers.map((id) => `drug:${id}`));

  for (let hop = 1; hop <= hops; hop++) {
    if (!frontier.drugIds.length && !frontier.targetIds.length && !frontier.effectIds.length) break;
    const rows = await runCypher<NeighborhoodCypherRow>(cypher, frontier);
    if (rows.length >= limit) truncated = true;
    const next = { drugIds: [] as number[], targetIds: [] as string[], effectIds: [] as string[] };
    for (const row of rows) {
      const m = mapNeighborhoodRow(row);
      if (!m) continue;
      if (edges.has(m.edge.id)) continue;
      if (edges.size >= limit) { truncated = true; break; }
      edges.set(m.edge.id, m.edge);
      if (!nodes.has(m.to.uid)) {
        nodes.set(m.to.uid, { id: m.to.uid, kind: m.to.kind, label: m.to_label, hop, ...(m.to.kind === 'drug' ? { therapeuticClass: m.to_class } : {}) });
      }
      if (!visited.has(m.to.uid)) {
        visited.add(m.to.uid);
        if (m.to.kind === 'drug') next.drugIds.push(Number(m.to.uid.slice(5)));
        else if (m.to.kind === 'effect') next.effectIds.push(m.to.uid.slice(7));
        else next.targetIds.push(m.to.uid.slice(m.to.kind.length + 1));
      }
    }
    frontier = next;
  }

  // Centre nodes come from their own lookup, so they are named even when no edge reaches them.
  const centerRows = await runCypher<CenterCypherRow>(CENTER_LOOKUP_CYPHER, { drugIds: centers });
  const known = new Map(centerRows.map((r) => [toNum(r.drug_id), r]));
  const out: GraphNode[] = [];
  for (const id of centers) {
    const row = known.get(id);
    if (!row) continue;
    out.push({ id: `drug:${id}`, kind: 'drug', label: row.canonical_name, therapeuticClass: row.therapeutic_class ?? null, hop: 0 });
    nodes.delete(`drug:${id}`);
  }
  out.push(...nodes.values());

  const edgeList = [...edges.values()];
  if (options.includeHypotheses && known.size >= 2) {
    for (const h of await findEnzymeHypotheses([...known.keys()])) {
      edgeList.push({
        id: `hyp:${h.perpetrator_id}>${h.victim_id}:${h.via.id}`,
        source: `drug:${h.perpetrator_id}`,
        target: `drug:${h.victim_id}`,
        type: h.edgeType,
        documented: false,
        viaEnzyme: h.via.name,
        ...(h.strength === 'strong' || h.strength === 'moderate' || h.strength === 'weak' ? { strength: h.strength } : {}),
      });
    }
  }

  return { centers: out.filter((n) => n.hop === 0).map((n) => n.id), hops, nodes: out, edges: edgeList, truncated };
}
