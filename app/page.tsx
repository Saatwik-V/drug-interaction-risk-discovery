import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifySessionToken, SESSION_COOKIE_NAME } from '@/lib/auth/jwt';
import Site from '@/components/site/Site';
import { loadQuality, SUITES } from '@/lib/system/quality';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await verifySessionToken(token) : null;
  if (session) redirect('/dashboard');

  const quality = loadQuality();
  const counted = new Set(SUITES.filter((s) => s.counted).map((s) => s.id));
  const suites = quality.suites.filter((s) => counted.has(s.id));
  const checks = suites.reduce((n, s) => n + (s.passed ?? 0), 0);
  const recordedOn = new Date(quality.recordedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

  return <Site checks={checks} suites={suites.length} recordedOn={recordedOn} />;
}
