'use client';

import { useRouter } from 'next/navigation';
import { startTour } from '@/lib/ui/tour';

export default function StartTourButton() {
  const router = useRouter();
  return (
    <button type="button" className="btn btn-secondary btn-lg" data-testid="start-tour-hero" onClick={() => { startTour(false); router.push('/login'); }}>
      Take the 2-minute tour
    </button>
  );
}
