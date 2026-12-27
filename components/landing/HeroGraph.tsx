'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import GraphCanvas from '@/components/graph/GraphCanvas';
import type { GraphEngine } from '@/lib/ui/graph/engine';
import { buildPatientModel, countModel, visibleView } from '@/lib/ui/graph/model';
import type { Selection } from '@/lib/ui/graph/types';
import { storyAssessment } from '@/lib/ui/demo-story';

type Step = 'pairwise' | 2 | 3;

/**
 * The landing hero: a live, draggable miniature of the real story. Warfarin and simvastatin have no documented
 * interaction; amiodarone connects them. It starts as a pairwise lookup, then the graph opens by itself once,
 * and the visitor can flip between the views.
 */
export default function HeroGraph() {
  const model = useMemo(() => buildPatientModel(storyAssessment()), []);
  const counts = useMemo(() => countModel(model), [model]);
  const [step, setStep] = useState<Step>('pairwise');
  const [touched, setTouched] = useState(false);
  const [selected, setSelected] = useState<Selection>(null);
  const engine = useRef<GraphEngine | null>(null);

  useEffect(() => {
    if (touched) return;
    const t = setTimeout(() => setStep(2), 1900);
    return () => clearTimeout(t);
  }, [touched]);

  const view = useMemo(() => (step === 'pairwise' ? visibleView(model, 1, 'pairwise') : visibleView(model, step, 'graph')), [model, step]);
  const choose = (s: Step) => {
    setTouched(true);
    setStep(s);
  };
  const found = step === 'pairwise' ? counts.pairwise : step === 2 ? counts.perHop[1] + counts.perHop[2] : counts.graph;
  const ghost = useMemo(() => {
    const w = model.nodes.find((n) => n.label.toLowerCase() === 'warfarin');
    const s = model.nodes.find((n) => n.label.toLowerCase() === 'simvastatin');
    return w && s ? { a: w.id, b: s.id, label: 'no documented interaction' } : null;
  }, [model]);
  const sel = selected?.type === 'node' ? model.nodes.find((n) => n.id === selected.id) : null;

  return (
    <div className="hero-graph" role="group" aria-label="Animated interaction graph: warfarin and simvastatin have no documented interaction, but both interact with amiodarone" data-testid="hero-graph">
      <div className="hero-graph-stage">
        <GraphCanvas
          nodes={view.nodes}
          edges={view.edges}
          selected={selected}
          maxFit={1.9}
          ghost={ghost}
          ariaLabel="Interactive miniature of the interaction graph. Drag a node to move it."
          onSelect={setSelected}
          onReady={(e) => { engine.current = e; }}
        />
      </div>
      <div className="hero-graph-bar">
        <div className="seg" role="group" aria-label="Lookup style">
          <button type="button" className={`seg-btn${step === 'pairwise' ? ' on' : ''}`} aria-pressed={step === 'pairwise'} onClick={() => choose('pairwise')}>Pairwise lookup</button>
          <button type="button" className={`seg-btn${step === 2 ? ' on' : ''}`} aria-pressed={step === 2} onClick={() => choose(2)}>Graph, 2 hops</button>
          <button type="button" className={`seg-btn${step === 3 ? ' on' : ''}`} aria-pressed={step === 3} onClick={() => choose(3)}>3 hops</button>
        </div>
        <p className="hero-graph-count" aria-live="polite">
          {step === 'pairwise' ? 'A table lookup finds' : 'The graph finds'} <strong>{found}</strong>
          {step === 'pairwise' ? ' of the ' + counts.graph + ' interactions in this regimen.' : found === counts.graph ? ', all ' + counts.graph + '.' : ' so far.'}
        </p>
      </div>
      <p className="hero-graph-caption">
        {sel
          ? `${sel.label}: ${sel.anchor ? 'one of the three prescribed drugs.' : 'not prescribed, but it sits between two drugs that are.'}`
          : step === 'pairwise'
            ? 'Warfarin and simvastatin are both prescribed. No table says they interact, so a pairwise check stays silent.'
            : 'Amiodarone interacts with both. That chain is a hypothesis for a clinician to review. Drag the nodes, or click one.'}
      </p>
    </div>
  );
}
