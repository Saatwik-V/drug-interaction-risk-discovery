import neo4j from 'neo4j-driver';
import { runCypher } from './client';
import type { CenterSummary, EdgeType, GraphEdge, GraphNode, HopSummary, HypothesisFinding, NeighborhoodResponse, Severity, SeverityFilterValue } from '../contracts/v2';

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
// Neighbourhood exploration: a ranked, budgeted story, not a dump
// -----------------------------------------------------------------------------

export const NEIGHBORHOOD_MAX_HOPS = 3;
export const NEIGHBORHOOD_MAX_LIMIT = 300;
export const NEIGHBORHOOD_MAX_CENTERS = 8;
/** Direct interactions shown per searched drug at first, and the most "Show more" can reach. */
export const NEIGHBORHOOD_DEFAULT_PER_CENTER = 12;
export const NEIGHBORHOOD_MAX_PER_CENTER = 48;
/** New drugs per parent drug at hops 2 and 3, and the most new drugs a whole hop may add. */
export const NEIGHBORHOOD_PER_PARENT = [0, NEIGHBORHOOD_DEFAULT_PER_CENTER, 3, 2] as const; // index = hop (hop 1 is replaced by perCenter)
export const NEIGHBORHOOD_HOP_CAP = [0, 0, 24, 16] as const; // hop 1 is perCenter x searched drugs
/** The most drugs returned in all (searched drugs included), whatever the budgets add up to. */
export const NEIGHBORHOOD_NODE_CEILING = 80;
/** Room kept for hops 2 and 3 when a large hop-1 budget would otherwise use the whole ceiling. */
const HOP_RESERVE = 20;
/** Enzyme, transporter and effect nodes shown per searched drug (strongest roles first). */
export const NEIGHBORHOOD_ROLES_PER_CENTER = 6;
/** Most links drawn between drugs that are already shown (searched-drug pairs first, then by severity). */
export const NEIGHBORHOOD_MAX_AMONG_EDGES = 60;
export const NEIGHBORHOOD_MAX_ROLE_EDGES = 40;
export const DEFAULT_SEVERITIES: SeverityFilterValue[] = ['Major', 'Moderate'];
export const ALL_SEVERITY_VALUES: SeverityFilterValue[] = ['Major', 'Moderate', 'Minor', 'Unrated'];

const KNOWN_SEVERITIES = ['Major', 'Moderate', 'Minor'];

/**
 * The severity filter written once and shared by every neighbourhood query. `$severities` holds the wanted names
 * among Major / Moderate / Minor and `$includeUnrated` says whether pairs with no (or an unknown) severity count.
 */
const sevFilter = (rel: string) =>
  `(${rel}.severity_level IN $severities OR ($includeUnrated AND NOT coalesce(${rel}.severity_level, '') IN ['Major', 'Moderate', 'Minor']))`;

/** Major first, then Moderate, Minor, and everything without a severity last. Used for ranking inside the queries. */
const sevRank = (rel: string) => `CASE ${rel}.severity_level WHEN 'Major' THEN 0 WHEN 'Moderate' THEN 1 WHEN 'Minor' THEN 2 ELSE 3 END`;

/** The query parameters that carry a severity filter. */
export function severityParams(values: SeverityFilterValue[]): { severities: string[]; includeUnrated: boolean } {
  return { severities: values.filter((v) => v !== 'Unrated'), includeUnrated: values.includes('Unrated') };
}

function assertInt(name: string, v: number, min: number, max: number) {
  if (!Number.isInteger(v) || v < min || v > max) throw new RangeError(`${name} must be an integer between ${min} and ${max}.`);
}

/** The columns every neighbourhood query returns, so one mapper (mapNeighborhoodRow) reads them all. */
const ROW_TAIL = (from: string, to: string, rel: string) => `
      labels(${from}) AS from_labels, ${from}.drug_id AS from_drug_id, null AS from_target_id, null AS from_effect_id,
      labels(${to}) AS to_labels, ${to}.drug_id AS to_drug_id, null AS to_target_id, null AS to_effect_id,
      ${to}.canonical_name AS to_name, ${to}.therapeutic_class AS to_class, null AS to_title,
      startNode(${rel}) = ${from} AS forward,
      type(${rel}) AS rel_type,
      properties(${rel}) AS props`;

/**
 * The budgeted expansion of ONE hop: for every parent drug, its best `perParent` NEW neighbours, Major first.
 *
 *   UNWIND $parentIds ...      one row per parent already on screen (expansion only grows from shown drugs)
 *   CALL { WITH p ... LIMIT }  a per-parent subquery: it reads that parent's own pairs once, drops drugs already
 *                              shown ($seenIds), applies the severity filter, ranks (severity, then name, so the
 *                              answer is deterministic) and keeps `perParent`. This is what stops a hub drug with
 *                              ~290 pairs from eating the whole budget, and it never expands further than one hop.
 *   ORDER BY ... LIMIT total   a final global rank and cut, so a hop never adds more than its drug cap.
 *
 * Cost: sum of the parents' degrees (at most ~60 parents), one query per hop. LIMITs are validated integers
 * written into the text: the driver sends JavaScript numbers as floats, which LIMIT rejects.
 */
export function buildExpandCypher(perParent: number, total: number): string {
  assertInt('perParent', perParent, 1, NEIGHBORHOOD_MAX_PER_CENTER);
  assertInt('total', total, 1, 400);
  return `
    UNWIND $parentIds AS parentId
    MATCH (p:Drug {drug_id: parentId})
    CALL {
      WITH p
      MATCH (p)-[r:INTERACTS_WITH]-(n:Drug)
      WHERE NOT n.drug_id IN $seenIds
        AND ${sevFilter('r')}
      RETURN n, r, ${sevRank('r')} AS sev_rank
      ORDER BY sev_rank ASC, n.canonical_name ASC
      LIMIT ${perParent}
    }
    RETURN ${ROW_TAIL('p', 'n', 'r')}
    ORDER BY sev_rank ASC, from_drug_id ASC, to_name ASC
    LIMIT ${total}
  `;
}

/** How many direct interactions each searched drug has, by severity (other searched drugs excluded): at most 4 rows per drug. */
export const NEIGHBOR_COUNT_CYPHER = `
    UNWIND $centerIds AS centerId
    MATCH (c:Drug {drug_id: centerId})-[r:INTERACTS_WITH]-(n:Drug)
    WHERE NOT n.drug_id IN $centerIds
    RETURN centerId AS center_id,
           CASE WHEN r.severity_level IN ['Major', 'Moderate', 'Minor'] THEN r.severity_level ELSE 'Unrated' END AS severity,
           count(r) AS pairs
    ORDER BY center_id ASC, severity ASC
  `;

const ROLE_RANK = `CASE WHEN r.strength = 'strong' THEN 0 WHEN type(r) = 'PROLONGS_QT' THEN 1 WHEN r.strength = 'moderate' THEN 2 WHEN r.contribution = 'major' THEN 3 ELSE 4 END`;
const ROLE_TAIL = `
      labels(d) AS from_labels, d.drug_id AS from_drug_id, null AS from_target_id, null AS from_effect_id,
      labels(t) AS to_labels, null AS to_drug_id, t.target_id AS to_target_id, t.effect_id AS to_effect_id,
      null AS to_name, null AS to_class, t.name AS to_title,
      true AS forward,
      type(r) AS rel_type,
      properties(r) AS props`;

/** The strongest enzyme, transporter and effect roles of each searched drug (per-drug LIMIT), so the graph shows why drugs may meet. */
export function buildCenterRolesCypher(perCenter = NEIGHBORHOOD_ROLES_PER_CENTER): string {
  assertInt('perCenter', perCenter, 1, 20);
  return `
    UNWIND $centerIds AS centerId
    MATCH (d:Drug {drug_id: centerId})
    CALL {
      WITH d
      MATCH (d)-[r:INHIBITS|INDUCES|SUBSTRATE_OF|PROLONGS_QT]->(t)
      RETURN t, r, ${ROLE_RANK} AS role_rank
      ORDER BY role_rank ASC, coalesce(t.name, '') ASC
      LIMIT ${perCenter}
    }
    RETURN ${ROLE_TAIL}
    ORDER BY role_rank ASC, from_drug_id ASC, to_title ASC
  `;
}

/** Roles of any shown drug on the enzymes, transporters and effects that are already shown (shared routes become visible). */
export function buildRolesAmongCypher(limit = NEIGHBORHOOD_MAX_ROLE_EDGES): string {
  assertInt('limit', limit, 1, 200);
  return `
    MATCH (d:Drug)-[r:INHIBITS|INDUCES|SUBSTRATE_OF|PROLONGS_QT]->(t)
    WHERE d.drug_id IN $drugIds
      AND ((t:Target AND t.target_id IN $targetIds) OR (t:Effect AND t.effect_id IN $effectIds))
    RETURN ${ROLE_TAIL}
    ORDER BY ${ROLE_RANK} ASC, from_drug_id ASC, to_title ASC
    LIMIT ${limit}
  `;
}

/**
 * Documented pairs between drugs that are ALREADY shown (this is what makes pathways visible). Pairs between two
 * searched drugs come first and ignore the severity filter; the rest follow the filter, Major first. Bounded by LIMIT.
 */
export function buildAmongCypher(limit = NEIGHBORHOOD_MAX_AMONG_EDGES): string {
  assertInt('limit', limit, 1, 200);
  return `
    MATCH (a:Drug)-[r:INTERACTS_WITH]-(b:Drug)
    WHERE a.drug_id IN $drugIds AND b.drug_id IN $drugIds AND a.drug_id < b.drug_id
    WITH a, b, r, (a.drug_id IN $centerIds AND b.drug_id IN $centerIds) AS between_centers
    WHERE between_centers OR ${sevFilter('r')}
    RETURN ${ROW_TAIL('a', 'b', 'r')}
    ORDER BY between_centers DESC, ${sevRank('r')} ASC, from_drug_id ASC, to_drug_id ASC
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
const SEVERITIES = new Set<string>(KNOWN_SEVERITIES);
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
export interface NeighborCountRow { center_id: unknown; severity: string; pairs: unknown }

export interface NeighborhoodOptions {
  /** Hypothesis edges between the centres (documented: false). Needs two or more drug centres. */
  includeHypotheses?: boolean;
  /** Which documented pairs may be walked. Default Major and Moderate. Pairs between searched drugs ignore it. */
  severities?: SeverityFilterValue[];
  /** Direct interactions shown per searched drug (hop 1). Default 12, at most 48. */
  perCenter?: number;
}

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Breadth-first neighbourhood of one or more drugs, `hops` levels deep, as a readable story:
 *  - every hop is ONE bounded query (see buildExpandCypher) with a budget per parent drug, best severity first:
 *    hop 1 `perCenter` (12) per searched drug, hop 2 three per hop-1 drug, hop 3 two per hop-2 drug;
 *  - each hop also has a cap on the drugs it may add (perCenter x searched drugs, 24, 16) and the whole answer a ceiling of 80 drugs, so a
 *    later hop is never starved by an earlier one the way a single global edge cap starves it;
 *  - expansion grows only from drugs that are actually shown, and never re-adds a drug;
 *  - links between drugs already shown are drawn afterwards (that is what reveals pathways), searched-drug pairs
 *    first, bounded;
 *  - the searched drugs' strongest enzyme, transporter and effect roles are added as small extra nodes;
 *  - `hopSummary` and `centerSummary` report what was shown against what exists, so the UI never has to guess.
 * About 8 to 10 small queries in all, none unbounded. With two or more searched drugs, hypothesis edges
 * (documented: false) between them are added; they carry viaEnzyme and are never mixed up with documented pairs.
 */
export async function getNeighborhood(
  centerDrugIds: number[],
  hops: number,
  limit: number,
  options: NeighborhoodOptions = {}
): Promise<NeighborhoodResponse> {
  assertInt('hops', hops, 1, NEIGHBORHOOD_MAX_HOPS);
  assertInt('limit', limit, 1, NEIGHBORHOOD_MAX_LIMIT);
  const perCenter = options.perCenter ?? NEIGHBORHOOD_DEFAULT_PER_CENTER;
  assertInt('perCenter', perCenter, 1, NEIGHBORHOOD_MAX_PER_CENTER);
  const severities = ALL_SEVERITY_VALUES.filter((v) => (options.severities ?? DEFAULT_SEVERITIES).includes(v));
  if (!severities.length) throw new RangeError('At least one severity is required.');
  const filter = severityParams(severities);

  const requested = [...new Set(centerDrugIds)];
  const centerRows = await runCypher<CenterCypherRow>(CENTER_LOOKUP_CYPHER, { drugIds: requested });
  const known = new Map(centerRows.map((r) => [toNum(r.drug_id), r]));
  const centers = requested.filter((id) => known.has(id));
  const centerSet = new Set(centers);

  const hopSummary: HopSummary[] = [];
  const centerSummary: CenterSummary[] = [];
  const nodes = new Map<string, GraphNode>();
  const treeEdges: GraphEdge[] = [];
  const roleEdges: GraphEdge[] = [];
  const seen = new Set<number>(centers); // drugs on screen
  let ceilingReached = false;
  let truncated = false;

  if (centers.length) {
    // 1. How many direct interactions each searched drug really has: the honest denominator for "12 of 97".
    const counts = await runCypher<NeighborCountRow>(NEIGHBOR_COUNT_CYPHER, { centerIds: centers });
    const bySeverity = new Map<number, Record<SeverityFilterValue, number>>();
    for (const id of centers) bySeverity.set(id, { Major: 0, Moderate: 0, Minor: 0, Unrated: 0 });
    for (const row of counts) {
      const rec = bySeverity.get(toNum(row.center_id));
      if (rec && row.severity in rec) rec[row.severity as SeverityFilterValue] = toNum(row.pairs);
    }
    const availableOf = (id: number) => severities.reduce((sum, s) => sum + bySeverity.get(id)![s], 0);
    const shownBy = new Map<number, Set<number>>(centers.map((id) => [id, new Set<number>()]));

    // 2. Hops. Each adds at most `cap` new drugs, and never more than the ceiling still leaves room for.
    let parents = [...centers];
    for (let hop = 1; hop <= hops && parents.length; hop++) {
      const perParent = hop === 1 ? perCenter : NEIGHBORHOOD_PER_PARENT[hop];
      const later = hop === 1 ? HOP_RESERVE : 0;
      const room = Math.max(0, NEIGHBORHOOD_NODE_CEILING - seen.size - later);
      const cap = Math.min(hop === 1 ? perCenter * centers.length : NEIGHBORHOOD_HOP_CAP[hop], room, 400);
      const record: HopSummary = { hop, shown: 0, available: hop === 1 ? centers.reduce((n, id) => n + availableOf(id), 0) : null, perParent };
      hopSummary.push(record);
      if (cap < 1) { if (room < 1) ceilingReached = true; parents = []; continue; }
      const rows = await runCypher<NeighborhoodCypherRow>(buildExpandCypher(perParent, Math.min(cap * perParent, 400)), { parentIds: parents, seenIds: [...seen], ...filter });
      const added: number[] = [];
      for (const row of rows) {
        const m = mapNeighborhoodRow(row);
        if (!m || m.to.kind !== 'drug' || m.from.kind !== 'drug') continue;
        const toId = Number(m.to.uid.slice(5));
        const fromId = Number(m.from.uid.slice(5));
        if (!nodes.has(m.to.uid)) {
          if (added.length >= cap) continue;
          nodes.set(m.to.uid, { id: m.to.uid, kind: 'drug', label: m.to_label, hop, therapeuticClass: m.to_class });
          added.push(toId);
        }
        treeEdges.push(m.edge);
        if (hop === 1) shownBy.get(fromId)?.add(toId);
      }
      added.forEach((id) => seen.add(id));
      record.shown = added.length;
      if (seen.size >= NEIGHBORHOOD_NODE_CEILING) ceilingReached = true;
      parents = added;
    }
    // A requested hop that never ran (no parents left) still reports honestly.
    for (let hop = hopSummary.length + 1; hop <= hops; hop++) hopSummary.push({ hop, shown: 0, available: null, perParent: NEIGHBORHOOD_PER_PARENT[hop] });

    for (const id of centers) {
      const row = known.get(id)!;
      centerSummary.push({ id: `drug:${id}`, label: row.canonical_name, shown: shownBy.get(id)!.size, available: availableOf(id), bySeverity: bySeverity.get(id)! });
    }
    const hop1 = hopSummary[0];
    // "Not everything is shown" is true when a budget, the drug ceiling or (below) the link limit left something out.
    if (hop1.available !== null && hop1.shown < hop1.available) truncated = true;
    if (ceilingReached) truncated = true;
    if (hopSummary.some((h) => h.hop > 1 && h.shown >= (h.hop === 2 ? NEIGHBORHOOD_HOP_CAP[2] : NEIGHBORHOOD_HOP_CAP[3]))) truncated = true;

    // 3. The searched drugs' strongest enzyme, transporter and effect roles, then which shown drugs share them.
    const roleRows = await runCypher<NeighborhoodCypherRow>(buildCenterRolesCypher(), { centerIds: centers });
    const targetIds: string[] = [];
    const effectIds: string[] = [];
    for (const row of roleRows) {
      const m = mapNeighborhoodRow(row);
      if (!m || m.to.kind === 'drug') continue;
      if (!nodes.has(m.to.uid)) {
        nodes.set(m.to.uid, { id: m.to.uid, kind: m.to.kind, label: m.to_label, hop: 1 });
        (m.to.kind === 'effect' ? effectIds : targetIds).push(m.to.uid.slice(m.to.kind.length + 1));
      }
      roleEdges.push(m.edge);
    }
    if (targetIds.length || effectIds.length) {
      const more = await runCypher<NeighborhoodCypherRow>(buildRolesAmongCypher(), { drugIds: [...seen], targetIds, effectIds });
      const have = new Set(roleEdges.map((e) => e.id));
      for (const row of more) {
        const m = mapNeighborhoodRow(row);
        if (m && !have.has(m.edge.id)) { have.add(m.edge.id); roleEdges.push(m.edge); }
      }
    }
  }

  // 4. Links between drugs that are already shown: searched-drug pairs first (always), then by severity.
  const amongEdges: GraphEdge[] = [];
  if (centers.length) {
    const rows = await runCypher<NeighborhoodCypherRow>(buildAmongCypher(), { drugIds: [...seen], centerIds: centers, ...filter });
    for (const row of rows) {
      const m = mapNeighborhoodRow(row);
      if (!m) continue;
      if (centerSet.has(Number(m.from.uid.slice(5))) && centerSet.has(Number(m.to.uid.slice(5)))) m.edge.betweenCenters = true;
      amongEdges.push(m.edge);
    }
    if (rows.length >= NEIGHBORHOOD_MAX_AMONG_EDGES) truncated = true;
  }

  // Priority when the link limit bites: searched-drug pairs, the walk itself, other links among shown drugs, roles.
  const ordered: GraphEdge[] = [];
  const edgeIds = new Set<string>();
  for (const e of [...amongEdges.filter((e) => e.betweenCenters), ...treeEdges, ...amongEdges.filter((e) => !e.betweenCenters), ...roleEdges]) {
    if (edgeIds.has(e.id)) continue;
    edgeIds.add(e.id);
    ordered.push(e);
  }
  if (ordered.length > limit) truncated = true;
  const edgeList = ordered.slice(0, limit);
  // A link whose far end was cut by the limit must not point at a missing node.
  const edgeNodeIds = new Set(edgeList.flatMap((e) => [e.source, e.target]));
  let pruned = false;
  for (const [uid] of nodes) if (!edgeNodeIds.has(uid)) { nodes.delete(uid); pruned = true; }
  if (pruned) {
    // The limit removed drugs: the summaries must describe what is actually returned.
    for (const h of hopSummary) h.shown = [...nodes.values()].filter((n) => n.kind === 'drug' && n.hop === h.hop).length;
    for (const c of centerSummary) {
      c.shown = [...nodes.values()].filter((n) => n.kind === 'drug' && n.hop === 1 && edgeList.some((e) => e.type === 'INTERACTS_WITH' && ((e.source === c.id && e.target === n.id) || (e.target === c.id && e.source === n.id)))).length;
    }
  }

  const out: GraphNode[] = [];
  for (const id of centers) {
    const row = known.get(id)!;
    out.push({ id: `drug:${id}`, kind: 'drug', label: row.canonical_name, therapeuticClass: row.therapeutic_class ?? null, hop: 0 });
  }
  out.push(...nodes.values());

  if (options.includeHypotheses && centers.length >= 2) {
    for (const h of await findEnzymeHypotheses(centers)) {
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

  return {
    centers: out.filter((n) => n.hop === 0).map((n) => n.id),
    hops,
    nodes: out,
    edges: edgeList,
    truncated,
    severities,
    perCenter,
    nodeCeiling: NEIGHBORHOOD_NODE_CEILING,
    ceilingReached,
    hopSummary,
    centerSummary,
  };
}
