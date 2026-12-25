/**
 * Plain-language explanation of why a candidate pathway is flagged.
 * It only restates data that came from the databases (edge severities and
 * mechanism categories) and always labels the result a hypothesis.
 */

export interface PathwayLike {
  nodes: string[];
  edge_severities: string[];
  edge_mechanisms: string[][];
  edge_sources: string[];
  bridge_drugs: string[];
  hop_count: number;
}

export interface EdgeExplanation {
  from: string;
  to: string;
  severity: string;
  mechanisms: string[];
  source: string;
  sentence: string;
}

export interface PathwayExplanation {
  headline: string;
  edges: EdgeExplanation[];
  caveat: string;
}

export function explainPathway(p: PathwayLike): PathwayExplanation {
  const edges: EdgeExplanation[] = p.nodes.slice(0, -1).map((from, i) => {
    const to = p.nodes[i + 1];
    const severity = p.edge_severities[i] ?? 'Unknown';
    const mechanisms = (p.edge_mechanisms[i] ?? []).filter(Boolean);
    const source = p.edge_sources[i] ?? 'unknown source';
    const how = mechanisms.length ? ` Recorded mechanism: ${mechanisms.join('; ')}.` : '';
    return {
      from,
      to,
      severity,
      mechanisms,
      source,
      sentence: `${from} and ${to} have a documented ${severity} interaction (${source}).${how}`,
    };
  });

  const first = p.nodes[0];
  const last = p.nodes[p.nodes.length - 1];
  const bridges = p.bridge_drugs.join(' and ');
  const headline =
    `${first} and ${last} have no documented direct interaction in the data, ` +
    `but both interact with ${bridges}. The chain is ${p.hop_count} hops long.`;

  return {
    headline,
    edges,
    caveat:
      'A pathway is a hypothesis for a clinician to review. The data does not show that these end-point drugs interact with each other.',
  };
}
