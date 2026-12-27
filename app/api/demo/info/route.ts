import { NextResponse } from 'next/server';
import { demoSettings, demoLoginInfo, DEMO_BANNER_TEXT } from '@/lib/demo/demo-mode';
import { toErrorResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

/**
 * Public. Tells the login page whether this is the public demo and, if so, which demo doctor
 * account to show. The demo password is public on purpose (DEMO_DOCTOR_PASSWORD); the admin
 * account and every real secret are never part of this response.
 */
export async function GET() {
  try {
    const settings = demoSettings();
    if (!settings) return NextResponse.json({ demo: false }, { headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json(
      { demo: true, banner: DEMO_BANNER_TEXT, account: demoLoginInfo(settings) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
