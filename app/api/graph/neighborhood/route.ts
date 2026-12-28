import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/session';
import { getNeighborhood } from '@/lib/neo4j/graph-service';
import { parseNeighborhoodParams } from '@/lib/validation/neighborhood';
import { errorResponse, toErrorResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

/**
 * GET /api/graph/neighborhood?drugs=<id,id,...>&hops=1..3&severity=major,moderate&perCenter=12&limit=<=300 (login required).
 * Free exploration of the knowledge graph around one or more drugs, as a ranked and budgeted story: the most severe
 * documented interactions first, a fixed budget per hop, per-hop totals in hopSummary, and the searched drugs'
 * enzyme and transporter roles. With two or more drugs, mechanism-based hypotheses between them are added as
 * edges with documented:false and viaEnzyme, so they can never be mistaken for documented pairs.
 * 503 GRAPH_UNAVAILABLE when the graph database is paused or unreachable.
 */
export async function GET(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);
    const parsed = parseNeighborhoodParams(new URL(request.url).searchParams);
    if (!parsed.ok) return errorResponse(parsed.error, 400);
    const result = await getNeighborhood(parsed.drugIds, parsed.hops, parsed.limit, { includeHypotheses: true, severities: parsed.severities, perCenter: parsed.perCenter });
    if (result.nodes.every((n) => n.hop !== 0)) return errorResponse('None of those drugs exist in the knowledge graph.', 404);
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    return toErrorResponse(error);
  }
}
