'use client';

import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { GraphEngine, type EngineOptions } from '@/lib/ui/graph/engine';
import type { Selection, VEdge, VNode } from '@/lib/ui/graph/types';

export interface GraphCanvasHandle {
  engine: () => GraphEngine | null;
}

interface Props {
  nodes: VNode[];
  edges: VEdge[];
  selected?: Selection;
  highlight?: { nodes: string[]; edges: string[] } | null;
  classFocus?: string | null;
  flow?: { nodeIds: string[]; edgeIds: string[] } | null;
  ariaLabel: string;
  description?: string;
  className?: string;
  captureWheel?: boolean;
  pinOnDrag?: boolean;
  classTone?: EngineOptions['classTone'];
  maxFit?: number;
  ghost?: EngineOptions['ghost'];
  onSelect?: (s: Selection) => void;
  onHover?: (s: Selection) => void;
  onAnnounce?: (text: string) => void;
  onPlayStep?: (step: number) => void;
  onPlayDone?: () => void;
  onReady?: (engine: GraphEngine) => void;
}

/**
 * The canvas element, sized by a ResizeObserver, owning one GraphEngine. Data flows in through props;
 * everything imperative (play, pulse, pin, zoom) goes through the engine handle.
 */
const GraphCanvas = forwardRef<GraphCanvasHandle, Props>(function GraphCanvas(props, ref) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GraphEngine | null>(null);
  const latest = useRef(props);
  latest.current = props;

  useImperativeHandle(ref, () => ({ engine: () => engineRef.current }), []);

  useEffect(() => {
    const c = canvas.current;
    const w = wrap.current;
    if (!c || !w) return;
    const engine = new GraphEngine(c, {
      captureWheel: props.captureWheel,
      pinOnDrag: props.pinOnDrag,
      classTone: props.classTone,
      maxFit: props.maxFit,
      ghost: props.ghost,
      onSelect: (s) => latest.current.onSelect?.(s),
      onHover: (s) => latest.current.onHover?.(s),
      onAnnounce: (t) => latest.current.onAnnounce?.(t),
      onPlayStep: (n) => latest.current.onPlayStep?.(n),
      onPlayDone: () => latest.current.onPlayDone?.(),
    });
    engineRef.current = engine;
    const rect = w.getBoundingClientRect();
    engine.resize(rect.width, rect.height);
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      if (r.width > 0 && r.height > 0) engine.resize(r.width, r.height);
    });
    ro.observe(w);
    const io = new IntersectionObserver(([entry]) => engine.setOnScreen(entry.isIntersecting));
    io.observe(w);
    engine.setFlow(latest.current.flow ?? null);
    engine.setData(latest.current.nodes, latest.current.edges);
    latest.current.onReady?.(engine);
    return () => {
      ro.disconnect();
      io.disconnect();
      engine.destroy();
      engineRef.current = null;
    };
    // The engine is created once per mount; data and options flow through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setData(props.nodes, props.edges);
  }, [props.nodes, props.edges]);

  useEffect(() => {
    engineRef.current?.setSelected(props.selected ?? null);
  }, [props.selected]);

  useEffect(() => {
    engineRef.current?.setHighlight(props.highlight ?? null);
  }, [props.highlight]);

  useEffect(() => {
    engineRef.current?.setFlow(props.flow ?? null);
  }, [props.flow]);

  useEffect(() => {
    engineRef.current?.setClassFocus(props.classFocus ?? null);
  }, [props.classFocus]);

  useEffect(() => {
    engineRef.current?.setOptions({ classTone: props.classTone, pinOnDrag: props.pinOnDrag, captureWheel: props.captureWheel, maxFit: props.maxFit, ghost: props.ghost });
    engineRef.current?.invalidate();
  }, [props.classTone, props.pinOnDrag, props.captureWheel, props.maxFit, props.ghost]);

  return (
    <div ref={wrap} className={`gc-wrap ${props.className ?? ''}`}>
      <canvas
        ref={canvas}
        className="gc-canvas"
        tabIndex={0}
        role="application"
        aria-roledescription="interactive graph"
        aria-label={props.ariaLabel}
        aria-describedby={props.description}
        data-testid="graph-canvas"
      />
    </div>
  );
});

export default GraphCanvas;
