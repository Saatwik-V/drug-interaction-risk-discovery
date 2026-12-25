/**
 * In-memory copy of the demo graph, loaded by PARSING database/neo4j/02_import.cypher
 * (so the fake can never drift from the seed file), plus the handful of graph
 * operations the app's Cypher queries perform.
 *
 * TEST SUPPORT ONLY. This is NOT a Cypher engine: fake-server.ts recognises the
 * app's specific queries by their text and calls these functions. Whether the
 * Cypher itself is correct is checked in CI against a real Neo4j container.
 */
import { readFileSync } from 'fs';
import path from 'path';

export interface DrugNode { drug_id?: number; canonical_name: string; pubchem_cid?: string; drug_type?: string; therapeutic_class?: string }
export interface Edge { id: number; a: string; b: string; pair_id?: number; severity_level: string; mechanism_categories: string[]; evidence_sources: string }

export class GraphStore {
  nodes = new Map<string, DrugNode & { _id: number }>(); // key = canonical_name
  edges: Edge[] = [];
  private nextId = 1;

  static fromSeedFile(root = process.cwd()): GraphStore {
    const text = readFileSync(path.join(root, 'database/neo4j/02_import.cypher'), 'utf8')
      .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    const g = new GraphStore();
    const byId = new Map<number, string>();
    for (const m of text.matchAll(/\{id:\s*(\d+),\s*name:\s*"([^"]+)",\s*pubchem:\s*"([^"]*)",\s*type:\s*"([^"]*)",\s*class:\s*"([^"]*)"\}/g)) {
      const [, id, name, pubchem, type, cls] = m;
      byId.set(Number(id), name);
      g.nodes.set(name, { _id: g.nextId++, drug_id: Number(id), canonical_name: name, pubchem_cid: pubchem, drug_type: type, therapeutic_class: cls });
    }
    for (const m of text.matchAll(/id_a:\s*(\d+),\s*id_b:\s*(\d+),\s*pair_id:\s*(\d+),\s*severity:\s*"([^"]+)",\s*mechanisms:\s*\[([^\]]*)\],\s*source:\s*"([^"]+)"/g)) {
      const [, ia, ib, pair, sev, mech, src] = m;
      g.edges.push({
        id: g.nextId++, a: byId.get(Number(ia))!, b: byId.get(Number(ib))!, pair_id: Number(pair),
        severity_level: sev, mechanism_categories: [...mech.matchAll(/"([^"]+)"/g)].map((x) => x[1]), evidence_sources: src,
      });
    }
    if (g.nodes.size === 0 || g.edges.length === 0) throw new Error('fake-neo4j: could not parse database/neo4j/02_import.cypher');
    return g;
  }

  findEdge(x: string, y: string): Edge | undefined {
    return this.edges.find((e) => (e.a === x && e.b === y) || (e.a === y && e.b === x));
  }

  neighbours(name: string): Array<{ edge: Edge; other: string }> {
    return this.edges
      .filter((e) => e.a === name || e.b === name)
      .map((e) => ({ edge: e, other: e.a === name ? e.b : e.a }));
  }

  /** Simple paths with min..max edges between members of `ids`, mirroring the app's Cypher (d1.drug_id < d2.drug_id, LIMIT 50). */
  candidatePaths(ids: number[], min: number, max: number) {
    const wanted = new Set(ids);
    const out: Array<{ nodes: string[]; edges: Edge[] }> = [];
    for (const start of this.nodes.values()) {
      if (start.drug_id === undefined || !wanted.has(start.drug_id)) continue;
      const walk = (nodes: string[], edges: Edge[]) => {
        if (edges.length >= min) {
          const end = this.nodes.get(nodes[nodes.length - 1])!;
          if (end.drug_id !== undefined && wanted.has(end.drug_id) && start.drug_id! < end.drug_id) out.push({ nodes: [...nodes], edges: [...edges] });
        }
        if (edges.length === max) return;
        for (const { edge, other } of this.neighbours(nodes[nodes.length - 1])) {
          if (!nodes.includes(other)) walk([...nodes, other], [...edges, edge]);
        }
      };
      walk([start.canonical_name], []);
    }
    const idOf = (n: string) => this.nodes.get(n)!.drug_id!;
    out.sort((p, q) =>
      p.edges.length - q.edges.length ||
      idOf(p.nodes[0]) - idOf(q.nodes[0]) ||
      idOf(p.nodes[p.nodes.length - 1]) - idOf(q.nodes[q.nodes.length - 1]) ||
      p.nodes.join().localeCompare(q.nodes.join()));
    return out.slice(0, 50);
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
