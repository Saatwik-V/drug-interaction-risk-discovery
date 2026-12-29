/**
 * The interaction search that the landing site runs in the browser, over the real DDInter subset the live app serves.
 * The rule is the one in lib/curated/reference-graph.ts and the app's Cypher: a chain is a simple path of 2 or 3
 * records, every drug on it from the same medicine list, every record Major or Moderate, between two drugs that have
 * no Major or Moderate record of their own. The live app runs that rule in Neo4j; tests compare this copy with the
 * story patient's reference counts so the two cannot drift.
 */
export type Severity = 'Major' | 'Moderate' | 'Minor' | 'Unknown';

export interface Drug {
  id: number;
  name: string;
  ddinterName: string;
  class: string;
}

export interface DrugData {
  drugs: Drug[];
  byId: Map<number, Drug>;
  byName: Map<string, Drug>;
  /** `${low}-${high}` to severity */
  pair: Map<string, Severity>;
  pairCount: number;
}

export interface Chain {
  /** drug ids from one end to the other */
  path: number[];
  /** severity of each record along the path */
  edges: Severity[];
  hops: number;
  majors: number;
}

export const pairKey = (a: number, b: number): string => (a < b ? `${a}-${b}` : `${b}-${a}`);
export const isSignificant = (s: Severity | undefined): boolean => s === 'Major' || s === 'Moderate';

export function buildData(drugs: Array<{ id: number; name: string; ddinterName: string; class: string }>, pairs: Array<[number, number, Severity, string]>): DrugData {
  const byId = new Map<number, Drug>();
  const byName = new Map<string, Drug>();
  for (const d of drugs) {
    byId.set(d.id, d);
    byName.set(d.name.toLowerCase(), d);
    byName.set(d.ddinterName.toLowerCase(), d);
  }
  const pair = new Map<string, Severity>();
  for (const [a, b, severity] of pairs) pair.set(pairKey(a, b), severity);
  return { drugs, byId, byName, pair, pairCount: pairs.length };
}

export function record(data: DrugData, a: number, b: number): Severity | undefined {
  return data.pair.get(pairKey(a, b));
}

/** Every record among the listed drugs, in list order. */
export function recordsAmong(data: DrugData, ids: number[]): Array<{ a: number; b: number; severity: Severity }> {
  const out: Array<{ a: number; b: number; severity: Severity }> = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const severity = record(data, ids[i]!, ids[j]!);
      if (severity) out.push({ a: ids[i]!, b: ids[j]!, severity });
    }
  }
  return out;
}

/**
 * The chains among a medicine list. `maxHops` is 2 or 3. Ordered by hops, then most Major records first, then list order.
 * With `between` set, only chains whose two ends are exactly that pair (in either order) are returned.
 */
export function findChains(data: DrugData, ids: number[], maxHops: 2 | 3 = 3, between?: [number, number]): Chain[] {
  const order = new Map(ids.map((id, i) => [id, i]));
  const chains: Chain[] = [];
  const walk = (path: number[], edges: Severity[]) => {
    const start = path[0]!;
    const last = path[path.length - 1]!;
    if (path.length >= 3 && order.get(start)! < order.get(last)! && !isSignificant(record(data, start, last))) {
      const ok = !between || (start === between[0] && last === between[1]) || (start === between[1] && last === between[0]);
      if (ok) chains.push({ path, edges, hops: path.length - 1, majors: edges.filter((e) => e === 'Major').length });
    }
    if (path.length - 1 === maxHops) return;
    for (const next of ids) {
      if (path.includes(next)) continue;
      const s = record(data, last, next);
      if (isSignificant(s)) walk([...path, next], [...edges, s!]);
    }
  };
  for (const id of ids) walk([id], []);
  return chains.sort((x, y) => x.hops - y.hops || y.majors - x.majors || x.path.join().localeCompare(y.path.join()));
}

export function searchDrugs(data: DrugData, q: string, limit = 8, exclude: number[] = []): Drug[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  const starts: Drug[] = [];
  const contains: Drug[] = [];
  for (const d of data.drugs) {
    if (exclude.includes(d.id)) continue;
    const n = d.name.toLowerCase();
    const w = d.ddinterName.toLowerCase();
    if (n.startsWith(needle) || w.startsWith(needle)) starts.push(d);
    else if (n.includes(needle) || w.includes(needle)) contains.push(d);
  }
  return [...starts, ...contains].slice(0, limit);
}

export const titleCase = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
