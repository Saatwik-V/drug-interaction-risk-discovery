import { NextRequest, NextResponse } from 'next/server';
import {
  getDrugStarNetwork,
  createGraphInteraction,
  updateGraphInteraction,
  deleteGraphInteraction,
  getGraphOverview,
} from '@/lib/neo4j/graph-rud-service';
import { requireRole } from '@/lib/auth/session';
import { parseBody, toErrorResponse, errorResponse } from '@/lib/api/respond';
import { graphEdgeSchema } from '@/lib/validation/schemas';
import { z } from 'zod';
import { blockForDemoAdmin, SHARED_DEMO_REASON } from '@/lib/demo/admin-guard';

export const dynamic = 'force-dynamic';

const drugParam = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9][A-Za-z0-9 .'()-]*$/);

export async function GET(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);
    const { searchParams } = new URL(request.url);

    // Everything an examiner would otherwise open Neo4j Browser for: constraints,
    // node/edge counts, degree centrality, and the whole demo graph.
    if (searchParams.get('action') === 'overview') {
      return NextResponse.json({ success: true, overview: await getGraphOverview() });
    }

    const drug = drugParam.safeParse(searchParams.get('drug') || 'warfarin');
    if (!drug.success) return errorResponse('Invalid drug name.', 400);

    const starNetwork = await getDrugStarNetwork(drug.data);
    if (!starNetwork) return errorResponse(`Drug "${drug.data}" not found in the knowledge graph.`, 404);
    return NextResponse.json({ success: true, starNetwork });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireRole(request, ['ADMIN']);
    const { drugA, drugB, severity, mechanism } = await parseBody(request, graphEdgeSchema);
    if (drugA.toLowerCase() === drugB.toLowerCase()) return errorResponse('A drug cannot interact with itself.', 400);
    await blockForDemoAdmin(session, {
      action: 'create or merge an interaction edge in Neo4j',
      explanation: SHARED_DEMO_REASON + 'A real administrator can add a documented interaction to the graph; every patient analysis then sees it.',
      wouldRun: [
        'MERGE (a:Drug {canonical_name: toLower($drugA)})',
        'MERGE (b:Drug {canonical_name: toLower($drugB)})',
        'MERGE (a)-[r:INTERACTS_WITH]-(b)',
        `SET r.severity_level = '${severity ?? 'Major'}', r.mechanism_categories = [$mechanism], r.updated_at = datetime();`,
      ],
    });

    const startTime = Date.now();
    await createGraphInteraction(drugA, drugB, severity, mechanism);
    return NextResponse.json(
      {
        success: true,
        executionMs: Date.now() - startTime,
        message: `Created/Merged [:INTERACTS_WITH] edge in Neo4j graph: (${drugA}) <-> (${drugB}).`,
      },
      { status: 201 }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await requireRole(request, ['ADMIN']);
    const { drugA, drugB, severity, mechanism } = await parseBody(request, graphEdgeSchema.required({ severity: true }));
    await blockForDemoAdmin(session, {
      action: 'update an interaction edge in Neo4j',
      explanation: SHARED_DEMO_REASON + 'A real administrator can correct the severity or mechanism of a documented interaction.',
      wouldRun: [
        'MATCH (a:Drug)-[r:INTERACTS_WITH]-(b:Drug) WHERE toLower(a.canonical_name) = toLower($drugA) AND toLower(b.canonical_name) = toLower($drugB)',
        `SET r.severity_level = '${severity}', r.updated_at = datetime();`,
      ],
    });

    const startTime = Date.now();
    const ok = await updateGraphInteraction(drugA, drugB, severity, mechanism);
    return NextResponse.json({
      success: ok,
      executionMs: Date.now() - startTime,
      message: ok
        ? `Updated Neo4j edge properties for (${drugA}) <-> (${drugB}).`
        : `Edge between (${drugA}) and (${drugB}) was not found in Neo4j.`,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await requireRole(request, ['ADMIN']);
    const { searchParams } = new URL(request.url);
    const a = drugParam.safeParse(searchParams.get('drug_a'));
    const b = drugParam.safeParse(searchParams.get('drug_b'));
    if (!a.success || !b.success) return errorResponse('Both drug_a and drug_b are required.', 400);
    await blockForDemoAdmin(session, {
      action: 'delete an interaction edge in Neo4j',
      explanation: SHARED_DEMO_REASON + 'A real administrator can retire a documented interaction from the graph.',
      wouldRun: [
        'MATCH (a:Drug)-[r:INTERACTS_WITH]-(b:Drug) WHERE toLower(a.canonical_name) = toLower($drugA) AND toLower(b.canonical_name) = toLower($drugB)',
        'DELETE r;',
      ],
    });

    const startTime = Date.now();
    const ok = await deleteGraphInteraction(a.data, b.data);
    return NextResponse.json({
      success: ok,
      executionMs: Date.now() - startTime,
      message: ok
        ? `Deleted Neo4j [:INTERACTS_WITH] edge between (${a.data}) and (${b.data}).`
        : 'Interaction edge not found in Neo4j graph.',
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
