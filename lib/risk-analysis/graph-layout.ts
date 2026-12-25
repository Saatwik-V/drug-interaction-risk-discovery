/**
 * Pure layout and edge-building helpers for the patient risk graph
 * (components/risk/RiskGraph.tsx). No React and no database access, so they are
 * unit tested in tests/unit-ts/graph-layout.test.ts.
 */
import { pathSeverity, severityRank } from './severity';

export interface DirectFindingLike {
  drug_a_name: string;
  drug_b_name: string;
  severity_level: string;
}
export interface PathwayFindingLike {
  nodes: string[];
  edge_severities: string[];
  bridge_drugs: string[];
}

export interface LayoutNode {
  id: string;
  name: string;
  x: number;
  y: number;
  kind: 'prescribed' | 'bridge';
}
export interface LayoutEdge {
  key: string;
  a: string;
  b: string;
  severity: string;
  /** true when a documented direct interaction exists between a and b */
  direct: boolean;
}

export function edgeKey(a: string, b: string): string {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? `${x}|${y}` : `${y}|${x}`;
}

/** One edge per drug pair. If a pair appears both as a direct finding and inside a pathway, direct wins. */
export function buildEdges(direct: DirectFindingLike[], pathways: PathwayFindingLike[]): LayoutEdge[] {
  const map = new Map<string, LayoutEdge>();
  for (const p of pathways) {
    for (let i = 0; i < p.nodes.length - 1; i++) {
      const key = edgeKey(p.nodes[i], p.nodes[i + 1]);
      const sev = p.edge_severities[i] ?? 'Unknown';
      const old = map.get(key);
      if (!old || (!old.direct && severityRank(sev) > severityRank(old.severity))) {
        map.set(key, { key, a: p.nodes[i], b: p.nodes[i + 1], severity: sev, direct: false });
      }
    }
  }
  for (const d of direct) {
    const key = edgeKey(d.drug_a_name, d.drug_b_name);
    map.set(key, { key, a: d.drug_a_name, b: d.drug_b_name, severity: d.severity_level, direct: true });
  }
  return [...map.values()];
}

export interface LayoutOptions {
  width: number;
  height: number;
}

/**
 * Prescribed drugs sit on an ellipse. Drugs that only appear inside pathways
 * (bridges) sit between the prescribed drugs they connect, pulled toward the middle.
 * Deterministic: the same input always gives the same picture.
 */
export function layoutNodes(
  prescribed: string[],
  pathways: PathwayFindingLike[],
  { width, height }: LayoutOptions
): LayoutNode[] {
  const cx = width / 2;
  const cy = height / 2;
  const rx = width * 0.36;
  const ry = height * 0.36;
  const uniq = [...new Set(prescribed)];
  const nodes: LayoutNode[] = uniq.map((name, i) => {
    const angle = -Math.PI / 2 + (i / Math.max(uniq.length, 1)) * Math.PI * 2;
    return { id: name.toLowerCase(), name, x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle), kind: 'prescribed' };
  });
  const have = new Set(nodes.map((n) => n.id));
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const bridges = new Map<string, { name: string; anchors: Set<string> }>();
  for (const p of pathways) {
    p.nodes.forEach((name, i) => {
      const id = name.toLowerCase();
      if (have.has(id)) return;
      const entry = bridges.get(id) ?? { name, anchors: new Set<string>() };
      for (const j of [i - 1, i + 1]) {
        const neighbour = p.nodes[j];
        if (neighbour && have.has(neighbour.toLowerCase())) entry.anchors.add(neighbour.toLowerCase());
      }
      // Bridges next to other bridges borrow the end points of the path.
      if (entry.anchors.size === 0) {
        for (const end of [p.nodes[0], p.nodes[p.nodes.length - 1]]) {
          if (have.has(end.toLowerCase())) entry.anchors.add(end.toLowerCase());
        }
      }
      bridges.set(id, entry);
    });
  }

  let index = 0;
  for (const [id, { name, anchors }] of bridges) {
    let ax = cx;
    let ay = cy;
    if (anchors.size > 0) {
      ax = 0;
      ay = 0;
      for (const a of anchors) {
        ax += byId.get(a)!.x;
        ay += byId.get(a)!.y;
      }
      ax /= anchors.size;
      ay /= anchors.size;
    }
    // Pull toward the centre and fan out so two bridges never sit on one spot.
    const angle = index * 2.399963; // golden angle
    const spread = 30 + (index % 3) * 10;
    nodes.push({
      id,
      name,
      x: cx + (ax - cx) * 0.45 + spread * Math.cos(angle),
      y: cy + (ay - cy) * 0.45 + spread * Math.sin(angle),
      kind: 'bridge',
    });
    index++;
  }
  return nodes;
}

export type FindingRef = { type: 'direct'; index: number } | { type: 'path'; index: number };

export function findingId(ref: FindingRef): string {
  return `${ref.type === 'direct' ? 'd' : 'p'}${ref.index}`;
}

/** Edge keys and node ids that make up one finding (used to highlight it). */
export function findingMembers(
  ref: FindingRef,
  direct: DirectFindingLike[],
  pathways: PathwayFindingLike[]
): { edgeKeys: Set<string>; nodeIds: Set<string> } {
  if (ref.type === 'direct') {
    const d = direct[ref.index];
    return {
      edgeKeys: new Set([edgeKey(d.drug_a_name, d.drug_b_name)]),
      nodeIds: new Set([d.drug_a_name.toLowerCase(), d.drug_b_name.toLowerCase()]),
    };
  }
  const p = pathways[ref.index];
  const edgeKeys = new Set<string>();
  for (let i = 0; i < p.nodes.length - 1; i++) edgeKeys.add(edgeKey(p.nodes[i], p.nodes[i + 1]));
  return { edgeKeys, nodeIds: new Set(p.nodes.map((n) => n.toLowerCase())) };
}

export function worstOfPath(p: Pick<PathwayFindingLike, 'edge_severities'>): string {
  return pathSeverity(p.edge_severities);
}
