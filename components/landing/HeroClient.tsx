'use client';

import dynamic from 'next/dynamic';

const HeroGraph = dynamic(() => import('@/components/landing/HeroGraph'), {
  ssr: false,
  loading: () => <div className="hero-graph hero-graph-loading" aria-hidden="true" />,
});

export default function HeroClient() {
  return <HeroGraph />;
}
