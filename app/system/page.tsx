import { cookies } from 'next/headers';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/auth/jwt';
import SystemView from '@/components/system/SystemView';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'System: how RxGraph is built and where it runs' };

export default async function SystemPage() {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const signedIn = !!(token && (await verifySessionToken(token)));
  return <SystemView signedIn={signedIn} />;
}
