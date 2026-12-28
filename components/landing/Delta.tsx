'use client';

import React from 'react';
import { useCountUp } from '@/lib/ui/use-count-up';
import { STORY_PATIENT, storyCounts } from '@/lib/demo/story-regimen';

const C = storyCounts();

function Figure({ value, label, strong }: { value: number; label: string; strong?: boolean }) {
  const { ref, shown } = useCountUp(value, 1100);
  return (
    <p className={`delta-fig${strong ? ' strong' : ''}`}>
      <strong ref={ref as React.RefObject<HTMLElement>} className="tabular">{shown}</strong>
      <span>{label}</span>
    </p>
  );
}

/** The one big number of the story, with what it is made of. */
export default function Delta() {
  return (
    <section className="delta app-container" aria-labelledby="delta-h">
      <h2 id="delta-h">Same patient, same data: {STORY_PATIENT}</h2>
      <div className="delta-row">
        <Figure value={C.records} label="found by a pair lookup" />
        <Figure value={C.findings} label="found by the graph" strong />
      </div>
      <p className="delta-note">
        The {C.findings} are the {C.records} records plus {C.chains} chains through other drugs. {C.chainsWithNoRecord} of those chains join{' '}
        {C.pairsWithNoRecord} pairs with no record at all; the other {C.chains - C.chainsWithNoRecord} join pairs whose only record has no
        severity rating.
      </p>
    </section>
  );
}
