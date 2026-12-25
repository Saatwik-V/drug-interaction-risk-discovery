/**
 * Pure helpers for ranking and explaining severities. No database access, so
 * they are cheap to unit test (tests/unit-ts/risk-analysis.test.ts).
 */

export type Severity = 'Major' | 'Moderate' | 'Minor' | 'Unknown' | 'None';

const RANK: Record<string, number> = { Major: 4, Moderate: 3, Minor: 2, Unknown: 1, None: 0 };

/** Numeric rank of a severity label; anything unrecognised ranks as Unknown (1). */
export function severityRank(label: string | null | undefined): number {
  if (!label) return RANK.Unknown;
  return RANK[label] ?? RANK.Unknown;
}

/** The most severe label in the list ('None' for an empty list). */
export function worstSeverity(labels: Array<string | null | undefined>): string {
  let best = 'None';
  for (const label of labels) {
    const candidate = label && label in RANK ? label : 'Unknown';
    if (severityRank(candidate) > severityRank(best)) best = candidate;
  }
  return best;
}

/**
 * Severity shown for a multi-hop candidate path = the worst edge on the path.
 * (Earlier versions used only the first edge, which under-reported paths whose
 * later edge was the dangerous one.)
 */
export function pathSeverity(edgeSeverities: string[]): string {
  return edgeSeverities.length === 0 ? 'Unknown' : worstSeverity(edgeSeverities);
}
