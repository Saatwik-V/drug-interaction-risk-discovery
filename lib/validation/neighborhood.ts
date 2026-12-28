import {
  ALL_SEVERITY_VALUES, DEFAULT_SEVERITIES, NEIGHBORHOOD_DEFAULT_PER_CENTER, NEIGHBORHOOD_MAX_CENTERS, NEIGHBORHOOD_MAX_HOPS,
  NEIGHBORHOOD_MAX_LIMIT, NEIGHBORHOOD_MAX_PER_CENTER,
} from '../neo4j/graph-service';
import type { SeverityFilterValue } from '../contracts/v2';

export type NeighborhoodParams =
  | { ok: true; drugIds: number[]; hops: number; limit: number; severities: SeverityFilterValue[]; perCenter: number }
  | { ok: false; error: string };

export const NEIGHBORHOOD_DEFAULT_LIMIT = 150;

const SEVERITY_TOKENS: Record<string, SeverityFilterValue> = { major: 'Major', moderate: 'Moderate', minor: 'Minor', unrated: 'Unrated' };

/**
 * Validates ?drugs=<id,id,...>&hops=1..3&limit=1..300&severity=major,moderate&perCenter=1..48. Bad input is refused
 * (never silently changed), except that a limit above the maximum is lowered to it, like the drug search.
 * `severity` is a comma-separated list of major, moderate, minor, unrated (repeats are folded); absent means
 * "major,moderate". `perCenter` is how many direct interactions each searched drug shows; absent means 12.
 */
export function parseNeighborhoodParams(params: URLSearchParams): NeighborhoodParams {
  const rawDrugs = (params.get('drugs') ?? '').trim();
  if (!rawDrugs) return { ok: false, error: 'drugs is required: a comma-separated list of drug ids.' };
  const parts = rawDrugs.split(',').map((s) => s.trim());
  if (parts.some((p) => !/^\d{1,9}$/.test(p) || Number(p) < 1)) return { ok: false, error: 'drugs must be a comma-separated list of positive whole numbers.' };
  const drugIds = [...new Set(parts.map(Number))];
  if (drugIds.length > NEIGHBORHOOD_MAX_CENTERS) return { ok: false, error: `At most ${NEIGHBORHOOD_MAX_CENTERS} drugs can be explored at once.` };

  const rawHops = params.get('hops');
  let hops = 1;
  if (rawHops !== null && rawHops !== '') {
    if (!/^\d$/.test(rawHops) || Number(rawHops) < 1 || Number(rawHops) > NEIGHBORHOOD_MAX_HOPS) return { ok: false, error: `hops must be a whole number from 1 to ${NEIGHBORHOOD_MAX_HOPS}.` };
    hops = Number(rawHops);
  }

  const rawLimit = params.get('limit');
  let limit = NEIGHBORHOOD_DEFAULT_LIMIT;
  if (rawLimit !== null && rawLimit !== '') {
    if (!/^\d{1,6}$/.test(rawLimit) || Number(rawLimit) < 1) return { ok: false, error: `limit must be a whole number from 1 to ${NEIGHBORHOOD_MAX_LIMIT}.` };
    limit = Math.min(Number(rawLimit), NEIGHBORHOOD_MAX_LIMIT);
  }

  const rawSeverity = params.get('severity');
  let severities: SeverityFilterValue[] = [...DEFAULT_SEVERITIES];
  if (rawSeverity !== null) {
    const tokens = rawSeverity.split(',').map((t) => t.trim().toLowerCase());
    const mapped = tokens.map((t) => SEVERITY_TOKENS[t]);
    if (!rawSeverity.trim() || mapped.some((m) => m === undefined)) return { ok: false, error: 'severity must be a comma-separated list of major, moderate, minor, unrated.' };
    severities = ALL_SEVERITY_VALUES.filter((v) => mapped.includes(v));
  }

  const rawPer = params.get('perCenter');
  let perCenter = NEIGHBORHOOD_DEFAULT_PER_CENTER;
  if (rawPer !== null && rawPer !== '') {
    if (!/^\d{1,3}$/.test(rawPer) || Number(rawPer) < 1 || Number(rawPer) > NEIGHBORHOOD_MAX_PER_CENTER) return { ok: false, error: `perCenter must be a whole number from 1 to ${NEIGHBORHOOD_MAX_PER_CENTER}.` };
    perCenter = Number(rawPer);
  }
  return { ok: true, drugIds, hops, limit, severities, perCenter };
}
