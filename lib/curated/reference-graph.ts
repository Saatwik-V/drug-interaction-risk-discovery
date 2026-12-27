/**
 * A pure TypeScript reference implementation of the graph queries, run over the curated JSON.
 *
 * Why it exists: the sandbox this was written in has no Neo4j server, so the Cypher in
 * lib/neo4j/graph-service.ts could not be executed here. This module is the same traversal written
 * as ordinary code. It is used
 *   1. by the test-only fake Neo4j server, which answers the app's queries with rows in exactly the
 *      shape the Cypher returns, so the app's own result-mapping code runs end to end in the tests;
 *   2. by unit tests, which check the pathways the showcase patients are supposed to produce.
 * It is NOT used by the application at run time, and it proves nothing about the Cypher text itself:
 * that is checked by CI against a real neo4j:5 container.
 *
 * The rules mirrored from the Cypher:
 *  - documented chains: simple paths of 2..3 INTERACTS_WITH edges between two drugs of the active list,
 *    every drug on the path being on the active list too (a chain through a drug the patient does not
 *    take is not a patient-specific finding), only through Major or Moderate edges, only for end drugs without a direct Major or Moderate documented pair;
 *    ordered by hop count, then number of Major edges (most first), then drug ids.
 *  - hypotheses: an inhibitor or inducer (strong or moderate, or any transporter perpetrator) of a
 *    target that another active drug depends on as a major substrate, or two known QT-prolonging
 *    drugs, when the pair has no direct documented interaction.
 */
import type { Dataset, CuratedInteraction } from './dataset';

export interface ChainRow {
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
  edge_notes: (string | null)[];
  major_edges: number;
}

export interface HypothesisRow {
  perpetrator_id: number;
  perpetrator_name: string;
  relation: 'INHIBITS' | 'INDUCES' | 'PROLONGS_QT';
  strength: string | null;
  target_id: string;
  target_name: string;
  target_kind: 'enzyme' | 'transporter' | 'effect';
  victim_id: number;
  victim_name: string;
  victim_prodrug: boolean;
}

/** One row of the neighbourhood Cypher (lib/neo4j/graph-service.ts buildNeighborhoodCypher), field for field. */
export interface NeighborhoodRow {
  from_labels: string[];
  from_drug_id: number | null;
  from_target_id: string | null;
  from_effect_id: string | null;
  to_labels: string[];
  to_drug_id: number | null;
  to_target_id: string | null;
  to_effect_id: string | null;
  to_name: string | null;
  to_class: string | null;
  to_title: string | null;
  forward: boolean;
  rel_type: string;
  props: Record<string, unknown>;
}

export interface Frontier { drugIds: number[]; targetIds: string[]; effectIds: string[] }

const STRENGTH_RANK: Record<string, number> = { strong: 0, moderate: 1 };

export class ReferenceGraph {
  private byId = new Map<number, { id: number; name: string; class: string }>();
  private adj = new Map<number, Array<{ other: number; edge: CuratedInteraction }>>();
  private directEdge = new Map<string, CuratedInteraction>();

  constructor(private readonly ds: Dataset) {
    for (const d of ds.drugs) this.byId.set(d.id, { id: d.id, name: d.name, class: d.class });
    for (const p of ds.interactions) {
      this.directEdge.set(`${p.drugA}|${p.drugB}`, p);
      for (const [x, y] of [[p.drugA, p.drugB], [p.drugB, p.drugA]]) {
        if (!this.adj.has(x)) this.adj.set(x, []);
        this.adj.get(x)!.push({ other: y, edge: p });
      }
    }
  }

  hasDirect(a: number, b: number): boolean {
    return this.directEdge.has(a < b ? `${a}|${b}` : `${b}|${a}`);
  }

  /** A direct documented pair rated Major or Moderate: the only kind that makes a chain between the same two drugs redundant. */
  hasSignificantDirect(a: number, b: number): boolean {
    const e = this.directEdge.get(a < b ? `${a}|${b}` : `${b}|${a}`);
    return !!e && (e.severity === 'Major' || e.severity === 'Moderate');
  }

  private name(id: number) { return this.byId.get(id)!.name; }

  documentedChains(activeIds: number[], minHops = 2, maxHops = 3, limit = 400): ChainRow[] {
    const wanted = new Set(activeIds);
    const rows: ChainRow[] = [];
    for (const start of [...wanted].sort((a, b) => a - b)) {
      if (!this.byId.has(start)) continue;
      const walk = (nodes: number[], edges: CuratedInteraction[]) => {
        const last = nodes[nodes.length - 1];
        if (edges.length >= minHops && wanted.has(last) && start < last && !this.hasSignificantDirect(start, last)) {
          rows.push({
            drug_a_id: start,
            drug_a_name: this.name(start),
            drug_b_id: last,
            drug_b_name: this.name(last),
            hop_count: edges.length,
            nodes: nodes.map((n) => this.name(n)),
            node_ids: [...nodes],
            edge_severities: edges.map((e) => e.severity),
            edge_mechanisms: edges.map((e) => [...e.mechanisms]),
            edge_sources: edges.map((e) => e.source),
            edge_notes: edges.map((e) => e.note ?? null),
            major_edges: edges.filter((e) => e.severity === 'Major').length,
          });
        }
        if (edges.length === maxHops) return;
        for (const { other, edge } of this.adj.get(last) ?? []) {
          if (nodes.includes(other) || !wanted.has(other)) continue; // on-regimen chains only
          if (edge.severity !== 'Major' && edge.severity !== 'Moderate') continue;
          walk([...nodes, other], [...edges, edge]);
        }
      };
      walk([start], []);
    }
    const cmpIds = (x: number[], y: number[]) => {
      for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
      return x.length - y.length;
    };
    rows.sort((p, q) => p.hop_count - q.hop_count || q.major_edges - p.major_edges || p.drug_a_id - q.drug_a_id || p.drug_b_id - q.drug_b_id || cmpIds(p.node_ids, q.node_ids));
    return rows.slice(0, limit);
  }

  hypotheses(activeIds: number[], limit = 60): HypothesisRow[] {
    const wanted = new Set(activeIds);
    const targets = new Map(this.ds.targets.map((t) => [t.id, t]));
    const rows: HypothesisRow[] = [];
    const roles = this.ds.roles.filter((r) => wanted.has(r.drugId));
    for (const perp of roles) {
      if (perp.role !== 'INHIBITS' && perp.role !== 'INDUCES') continue;
      const t = targets.get(perp.target);
      if (!t || t.kind === 'effect') continue;
      const eligible = t.kind === 'transporter' || perp.strength === 'strong' || perp.strength === 'moderate';
      if (!eligible) continue;
      for (const sub of roles) {
        if (sub.role !== 'SUBSTRATE_OF' || sub.target !== perp.target || sub.contribution !== 'major') continue;
        if (sub.drugId === perp.drugId || this.hasDirect(perp.drugId, sub.drugId)) continue;
        rows.push({
          perpetrator_id: perp.drugId, perpetrator_name: this.name(perp.drugId), relation: perp.role, strength: perp.strength ?? null,
          target_id: t.id, target_name: t.name, target_kind: t.kind, victim_id: sub.drugId, victim_name: this.name(sub.drugId), victim_prodrug: sub.prodrug === true,
        });
      }
    }
    const qt = roles.filter((r) => r.role === 'PROLONGS_QT');
    for (const a of qt) for (const b of qt) {
      if (a.drugId >= b.drugId || this.hasDirect(a.drugId, b.drugId)) continue;
      const t = targets.get(a.target)!;
      rows.push({
        perpetrator_id: a.drugId, perpetrator_name: this.name(a.drugId), relation: 'PROLONGS_QT', strength: null,
        target_id: t.id, target_name: t.name, target_kind: 'effect', victim_id: b.drugId, victim_name: this.name(b.drugId), victim_prodrug: false,
      });
    }
    const rank = (r: HypothesisRow) => (r.relation === 'PROLONGS_QT' ? 3 : r.target_kind === 'transporter' ? 2 : (STRENGTH_RANK[r.strength ?? ''] ?? 2));
    rows.sort((p, q) => rank(p) - rank(q) || p.perpetrator_id - q.perpetrator_id || p.victim_id - q.victim_id || p.target_id.localeCompare(q.target_id));
    return rows.slice(0, limit);
  }

  /** Every edge touching the frontier, in both directions, ranked and cut exactly as the neighbourhood Cypher does. */
  expand(frontier: Frontier, limit: number): NeighborhoodRow[] {
    const fd = new Set(frontier.drugIds), ft = new Set(frontier.targetIds), fe = new Set(frontier.effectIds);
    type Ref = { labels: string[]; drug: number | null; target: string | null; effect: string | null; name: string | null; cls: string | null; title: string | null };
    const drugRef = (id: number): Ref => ({ labels: ['Drug'], drug: id, target: null, effect: null, name: this.name(id), cls: this.byId.get(id)!.class, title: null });
    const targets = new Map(this.ds.targets.map((t) => [t.id, t]));
    const targetRef = (id: string): Ref => {
      const t = targets.get(id)!;
      return t.kind === 'effect'
        ? { labels: ['Effect'], drug: null, target: null, effect: id, name: null, cls: null, title: t.name }
        : { labels: ['Target', t.kind === 'enzyme' ? 'Enzyme' : 'Transporter'], drug: null, target: id, effect: null, name: null, cls: null, title: t.name };
    };
    const inFrontier = (r: Ref) => (r.drug !== null && fd.has(r.drug)) || (r.target !== null && ft.has(r.target)) || (r.effect !== null && fe.has(r.effect));
    const rows: NeighborhoodRow[] = [];
    const push = (src: Ref, dst: Ref, rel_type: string, props: Record<string, unknown>) => {
      for (const [from, to, forward] of [[src, dst, true], [dst, src, false]] as const) {
        if (!inFrontier(from)) continue;
        rows.push({
          from_labels: from.labels, from_drug_id: from.drug, from_target_id: from.target, from_effect_id: from.effect,
          to_labels: to.labels, to_drug_id: to.drug, to_target_id: to.target, to_effect_id: to.effect,
          to_name: to.name, to_class: to.cls, to_title: to.title, forward, rel_type, props,
        });
      }
    };
    for (const p of this.ds.interactions) {
      push(drugRef(p.drugA), drugRef(p.drugB), 'INTERACTS_WITH', {
        pair_id: p.pairId, severity_level: p.severity, mechanism_categories: p.mechanisms, note: p.note, evidence_sources: p.source,
      });
    }
    for (const r of this.ds.roles) {
      const props: Record<string, unknown> = {};
      if (r.strength) props.strength = r.strength;
      if (r.contribution) { props.contribution = r.contribution; props.prodrug = r.prodrug === true; }
      if (r.risk) props.risk = r.risk;
      push(drugRef(r.drugId), targetRef(r.target), r.role, props);
    }
    const sevRank = (s: unknown) => (s === 'Major' ? 0 : s === 'Moderate' ? 1 : 2);
    // Neo4j orders ascending with nulls last and compares strings by code point.
    const cmp = (x: string | number | null, y: string | number | null) => (x === y ? 0 : x === null ? 1 : y === null ? -1 : x < y ? -1 : 1);
    rows.sort((p, q) =>
      (p.rel_type === 'INTERACTS_WITH' ? 0 : 1) - (q.rel_type === 'INTERACTS_WITH' ? 0 : 1) ||
      sevRank(p.props.severity_level) - sevRank(q.props.severity_level) ||
      cmp(p.from_drug_id, q.from_drug_id) || cmp(p.from_target_id, q.from_target_id) || cmp(p.from_effect_id, q.from_effect_id) ||
      cmp(p.to_drug_id, q.to_drug_id) || cmp(p.to_target_id, q.to_target_id) || cmp(p.to_effect_id, q.to_effect_id) ||
      cmp(p.rel_type, q.rel_type));
    return rows.slice(0, limit);
  }
}
