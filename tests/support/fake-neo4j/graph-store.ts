/**
 * In-memory copy of the demo graph, built from the curated dataset (data/curated/*.json, the same source the
 * seed files are generated from, so the fake can never drift from the seed), plus the handful of graph
 * operations the app's Cypher queries perform.
 *
 * TEST SUPPORT ONLY. This is NOT a Cypher engine: fake-server.ts recognises the app's specific queries by
 * their text and calls these functions; chains, hypotheses and neighbourhoods are answered by the pure
 * TypeScript ReferenceGraph (lib/curated/reference-graph.ts). Whether the Cypher itself is correct is checked
 * in CI against a real Neo4j container.
 */
import { loadDataset, type Dataset, type CuratedInteraction } from '../../../lib/curated/dataset';
import { ReferenceGraph } from '../../../lib/curated/reference-graph';

export interface DrugNode { drug_id?: number; canonical_name: string; pubchem_cid?: string; drug_type?: string; therapeutic_class?: string }
export interface Edge { id: number; a: string; b: string; pair_id?: number; severity_level: string; mechanism_categories: string[]; evidence_sources: string; note?: string }

export class GraphStore {
  nodes = new Map<string, DrugNode & { _id: number }>(); // key = canonical_name
  edges: Edge[] = [];
  dataset: Dataset = loadDataset();
  private nextId = 1;

  /** `root` is accepted for backwards compatibility with callers that passed the repository root. */
  static fromSeedFile(_root = process.cwd()): GraphStore {
    const g = new GraphStore();
    g.reset();
    return g;
  }

  /** Back to exactly what the seed files load (the app's wipe statement during a reseed). */
  reset() {
    this.nodes = new Map();
    this.edges = [];
    this.nextId = 1;
    const d = this.dataset;
    for (const x of d.drugs) {
      this.nodes.set(x.name, {
        _id: this.nextId++, drug_id: x.id, canonical_name: x.name, pubchem_cid: x.pubchemCid, drug_type: x.type, therapeutic_class: x.class,
      });
    }
    const nameOf = new Map(d.drugs.map((x) => [x.id, x.name]));
    for (const p of d.interactions) {
      this.edges.push({
        id: this.nextId++, a: nameOf.get(p.drugA)!, b: nameOf.get(p.drugB)!, pair_id: p.pairId,
        severity_level: p.severity, mechanism_categories: [...p.mechanisms], evidence_sources: p.source, note: p.note,
      });
    }
  }

  /** A fresh reference traversal over the CURRENT edges (so graph edits made through the app are visible to it). */
  reference(): ReferenceGraph {
    const idOf = new Map<string, number>();
    for (const n of this.nodes.values()) if (n.drug_id !== undefined) idOf.set(n.canonical_name, n.drug_id);
    const interactions: CuratedInteraction[] = [];
    for (const e of this.edges) {
      const x = idOf.get(e.a), y = idOf.get(e.b);
      if (x === undefined || y === undefined) continue;
      const [lo, hi] = x < y ? [x, y] : [y, x];
      interactions.push({
        pairId: e.pair_id ?? 900000 + e.id, drugA: lo, drugB: hi, drugAName: lo === x ? e.a : e.b, drugBName: lo === x ? e.b : e.a,
        severity: e.severity_level as CuratedInteraction['severity'], mechanisms: e.mechanism_categories, note: e.note ?? '', source: e.evidence_sources,
      });
    }
    return new ReferenceGraph({ ...this.dataset, interactions });
  }

  counts() {
    const roles = this.dataset.roles.filter((r) => r.role !== 'PROLONGS_QT').length;
    return { drugs: this.nodes.size, edges: this.edges.length, targets: this.dataset.targets.filter((t) => t.kind !== 'effect').length, roles };
  }

  findEdge(x: string, y: string): Edge | undefined {
    return this.edges.find((e) => (e.a === x && e.b === y) || (e.a === y && e.b === x));
  }

  neighbours(name: string): Array<{ edge: Edge; other: string }> {
    return this.edges
      .filter((e) => e.a === name || e.b === name)
      .map((e) => ({ edge: e, other: e.a === name ? e.b : e.a }));
  }

  degree(): Array<{ drug: string; degreeCentrality: number }> {
    return [...this.nodes.keys()]
      .map((drug) => ({ drug, degreeCentrality: this.edges.filter((e) => e.a === drug || e.b === drug).length }))
      .filter((d) => d.degreeCentrality > 0)
      .sort((x, y) => y.degreeCentrality - x.degreeCentrality || x.drug.localeCompare(y.drug))
      .slice(0, 5);
  }

  mergeEdge(a: string, b: string, severity: string, mechanism: string): Edge {
    for (const n of [a, b]) if (!this.nodes.has(n)) this.nodes.set(n, { _id: this.nextId++, canonical_name: n });
    const existing = this.findEdge(a, b);
    if (existing) {
      existing.severity_level = severity;
      existing.mechanism_categories = [mechanism];
      return existing;
    }
    const e: Edge = { id: this.nextId++, a, b, severity_level: severity, mechanism_categories: [mechanism], evidence_sources: 'DBMSStudioDemo' };
    this.edges.push(e);
    return e;
  }

  deleteEdge(a: string, b: string): number {
    const e = this.findEdge(a, b);
    if (!e) return 0;
    this.edges = this.edges.filter((x) => x !== e);
    return 1;
  }
}
