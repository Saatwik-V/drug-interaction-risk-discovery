import { Suspense } from 'react';
import { connection } from 'next/server';
import { isDemoMode, DEMO_BANNER_TEXT } from '@/lib/config/env';

/**
 * A slim bar above the navigation on every page of the public demo (DEMO_MODE=true).
 * Rendered on the server for each request (connection() opts out of build-time rendering),
 * so turning demo mode on or off needs only a restart or redeploy, not a rebuild of the pages.
 */
async function Banner() {
  await connection();
  if (!isDemoMode()) return null;
  return (
    <div className="demo-banner" role="note" data-testid="demo-banner">
      {DEMO_BANNER_TEXT}
    </div>
  );
}

export default function DemoBanner() {
  return (
    <Suspense fallback={null}>
      <Banner />
    </Suspense>
  );
}
