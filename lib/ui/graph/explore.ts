/**
 * Plain-language summary of a neighbourhood response, for the explorer: tab counts and the honest sentence under
 * the graph. Pure and unit tested (tests/unit-ts/explore-summary.test.ts). Every number comes from the API's own
 * hopSummary and centerSummary, never from the nodes that happen to be on screen, so it cannot change when a tab is
 * selected. Against a server older than those fields it falls back to counting nodes and says less.
 */
import type { NeighborhoodResponse, SeverityFilterValue } from '@/lib/contracts/v2';

export const SHOW_MORE_STEP = 12;
export const SHOW_MORE_MAX = 48;

export interface TabCount { hop: 1 | 2 | 3; /** drugs first shown at this step */ added: number; /** drugs on screen up to and including this step, searched drugs included */ total: number }

export interface ExploreSummary {
  tabs: TabCount[];
  /** Sentences, in order: what is shown of how much, what the severity filter hides, what the step adds. */
  lines: string[];
  /** The first sentence alone (the one the "Show more" button sits next to). */
  headline: string;
  canShowMore: boolean;
  nextPerCenter: number;
  /** True when every drug's direct interactions are shown (nothing left for Show more to add). */
  complete: boolean;
  atMax: boolean;
  betweenCenters: number;
}

const ORDER: SeverityFilterValue[] = ['Major', 'Moderate', 'Minor', 'Unrated'];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const lower = (s: string) => (s === 'Unrated' ? 'unrated' : s);

function joinOr(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
}

export function summarizeNeighborhood(data: NeighborhoodResponse, viewHop: number, severities: SeverityFilterValue[], perCenter: number): ExploreSummary {
  const centres = data.nodes.filter((n) => n.hop === 0).length;
  const fromNodes = (hop: number) => data.nodes.filter((n) => n.kind === 'drug' && n.hop === hop).length;
  const added = [1, 2, 3].map((h) => data.hopSummary?.find((x) => x.hop === h)?.shown ?? fromNodes(h));
  const tabs: TabCount[] = [1, 2, 3].map((h, i) => ({
    hop: h as 1 | 2 | 3,
    added: added[i],
    total: centres + added.slice(0, h).reduce((a, b) => a + b, 0),
  }));
  const betweenCenters = data.edges.filter((e) => e.betweenCenters).length;

  const lines: string[] = [];
  const cs = data.centerSummary;
  // "54 Major or Moderate direct interactions" when the filter hides some, plain "direct interactions" when it hides none.
  const kind = severities.length >= ORDER.length ? 'direct interactions' : `${joinOr(severities.map(lower).map((x) => x[0].toUpperCase() + x.slice(1)))} direct interactions`;
  let headline = '';
  let complete = true;
  if (cs && cs.length) {
    const cut = cs.filter((c) => c.shown < c.available);
    complete = cut.length === 0;
    if (cs.length === 1) {
      const c = cs[0];
      headline = c.available === 0
        ? `${c.label} has no ${kind} in this dataset.`
        : c.shown < c.available
          ? `Showing the ${c.shown} most severe of ${c.available} ${kind} of ${c.label}.`
          : `Showing all ${c.available} ${kind} of ${c.label}.`;
    } else {
      const parts = cs.map((c) => `${c.label} ${c.shown} of ${c.available}`);
      headline = complete
        ? `Showing every direct interaction of ${parts.length} drugs: ${parts.join(', ')}.`
        : `Showing the most severe direct interactions of each drug: ${parts.join(', ')}.`;
    }
    lines.push(headline);
    const hiddenBuckets = ORDER.filter((s) => !severities.includes(s));
    const hidden = cs.reduce((n, c) => n + hiddenBuckets.reduce((m, s) => m + c.bySeverity[s], 0), 0);
    if (hidden > 0) {
      const rated = hiddenBuckets.filter((x) => x !== 'Unrated' && cs.some((c) => c.bySeverity[x] > 0)).map(lower);
      const unrated = hiddenBuckets.includes('Unrated') && cs.some((c) => c.bySeverity.Unrated > 0);
      const how = [rated.length ? `are rated ${joinOr(rated)}` : '', unrated ? 'have no severity rating' : ''].filter(Boolean).join(' or ');
      lines.push(`${plural(hidden, 'more interaction')} ${how} and ${hidden === 1 ? 'is' : 'are'} hidden by the severity filter.`);
    }
  } else {
    headline = `Showing ${plural(data.nodes.length, 'drug or enzyme', 'drugs and enzymes')} and ${plural(data.edges.length, 'link')}.`;
    lines.push(headline);
  }
  if (betweenCenters > 0) lines.push(`${plural(betweenCenters, 'documented interaction is', 'documented interactions are')} between the drugs you searched (outlined and labelled).`);
  if (viewHop === 2) lines.push(`One step out adds ${plural(tabs[1].added, 'drug')}: at most 3 for each drug already shown.`);
  if (viewHop >= 3) lines.push(`Two steps out add ${tabs[1].added} and ${plural(tabs[2].added, 'drug')}: at most 3, then 2, for each drug already shown.`);
  if (data.ceilingReached && viewHop >= 2) lines.push(`The picture stops at ${data.nodeCeiling ?? 80} drugs, so a later step may be cut short.`);

  const atMax = perCenter >= SHOW_MORE_MAX;
  const nextPerCenter = Math.min(SHOW_MORE_MAX, perCenter + SHOW_MORE_STEP);
  return { tabs, lines, headline, canShowMore: !complete && !atMax, nextPerCenter, complete, atMax, betweenCenters };
}

/** The severity filter as the API wants it: "major,moderate". */
export function severityQuery(values: SeverityFilterValue[]): string {
  return ORDER.filter((s) => values.includes(s)).map((s) => s.toLowerCase()).join(',');
}
