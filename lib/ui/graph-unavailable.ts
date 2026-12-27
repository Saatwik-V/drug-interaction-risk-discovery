/**
 * The API answers HTTP 503 with { code: 'GRAPH_UNAVAILABLE' } when the graph database cannot be
 * reached (see lib/neo4j/errors.ts). Pages use this to show the friendly "waking up" state
 * instead of a red error.
 */
export function isGraphWakingResponse(res: { status: number }, body: unknown): boolean {
  return res.status === 503 && typeof body === 'object' && body !== null && (body as { code?: unknown }).code === 'GRAPH_UNAVAILABLE';
}
