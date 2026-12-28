import { query } from './client';
import type { DrugSummary } from '../contracts/v2';

export const DRUG_SEARCH_MAX_LIMIT = 25;
export const DRUG_SEARCH_DEFAULT_LIMIT = 12;
export const DRUG_SEARCH_MAX_QUERY = 60;

export type DrugSearchParams = { ok: true; q: string; limit: number } | { ok: false; error: string };

/** Validates ?q and ?limit. A limit above the maximum is lowered to it; anything that is not a whole number >= 1 is refused. */
export function parseDrugSearchParams(params: URLSearchParams): DrugSearchParams {
  const q = (params.get('q') ?? '').trim();
  if (q.length > DRUG_SEARCH_MAX_QUERY) return { ok: false, error: `q must be at most ${DRUG_SEARCH_MAX_QUERY} characters.` };
  const rawLimit = params.get('limit');
  let limit = DRUG_SEARCH_DEFAULT_LIMIT;
  if (rawLimit !== null && rawLimit !== '') {
    if (!/^\d{1,6}$/.test(rawLimit) || Number(rawLimit) < 1) return { ok: false, error: 'limit must be a whole number from 1 to 25.' };
    limit = Math.min(Number(rawLimit), DRUG_SEARCH_MAX_LIMIT);
  }
  return { ok: true, q, limit };
}

/** Escapes the LIKE wildcards so the visitor's text is always matched literally. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function searchDrugs(q: string, limit: number): Promise<DrugSummary[]> {
  const needle = escapeLike(q.toLowerCase());
  const res = await query<{ drug_id: number; canonical_name: string; therapeutic_class: string | null; interaction_count: number }>(
    `SELECT d.drug_id, d.canonical_name, d.therapeutic_class, COALESCE(c.n, 0)::int AS interaction_count
       FROM drugs d
       LEFT JOIN (
         SELECT drug_id, count(*) AS n FROM (
           SELECT drug_a_id AS drug_id FROM ddi_pairs UNION ALL SELECT drug_b_id FROM ddi_pairs
         ) e GROUP BY drug_id
       ) c ON c.drug_id = d.drug_id
      WHERE $1 = '' OR lower(d.canonical_name) LIKE '%' || $1 || '%'
      ORDER BY CASE WHEN $1 <> '' AND lower(d.canonical_name) LIKE $1 || '%' THEN 0 ELSE 1 END,
               CASE WHEN $1 = '' THEN -COALESCE(c.n, 0) ELSE 0 END,
               d.canonical_name ASC
      LIMIT $2;`,
    [needle, limit],
    'DOCTOR'
  );
  return res.rows.map((r) => ({
    id: r.drug_id,
    name: r.canonical_name,
    therapeuticClass: r.therapeutic_class,
    interactionCount: r.interaction_count,
  }));
}
