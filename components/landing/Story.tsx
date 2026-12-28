'use client';

import React, { useEffect, useRef, useState } from 'react';
import StoryGraph, { type StoryStep } from '@/components/landing/StoryGraph';
import SeePatientButton from '@/components/landing/SeePatientButton';
import StartTourButton from '@/components/landing/StartTourButton';
import { STORY_PATIENT, storyCounts } from '@/lib/demo/story-regimen';

const C = storyCounts();

const SQL = `SELECT p.pair_id
FROM ddi_pairs p
JOIN drugs a ON a.drug_id = p.drug_a_id
JOIN drugs b ON b.drug_id = p.drug_b_id
WHERE a.canonical_name = 'hydrochlorothiazide'
  AND b.canonical_name = 'losartan';`;
const CYPHER = `MATCH p = (:Drug {canonical_name: 'hydrochlorothiazide'})
  -[:INTERACTS_WITH*2]-
  (:Drug {canonical_name: 'losartan'})
RETURN p`;

const CAPTION: Record<StoryStep, string> = {
  0: 'Hydrochlorothiazide and losartan, with no record between them',
  1: `Six medicines and the ${C.records} pair records among them`,
  2: 'Ibuprofen has a record with hydrochlorothiazide and with losartan',
  3: `${C.chains} chains run through other drugs`,
};

/**
 * The scrolling story. The graph stays put while the text moves past it; whichever step crosses the middle of the
 * screen is the one drawn. Scrolling itself is never intercepted. With reduced motion every step carries its own
 * still picture and the pinned one is hidden (see redesign.css).
 */
export default function Story() {
  const [step, setStep] = useState<StoryStep>(0);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setStep(Number((e.target as HTMLElement).dataset.step) as StoryStep);
      },
      { rootMargin: '-55% 0px -44% 0px' }
    );
    root.current?.querySelectorAll('[data-step].beat').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  const beat = (n: StoryStep) => ({
    id: `story-${n}`,
    'data-step': n,
    className: `beat${step === n ? ' on' : ''}`,
  });
  const still = (n: StoryStep) => (
    <figure className="beat-still">
      <StoryGraph step={n} />
      <figcaption>{CAPTION[n]}</figcaption>
    </figure>
  );

  return (
    <div ref={root} className="story app-container">
      <div className="story-stage">
        <div className="story-frame" role="group" aria-label={`Animated interaction graph: ${CAPTION[step]}`} data-testid="hero-graph">
          <StoryGraph step={step} />
          <p className="story-caption" aria-live="polite">{CAPTION[step]}</p>
          <p className="story-legend">
            <span className="lg lg-major">Major</span>
            <span className="lg lg-moderate">Moderate</span>
            <span className="lg lg-unrated">Unrated</span>
          </p>
        </div>
        <nav className="story-dots" aria-label="Story steps">
          {(['A pair lookup', 'Her records', 'One bridge', 'Every chain'] as const).map((label, i) => (
            <a key={label} href={`#story-${i}`} aria-current={step === i ? 'step' : undefined}>{label}</a>
          ))}
        </nav>
      </div>

      <div className="story-beats">
        <section {...beat(0)}>
          <h1>The interaction a pairwise check cannot see.</h1>
          <p className="beat-lede">{STORY_PATIENT} takes hydrochlorothiazide and losartan. Ask the pair table about them:</p>
          <div className="query">
            <pre><code>{SQL}</code></pre>
            <p className="query-result" data-testid="query-result">0 rows</p>
          </div>
          <div className="beat-cta">
            <SeePatientButton />
            <StartTourButton />
          </div>
          <p className="beat-note">Educational prototype. Synthetic patients. Not medical advice.</p>
          {still(0)}
        </section>

        <section {...beat(1)}>
          <h2>Four other medicines are on the list too.</h2>
          <p>A pair checker lists {C.records} records among the six, one line each. It never reads two lines together.</p>
          {still(1)}
        </section>

        <section {...beat(2)}>
          <h2>The graph reads them together.</h2>
          <p>Ibuprofen has a record with each of the two. Ask for a two-step path and the database returns it:</p>
          <div className="query query-cypher">
            <pre><code>{CYPHER}</code></pre>
            <p className="query-result found">hydrochlorothiazide, ibuprofen, losartan</p>
          </div>
          <p className="beat-small">A chain is a candidate for review, not proof of an interaction.</p>
          {still(2)}
        </section>

        <section {...beat(3)}>
          <h2>Then it keeps walking.</h2>
          <p>
            Across the regimen: {C.oneBridge} chains through one other drug and {C.twoBridges} through two.
          </p>
          {still(3)}
        </section>
      </div>
    </div>
  );
}
