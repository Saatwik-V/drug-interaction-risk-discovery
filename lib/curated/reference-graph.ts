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

/** One row of the neighbourhood Cypher (lib/neo4j/graph-service.ts, every neighbourhood query), field for field. */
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

/** The severity filter the neighbourhood queries take: wanted names among Major/Moderate/Minor, and whether unrated pairs count. */
export interface SevFilter { severities: string[]; includeUnrated: boolean }

interface NbRef { labels: string[]; drug: number | null; target: string | null; effect: string | null; name: string | null; cls: string | null; title: string | null }

const KNOWN_SEV = new Set(['Major', 'Moderate', 'Minor']);
const sevRank = (s: string) => (s === 'Major' ? 0 : s === 'Moderate' ? 1 : s === 'Minor' ? 2 : 3);
const passes = (s: string, f: SevFilter) => f.severities.includes(s) || (f.includeUnrated && !KNOWN_SEV.has(s));
// Neo4j orders strings by code point.
const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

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

  // ---- Neighbourhood (mirrors the budgeted queries in lib/neo4j/graph-service.ts, same rows and same ranking) ----

  private nbRef(id: number): NbRef {
    return { labels: ['Drug'], drug: id, target: null, effect: null, name: this.name(id), cls: this.byId.get(id)!.class, title: null };
  }

  private nbTargetRef(id: string): NbRef {
    const t = this.ds.targets.find((x) => x.id === id)!;
    return t.kind === 'effect'
      ? { labels: ['Effect'], drug: null, target: null, effect: id, name: null, cls: null, title: t.name }
      : { labels: ['Target', t.kind === 'enzyme' ? 'Enzyme' : 'Transporter'], drug: null, target: id, effect: null, name: null, cls: null, title: t.name };
  }

  private nbRow(from: NbRef, to: NbRef, forward: boolean, rel_type: string, props: Record<string, unknown>): NeighborhoodRow {
    return {
      from_labels: from.labels, from_drug_id: from.drug, from_target_id: from.target, from_effect_id: from.effect,
      to_labels: to.labels, to_drug_id: to.drug, to_target_id: to.target, to_effect_id: to.effect,
      to_name: to.name, to_class: to.cls, to_title: to.title, forward, rel_type, props,
    };
  }

  private pairProps(p: CuratedInteraction): Record<string, unknown> {
    return { pair_id: p.pairId, severity_level: p.severity, mechanism_categories: p.mechanisms, note: p.note, evidence_sources: p.source };
  }

  /** buildNeighborhoodCypher's successor: counts of direct pairs per searched drug and severity (NEIGHBOR_COUNT_CYPHER). */
  neighborCounts(centerIds: number[]): Array<{ center_id: number; severity: string; pairs: number }> {
    const out: Array<{ center_id: number; severity: string; pairs: number }> = [];
    const centers = new Set(centerIds);
    for (const c of [...centers].sort((a, b) => a - b)) {
      if (!this.byId.has(c)) continue;
      const tally = new Map<string, number>();
      for (const { other, edge } of this.adj.get(c) ?? []) {
        if (centers.has(other)) continue;
        const sev = KNOWN_SEV.has(edge.severity) ? edge.severity : 'Unrated';
        tally.set(sev, (tally.get(sev) ?? 0) + 1);
      }
      for (const sev of [...tally.keys()].sort()) out.push({ center_id: c, severity: sev, pairs: tally.get(sev)! });
    }
    return out;
  }

  /** buildExpandCypher: per parent, the best `perParent` unseen neighbours (severity, then name); then a global rank and cut. */
  expandBudgeted(parentIds: number[], seenIds: number[], filter: SevFilter, perParent: number, total: number): NeighborhoodRow[] {
    const seen = new Set(seenIds);
    const rows: Array<{ row: NeighborhoodRow; rank: number; parent: number; name: string }> = [];
    for (const parent of parentIds) {
      if (!this.byId.has(parent)) continue;
      const cand = (this.adj.get(parent) ?? [])
        .filter(({ other, edge }) => !seen.has(other) && passes(edge.severity, filter))
        .map(({ other, edge }) => ({ other, edge, rank: sevRank(edge.severity), name: this.name(other) }))
        .sort((a, b) => a.rank - b.rank || cmpStr(a.name, b.name))
        .slice(0, perParent);
      for (const c of cand) {
        const forward = c.edge.drugA === parent;
        rows.push({ row: this.nbRow(this.nbRef(parent), this.nbRef(c.other), forward, 'INTERACTS_WITH', this.pairProps(c.edge)), rank: c.rank, parent, name: c.name });
      }
    }
    rows.sort((a, b) => a.rank - b.rank || a.parent - b.parent || cmpStr(a.name, b.name));
    return rows.slice(0, total).map((r) => r.row);
  }

  /** buildAmongCypher: pairs between shown drugs; searched-drug pairs first and exempt from the filter. */
  edgesAmong(drugIds: number[], centerIds: number[], filter: SevFilter, limit: number): NeighborhoodRow[] {
    const shown = new Set(drugIds);
    const centers = new Set(centerIds);
    const rows: Array<{ row: NeighborhoodRow; between: boolean; rank: number; a: number; b: number }> = [];
    for (const p of this.ds.interactions) {
      if (!shown.has(p.drugA) || !shown.has(p.drugB)) continue;
      const a = Math.min(p.drugA, p.drugB), b = Math.max(p.drugA, p.drugB);
      const between = centers.has(a) && centers.has(b);
      if (!between && !passes(p.severity, filter)) continue;
      rows.push({ row: this.nbRow(this.nbRef(a), this.nbRef(b), p.drugA === a, 'INTERACTS_WITH', this.pairProps(p)), between, rank: sevRank(p.severity), a, b });
    }
    rows.sort((x, y) => Number(y.between) - Number(x.between) || x.rank - y.rank || x.a - y.a || x.b - y.b);
    return rows.slice(0, limit).map((r) => r.row);
  }

  private roleRank(r: { role: string; strength?: string | null; contribution?: string | null }): number {
    return r.strength === 'strong' ? 0 : r.role === 'PROLONGS_QT' ? 1 : r.strength === 'moderate' ? 2 : r.contribution === 'major' ? 3 : 4;
  }

  private roleRow(r: Dataset['roles'][number]): NeighborhoodRow {
    const props: Record<string, unknown> = {};
    if (r.strength) props.strength = r.strength;
    if (r.contribution) { props.contribution = r.contribution; props.prodrug = r.prodrug === true; }
    if (r.risk) props.risk = r.risk;
    return this.nbRow(this.nbRef(r.drugId), this.nbTargetRef(r.target), true, r.role, props);
  }

  /** buildCenterRolesCypher: each searched drug's strongest roles, `perCenter` each. */
  centerRoles(centerIds: number[], perCenter: number): NeighborhoodRow[] {
    const rows: Array<{ row: NeighborhoodRow; rank: number; drug: number; title: string }> = [];
    for (const c of new Set(centerIds)) {
      if (!this.byId.has(c)) continue;
      const mine = this.ds.roles
        .filter((r) => r.drugId === c)
        .map((r) => ({ r, rank: this.roleRank(r), title: this.nbTargetRef(r.target).title ?? '' }))
        .sort((a, b) => a.rank - b.rank || cmpStr(a.title, b.title))
        .slice(0, perCenter);
      for (const m of mine) rows.push({ row: this.roleRow(m.r), rank: m.rank, drug: c, title: m.title });
    }
    rows.sort((a, b) => a.rank - b.rank || a.drug - b.drug || cmpStr(a.title, b.title));
    return rows.map((r) => r.row);
  }

  /** buildRolesAmongCypher: roles of any shown drug on the enzymes, transporters and effects already shown. */
  rolesAmong(drugIds: number[], targetIds: string[], effectIds: string[], limit: number): NeighborhoodRow[] {
    const drugs = new Set(drugIds);
    const targets = new Set([...targetIds, ...effectIds]);
    const rows = this.ds.roles
      .filter((r) => drugs.has(r.drugId) && targets.has(r.target))
      .map((r) => ({ row: this.roleRow(r), rank: this.roleRank(r), drug: r.drugId, title: this.nbTargetRef(r.target).title ?? '' }));
    rows.sort((a, b) => a.rank - b.rank || a.drug - b.drug || cmpStr(a.title, b.title));
    return rows.slice(0, limit).map((r) => r.row);
  }
}
