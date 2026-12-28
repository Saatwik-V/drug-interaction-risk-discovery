import { NEIGHBORHOOD_MAX_CENTERS, NEIGHBORHOOD_MAX_HOPS, NEIGHBORHOOD_MAX_LIMIT } from '../neo4j/graph-service';

export type NeighborhoodParams = { ok: true; drugIds: number[]; hops: number; limit: number } | { ok: false; error: string };

export const NEIGHBORHOOD_DEFAULT_LIMIT = 150;

/**
 * Validates ?drugs=<id,id,...>&hops=1..3&limit=1..300. Bad input is refused (never silently changed), except that a
 * limit above the maximum is lowered to it, like the drug search.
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
  return { ok: true, drugIds, hops, limit };
}
