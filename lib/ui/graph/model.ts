/**
 * Pure model code for the hop graph: builds nodes, edges and findings from an assessment or from a
 * neighbourhood response, filters them for a hop / mode, and compares two assessments.
 * No React, no DOM: unit tested in tests/unit-ts/graph-model.test.ts.
 */
import type { EdgeType, GraphEdge, GraphNode, NeighborhoodResponse, Severity } from '@/lib/contracts/v2';
import type { Assessment, CandidatePathway, DirectFinding, EnzymeHypothesis } from '@/lib/ui/api';
import type { Finding, GraphModel, VEdge, VNode, ViewFilters, ViewMode } from './types';
import { evidenceLabel, normalizeSeverity, severityRank, worst } from './severity';

const ENZYME_NAME = /^(CYP\d|UGT\d|P-?gp\b|OATP|SLCO|ABC[A-Z]\d|MAO|NAT\d|SULT|TPMT|DPYD)/i;

export const drugNodeId = (name: string) => `drug:${name.trim().toLowerCase()}`;
export const enzymeNodeId = (name: string) => `enzyme:${name.trim().toUpperCase()}`;

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function nodeFor(id: string, name: string, anchors: Set<string>, hop: number): VNode {
  const isEnzyme = ENZYME_NAME.test(name);
  const nid = isEnzyme ? enzymeNodeId(name) : id;
  return { id: nid, kind: isEnzyme ? 'enzyme' : 'drug', label: isEnzyme ? name.toUpperCase() : name, hop, anchor: anchors.has(nid) };
}

/** Builds the patient graph from one risk assessment (direct findings + candidate pathways). */
export function buildPatientModel(a: Assessment): GraphModel {
  const nodes = new Map<string, VNode>();
  const edges = new Map<string, VEdge>();
  const findings: Finding[] = [];

  const anchorIds = new Set(a.active_prescriptions.map((p) => drugNodeId(p.canonical_name)));
  for (const p of a.active_prescriptions) {
    nodes.set(drugNodeId(p.canonical_name), {
      id: drugNodeId(p.canonical_name),
      kind: 'drug',
      label: p.canonical_name,
      therapeuticClass: p.therapeutic_class,
      hop: 0,
      anchor: true,
      drugId: p.drug_id,
    });
  }

  const touchNode = (name: string, hop: number): VNode => {
    const id = drugNodeId(name);
    const existing = nodes.get(id) ?? nodes.get(enzymeNodeId(name));
    if (existing) {
      if (hop < existing.hop) existing.hop = hop;
      return existing;
    }
    const n = nodeFor(id, name, anchorIds, hop);
    nodes.set(n.id, n);
    return n;
  };

  const touchEdge = (
    s: VNode,
    t: VNode,
    type: EdgeType,
    hop: number,
    props: { documented: boolean; severity?: Severity; mechanisms?: string[]; evidence?: string; viaEnzyme?: string }
  ): VEdge => {
    const key = `${pairKey(s.id, t.id)}:${type}`;
    const old = edges.get(key);
    if (old) {
      if (hop < old.hop) old.hop = hop;
      if (props.documented && !old.documented) {
        old.documented = true;
        old.severity = props.severity;
      }
      for (const m of props.mechanisms ?? []) if (!old.mechanisms.includes(m)) old.mechanisms.push(m);
      return old;
    }
    const e: VEdge = {
      id: key,
      source: s.id,
      target: t.id,
      type,
      documented: props.documented,
      severity: props.severity,
      mechanisms: [...(props.mechanisms ?? [])],
      evidence: props.evidence,
      hop,
      viaEnzyme: props.viaEnzyme,
    };
    edges.set(key, e);
    return e;
  };

  // Hop 1: documented direct pairs among the prescribed drugs.
  a.direct_findings.forEach((d: DirectFinding, i) => {
    const s = touchNode(d.drug_a_name, 0);
    const t = touchNode(d.drug_b_name, 0);
    const sev = normalizeSeverity(d.severity_level);
    const e = touchEdge(s, t, 'INTERACTS_WITH', 1, {
      documented: true,
      severity: sev === 'Unknown' ? undefined : sev,
      mechanisms: d.mechanism_categories ? d.mechanism_categories.split(/;\s*/).filter(Boolean) : [],
      evidence: evidenceLabel(d.evidence_sources),
    });
    findings.push({
      id: `d${i}`,
      key: `d:${pairKey(s.id, t.id)}`,
      kind: 'direct',
      hop: 1,
      nodes: [s.id, t.id],
      edges: [e.id],
      severity: sev,
      documented: true,
      title: `${d.drug_a_name} and ${d.drug_b_name}`,
      summary: `A documented ${sev === 'Unknown' ? '' : sev.toLowerCase() + ' '}interaction, found by a plain pairwise lookup.`,
      endpoints: [d.drug_a_name, d.drug_b_name],
    });
  });

  // Hops 2 and 3: candidate pathways. A step marked as a hypothesis through an enzyme is drawn as
  // drug -> enzyme -> drug with dashed edges, never as a documented interaction.
  a.multi_hop_candidates.forEach((p: CandidatePathway, i) => {
    const pathNodeIds: string[] = [];
    const pathEdgeIds: string[] = [];
    let viaEnzyme: string | undefined;
    let allDocumented = true;
    const sevs: string[] = [];

    const names = p.nodes;
    names.forEach((name, idx) => touchNode(name, idx === 0 || idx === names.length - 1 ? 0 : p.hop_count));
    // anchors must stay at hop 0 even when seen inside a path
    names.forEach((name) => {
      const n = nodes.get(drugNodeId(name)) ?? nodes.get(enzymeNodeId(name));
      if (n && anchorIds.has(n.id)) n.hop = 0;
    });

    pathNodeIds.push((nodes.get(drugNodeId(names[0])) ?? nodes.get(enzymeNodeId(names[0])))!.id);
    for (let k = 0; k < names.length - 1; k++) {
      const s = (nodes.get(drugNodeId(names[k])) ?? nodes.get(enzymeNodeId(names[k])))!;
      const t = (nodes.get(drugNodeId(names[k + 1])) ?? nodes.get(enzymeNodeId(names[k + 1])))!;
      const step = p.steps?.[k];
      const sev = normalizeSeverity(p.edge_severities[k]);
      const mech = (p.edge_mechanisms[k] ?? []).filter(Boolean);
      const evidence = p.edge_sources[k] == null ? undefined : evidenceLabel(p.edge_sources[k]);
      const viaName = step?.viaEnzyme;
      const hypothetical = step?.documented === false || (!!viaName && step?.documented !== true);
      if (viaName && hypothetical) {
        const enz = touchNode(viaName, p.hop_count);
        enz.kind = 'enzyme';
        viaEnzyme = viaName.toUpperCase();
        allDocumented = false;
        // The data only says the two drugs share this enzyme, so both links get the same neutral type.
        const linkType: EdgeType = step?.edgeType ?? 'SUBSTRATE_OF';
        const e1 = touchEdge(s, enz, linkType, p.hop_count, { documented: false, mechanisms: mech, evidence, viaEnzyme });
        const e2 = touchEdge(enz, t, linkType, p.hop_count, { documented: false, mechanisms: mech, evidence, viaEnzyme });
        pathEdgeIds.push(e1.id, e2.id);
        pathNodeIds.push(enz.id, t.id);
      } else {
        const touchesEnzyme = s.kind === 'enzyme' || t.kind === 'enzyme';
        const type: EdgeType = step?.edgeType ?? (touchesEnzyme ? 'SUBSTRATE_OF' : 'INTERACTS_WITH');
        const documented = step?.documented ?? !touchesEnzyme;
        if (!documented) allDocumented = false;
        const e = touchEdge(s, t, type, p.hop_count, {
          documented,
          severity: type === 'INTERACTS_WITH' && sev !== 'Unknown' ? sev : undefined,
          mechanisms: mech,
          evidence,
        });
        pathEdgeIds.push(e.id);
        pathNodeIds.push(t.id);
      }
      sevs.push(p.edge_severities[k]);
    }

    const kind = allDocumented ? 'pathway' : 'hypothesis';
    const sev = worst(sevs);
    const first = names[0];
    const last = names[names.length - 1];
    const through = p.bridge_drugs.length ? p.bridge_drugs.join(' and ') : viaEnzyme ?? 'an intermediate';
    findings.push({
      id: `p${i}`,
      key: `p:${canonicalPath(pathNodeIds)}`,
      kind,
      hop: p.hop_count,
      nodes: pathNodeIds,
      edges: pathEdgeIds,
      severity: sev,
      documented: allDocumented,
      viaEnzyme,
      title: names.join(' to '),
      summary: allDocumented
        ? `${first} and ${last} have no documented pair, but both link to ${through}.`
        : `Hypothesis through ${viaEnzyme ?? 'a shared enzyme'}: ${first} and ${last} share a metabolic route. Not a documented interaction.`,
      endpoints: [first, last],
    });
  });

  // Hypotheses from the server's own list: two drugs with no documented pair that meet at an enzyme, a
  // transporter or a shared effect. Drawn dashed, labelled as a hypothesis, never as a documented interaction.
  (a.enzyme_hypotheses ?? []).forEach((h: EnzymeHypothesis, i) => {
    const s = touchNode(h.perpetrator_name, 0);
    const t = touchNode(h.victim_name, 0);
    const viaId = h.via.kind === 'enzyme' ? enzymeNodeId(h.via.name) : `${h.via.kind}:${h.via.name}`;
    let via = nodes.get(viaId);
    if (!via) {
      via = { id: viaId, kind: h.via.kind, label: h.via.kind === 'effect' ? h.via.name : h.via.name.toUpperCase(), hop: 2, anchor: false };
      nodes.set(viaId, via);
    }
    const mech = [h.explanation, h.strength ? `Strength: ${h.strength}` : '', h.victim_is_prodrug ? 'The victim drug is a prodrug: it needs this route to become active.' : ''].filter(Boolean);
    const first = touchEdge(s, via, h.edgeType, 2, { documented: false, mechanisms: mech, viaEnzyme: h.via.name });
    const second = touchEdge(via, t, h.via.kind === 'effect' ? h.edgeType : 'SUBSTRATE_OF', 2, { documented: false, mechanisms: mech, viaEnzyme: h.via.name });
    const ids = [s.id, via.id, t.id];
    findings.push({
      id: `h${i}`,
      key: `h:${h.pathway_id ?? canonicalPath(ids)}`,
      kind: 'hypothesis',
      hop: 2,
      nodes: ids,
      edges: [first.id, second.id],
      severity: 'Unknown',
      documented: false,
      viaEnzyme: h.via.name,
      title: `${h.perpetrator_name} to ${h.victim_name}`,
      summary: h.explanation,
      endpoints: [h.perpetrator_name, h.victim_name],
    });
  });

  const all = [...nodes.values()];
  return {
    nodes: all,
    edges: [...edges.values()],
    findings,
    anchors: [...anchorIds],
    maxHop: Math.max(1, ...findings.map((f) => f.hop)),
  };
}

function canonicalPath(ids: string[]): string {
  const fwd = ids.join('>');
  const bwd = [...ids].reverse().join('>');
  return fwd < bwd ? fwd : bwd;
}

/** Builds a free-exploration model from a neighbourhood response. */
export function buildNeighborhoodModel(r: NeighborhoodResponse): GraphModel {
  const centers = new Set(r.centers);
  const nodes: VNode[] = r.nodes.map((n: GraphNode) => ({
    id: n.id,
    kind: n.kind,
    label: n.label,
    therapeuticClass: n.therapeuticClass,
    hop: centers.has(n.id) ? 0 : n.hop,
    anchor: centers.has(n.id) || n.hop === 0,
    drugId: n.id.startsWith('drug:') ? Number(n.id.slice(5)) || undefined : undefined,
  }));
  const hopOf = new Map(nodes.map((n) => [n.id, n.hop]));
  const edges: VEdge[] = r.edges
    .filter((e: GraphEdge) => hopOf.has(e.source) && hopOf.has(e.target))
    .map((e: GraphEdge) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      type: e.type,
      documented: e.documented,
      severity: e.severity,
      mechanisms: e.mechanisms ?? [],
      evidence: e.evidence,
      hop: Math.max(1, hopOf.get(e.source)!, hopOf.get(e.target)!),
      ...(e.betweenCenters ? { betweenCenters: true } : {}),
    }));
  return {
    nodes,
    edges,
    findings: [],
    anchors: nodes.filter((n) => n.anchor).map((n) => n.id),
    maxHop: Math.max(1, ...nodes.map((n) => n.hop)),
  };
}

export const ALL_SEVERITIES = new Set<Severity>(['Major', 'Moderate', 'Minor']);

export const DEFAULT_FILTERS: ViewFilters = { severities: ALL_SEVERITIES, showDocumented: true, showHypotheses: true, showUnrated: true };

/** The nodes and edges to draw for a hop, a mode and a set of filters. */
export function visibleView(
  model: GraphModel,
  hop: number,
  mode: ViewMode,
  filters: ViewFilters = DEFAULT_FILTERS
): { nodes: VNode[]; edges: VEdge[] } {
  const anchors = new Set(model.anchors);
  let edges: VEdge[];
  if (mode === 'pairwise') {
    // A classic pairwise lookup only sees documented interactions between two prescribed drugs.
    edges = model.edges.filter((e) => e.type === 'INTERACTS_WITH' && e.documented && e.hop === 1 && anchors.has(e.source) && anchors.has(e.target));
  } else {
    edges = model.edges.filter((e) => e.hop <= hop).filter((e) => {
      if (e.documented && !filters.showDocumented) return false;
      if (!e.documented && !filters.showHypotheses) return false;
      if (e.type === 'INTERACTS_WITH' && e.documented) {
        if (e.severity ? !filters.severities.has(e.severity) : !filters.showUnrated) return false;
      }
      return true;
    });
  }
  const used = new Set<string>();
  edges.forEach((e) => {
    used.add(e.source);
    used.add(e.target);
  });
  const nodes = model.nodes.filter((n) => n.anchor || used.has(n.id));
  return { nodes, edges };
}

export interface HopCounts {
  /** findings first appearing at each hop */
  perHop: Record<1 | 2 | 3, number>;
  /** nodes added at each hop (hop 1 includes the prescribed drugs) */
  nodesPerHop: Record<1 | 2 | 3, number>;
  pairwise: number;
  graph: number;
  hidden: number;
  hypotheses: number;
}

export function countModel(model: GraphModel): HopCounts {
  const perHop: Record<1 | 2 | 3, number> = { 1: 0, 2: 0, 3: 0 };
  let hypotheses = 0;
  for (const f of model.findings) {
    const h = Math.min(3, Math.max(1, f.hop)) as 1 | 2 | 3;
    perHop[h]++;
    if (f.kind === 'hypothesis') hypotheses++;
  }
  const nodesPerHop: Record<1 | 2 | 3, number> = { 1: 0, 2: 0, 3: 0 };
  for (const n of model.nodes) {
    const h = Math.min(3, Math.max(1, n.hop)) as 1 | 2 | 3;
    nodesPerHop[h]++;
  }
  return {
    perHop,
    nodesPerHop,
    pairwise: perHop[1],
    graph: model.findings.length,
    hidden: model.findings.length - perHop[1],
    hypotheses,
  };
}

/** Whether the evidence and severity filters let a finding through (hop and mode are decided elsewhere). */
export function findingPasses(f: Finding, filters: ViewFilters = DEFAULT_FILTERS): boolean {
  if (f.kind === 'hypothesis') return filters.showHypotheses; // a hypothesis has no severity, so severity filters never apply
  if (!filters.showDocumented) return false;
  if (f.severity === 'Unknown') return filters.showUnrated;
  return filters.severities.has(f.severity);
}

/** Findings visible at a hop (the list that goes with the picture). */
export function findingsAtHop(model: GraphModel, hop: number, mode: ViewMode, filters: ViewFilters = DEFAULT_FILTERS): Finding[] {
  return model.findings.filter((f) => {
    if (mode === 'pairwise') return f.kind === 'direct';
    return f.hop <= hop && findingPasses(f, filters);
  });
}

export type SeverityBucket = Severity | 'Unrated';

/**
 * How many findings each severity chip stands for at this hop and mode. Counts ignore the severity filter itself
 * (so a chip that is off still shows what switching it on would add) but respect the evidence filters.
 */
export function severityCounts(model: GraphModel, hop: number, mode: ViewMode, filters: ViewFilters = DEFAULT_FILTERS): Record<SeverityBucket, number> {
  const out: Record<SeverityBucket, number> = { Major: 0, Moderate: 0, Minor: 0, Unrated: 0 };
  const open: ViewFilters = { ...filters, severities: ALL_SEVERITIES, showUnrated: true };
  for (const f of findingsAtHop(model, hop, mode, open)) {
    if (f.kind === 'hypothesis') continue;
    out[f.severity === 'Unknown' ? 'Unrated' : f.severity]++;
  }
  return out;
}

/** Documented findings and hypotheses at this hop and mode, ignoring the evidence filters themselves, for the evidence chips. */
export function evidenceCounts(model: GraphModel, hop: number, mode: ViewMode, filters: ViewFilters = DEFAULT_FILTERS): { documented: number; hypotheses: number } {
  const open: ViewFilters = { ...filters, showDocumented: true, showHypotheses: true };
  const list = findingsAtHop(model, hop, mode, open);
  return { documented: list.filter((f) => f.kind !== 'hypothesis').length, hypotheses: list.filter((f) => f.kind === 'hypothesis').length };
}

export interface FindingGroup { key: 'direct' | 'one' | 'two' | 'hypothesis'; title: string; findings: Finding[] }

/**
 * The findings list, grouped under plain headers and sorted inside each group: the most severe first, then the
 * names. Empty groups are left out. Group order follows how far from a table lookup a finding is.
 */
export function groupFindings(findings: Finding[]): FindingGroup[] {
  const defs: Array<{ key: FindingGroup['key']; title: string; test: (f: Finding) => boolean }> = [
    { key: 'direct', title: 'Direct pairs', test: (f) => f.kind === 'direct' },
    { key: 'one', title: 'Hidden pathways through 1 other drug', test: (f) => f.kind === 'pathway' && f.hop <= 2 },
    { key: 'two', title: 'Hidden pathways through 2 other drugs', test: (f) => f.kind === 'pathway' && f.hop >= 3 },
    { key: 'hypothesis', title: 'Enzyme hypotheses (not documented)', test: (f) => f.kind === 'hypothesis' },
  ];
  const sorted = (list: Finding[]) => [...list].sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || a.title.localeCompare(b.title));
  return defs.map((d) => ({ key: d.key, title: d.title, findings: sorted(findings.filter(d.test)) })).filter((g) => g.findings.length > 0);
}

export interface HopBreakdown {
  /** Findings first reached at each hop (the "+n" on a tab). */
  direct: number;
  throughOne: number;
  throughTwo: number;
  /** Everything the graph finds, to the depth that was searched. */
  total: number;
  /** What a table lookup finds. */
  lookup: number;
  /** total - lookup */
  hidden: number;
}

/** The numbers the tabs, the caption and the counter all share, so they can never disagree. */
export function hopBreakdown(model: GraphModel, maxHop: number): HopBreakdown {
  const within = model.findings.filter((f) => f.hop <= Math.max(1, maxHop));
  const at = (h: number) => within.filter((f) => Math.min(3, Math.max(1, f.hop)) === h).length;
  const direct = at(1);
  const throughOne = at(2);
  const throughTwo = at(3);
  return { direct, throughOne, throughTwo, total: within.length, lookup: direct, hidden: within.length - direct };
}

/* ---------- before / after ---------- */

export interface AssessmentDiff {
  added: Finding[];
  removed: Finding[];
  addedMajor: number;
  addedEdgeIds: string[];
}

export function diffModels(before: GraphModel | null, after: GraphModel): AssessmentDiff {
  const beforeKeys = new Set((before?.findings ?? []).map((f) => f.key));
  const afterKeys = new Set(after.findings.map((f) => f.key));
  const added = after.findings.filter((f) => !beforeKeys.has(f.key));
  const removed = (before?.findings ?? []).filter((f) => !afterKeys.has(f.key));
  const beforeEdges = new Set((before?.edges ?? []).map((e) => e.id));
  // new links, plus every link of a new finding (a bridge drug that becomes prescribed keeps its edges but gains meaning)
  const addedEdgeIds = [...new Set([...after.edges.filter((e) => !beforeEdges.has(e.id)).map((e) => e.id), ...added.flatMap((f) => f.edges)])];
  return { added, removed, addedMajor: added.filter((f) => f.severity === 'Major').length, addedEdgeIds };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One plain sentence about what a medication change did, for the banner. */
export function describeChange(action: 'add' | 'remove', drug: string, diff: AssessmentDiff): string {
  if (action === 'add') {
    if (diff.added.length === 0) return `Adding ${drug} created no new pathways.`;
    const major = diff.addedMajor ? `${diff.addedMajor} ${diff.addedMajor === 1 ? 'is' : 'are'} Major` : 'none are Major';
    return `Adding ${drug} created ${plural(diff.added.length, 'new pathway')}; ${major}.`;
  }
  if (diff.removed.length === 0) return `Removing ${drug} did not remove any pathways.`;
  return `Removing ${drug} cleared ${plural(diff.removed.length, 'pathway')}.`;
}

export { severityRank };

/**
 * The explorer always loads three steps and hides the ones the tab has not reached, so switching tabs never
 * refetches and the tab counts stay put. Edges between the searched drugs stay visible at every depth.
 */
export function limitToHop(model: GraphModel, hop: number): { nodes: VNode[]; edges: VEdge[] } {
  const nodes = model.nodes.filter((n) => n.hop <= hop);
  const ids = new Set(nodes.map((n) => n.id));
  const edges = model.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  return { nodes, edges };
}
