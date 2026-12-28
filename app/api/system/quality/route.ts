import { NextResponse } from 'next/server';
import { loadQuality } from '@/lib/system/quality';

export const dynamic = 'force-static';

/**
 * GET /api/system/quality (public): the numbers recorded by the last `npm run quality:record` (test counts per suite,
 * dataset size). Static facts about the repository at that time, not a live run, and the note says so.
 */
export async function GET() {
  const { schema: _schema, node: _node, ...body } = loadQuality();
  return NextResponse.json(body, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
