'use client';

import React, { useEffect, useRef } from 'react';
import { DEMO_NODES, DEMO_EDGES, DEMO_PATHS } from '@/lib/demo/demo-graph';

const SEVERITY_COLOUR: Record<string, string> = { Major: '#ef4444', Moderate: '#f59e0b' };
const PATH_COLOUR = '#22d3ee';

/**
 * The landing-page hero: the real demo graph (10 drugs, 9 documented interactions,
 * see lib/demo/demo-graph.ts) drawn on one canvas.
 *
 * - Nodes drift slightly and are pulled toward the cursor.
 * - Edges near the cursor brighten.
 * - Every few seconds a multi-hop chain lights up and a pulse travels along it:
 *   warfarin -> amiodarone -> simvastatin has no direct edge between its ends,
 *   which is exactly the kind of hidden interaction the product searches for.
 *
 * Performance: ~10 nodes, one canvas, requestAnimationFrame only while the canvas is
 * on screen and the tab is visible. Honours prefers-reduced-motion by drawing one
 * still frame with the 2-hop chain highlighted.
 */
export default function HeroNetwork() {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const labelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0;
    let h = 0;
    const mouse = { x: -9999, y: -9999, active: false };
    let raf = 0;
    let running = false;
    let visible = true;
    let t0 = performance.now();

    // Per-node animated state, keyed by drug name.
    const pos = new Map<string, { bx: number; by: number; x: number; y: number; phase: number }>();
    DEMO_NODES.forEach((n, i) => pos.set(n.id, { bx: 0, by: 0, x: 0, y: 0, phase: i * 1.7 }));

    function layout() {
      const r = wrap!.getBoundingClientRect();
      w = Math.max(280, r.width);
      h = Math.max(280, r.height);
      canvas!.width = Math.round(w * dpr);
      canvas!.height = Math.round(h * dpr);
      canvas!.style.width = `${w}px`;
      canvas!.style.height = `${h}px`;
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      const padX = 70;
      const padY = 34;
      DEMO_NODES.forEach((n) => {
        const p = pos.get(n.id)!;
        p.bx = padX + n.x * (w - padX * 2);
        p.by = padY + n.y * (h - padY * 2);
        p.x = p.bx;
        p.y = p.by;
      });
    }

    // Which chain is highlighted and how far the pulse has travelled (0..1).
    function chainState(elapsed: number) {
      // rAF timestamps can be slightly earlier than performance.now() taken at start,
      // so elapsed may be a few ms negative: clamp it or the path index goes to -1.
      const now = Math.max(0, elapsed);
      const cycle = 5200;
      const idx = Math.floor(now / cycle) % DEMO_PATHS.length;
      const local = (now % cycle) / cycle;
      const travel = Math.min(1, local / 0.7);
      const fade = local < 0.9 ? 1 : 1 - (local - 0.9) / 0.1;
      return { path: DEMO_PATHS[idx], travel, fade };
    }

    function draw(now: number) {
      const time = (now - t0) / 1000;
      ctx!.clearRect(0, 0, w, h);

      // Move nodes: slow drift plus a gentle pull toward the cursor.
      DEMO_NODES.forEach((n) => {
        const p = pos.get(n.id)!;
        let tx = p.bx;
        let ty = p.by;
        if (!reduced) {
          tx += Math.sin(time * 0.6 + p.phase) * 5;
          ty += Math.cos(time * 0.5 + p.phase * 1.3) * 5;
          if (mouse.active) {
            const dx = mouse.x - p.bx;
            const dy = mouse.y - p.by;
            const d = Math.hypot(dx, dy);
            if (d < 170 && d > 0) {
              const pull = (1 - d / 170) * 14;
              tx += (dx / d) * pull;
              ty += (dy / d) * pull;
            }
          }
        }
        p.x += (tx - p.x) * 0.12;
        p.y += (ty - p.y) * 0.12;
      });

      const chain = reduced
        ? { path: DEMO_PATHS[0], travel: 1, fade: 1 }
        : chainState(now - t0);
      const onChain = new Set(chain.path);
      const chainEdgeKeys = new Set<string>();
      for (let i = 0; i < chain.path.length - 1; i++) {
        chainEdgeKeys.add([chain.path[i], chain.path[i + 1]].sort().join('|'));
      }

      // Base edges.
      for (const e of DEMO_EDGES) {
        const a = pos.get(e.a)!;
        const b = pos.get(e.b)!;
        const key = [e.a, e.b].sort().join('|');
        const inChain = chainEdgeKeys.has(key);
        let near = 0;
        if (mouse.active) {
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          near = Math.max(0, 1 - Math.hypot(mouse.x - mx, mouse.y - my) / 160);
        }
        ctx!.beginPath();
        ctx!.moveTo(a.x, a.y);
        ctx!.lineTo(b.x, b.y);
        ctx!.strokeStyle = SEVERITY_COLOUR[e.severity];
        ctx!.globalAlpha = (inChain ? 0.25 : 0.22) + near * 0.5;
        ctx!.lineWidth = 1.2 + near * 1.2;
        ctx!.stroke();
        ctx!.globalAlpha = 1;
      }

      // Highlighted multi-hop chain with a travelling pulse.
      const segs = chain.path.length - 1;
      const travelled = chain.travel * segs;
      for (let i = 0; i < segs; i++) {
        const a = pos.get(chain.path[i])!;
        const b = pos.get(chain.path[i + 1])!;
        const prog = Math.max(0, Math.min(1, travelled - i));
        if (prog <= 0) continue;
        const ex = a.x + (b.x - a.x) * prog;
        const ey = a.y + (b.y - a.y) * prog;
        ctx!.save();
        ctx!.globalAlpha = chain.fade;
        ctx!.shadowColor = PATH_COLOUR;
        ctx!.shadowBlur = 12;
        ctx!.beginPath();
        ctx!.moveTo(a.x, a.y);
        ctx!.lineTo(ex, ey);
        ctx!.strokeStyle = PATH_COLOUR;
        ctx!.lineWidth = 2.4;
        ctx!.setLineDash([7, 5]);
        ctx!.stroke();
        ctx!.setLineDash([]);
        if (prog < 1) {
          ctx!.beginPath();
          ctx!.arc(ex, ey, 4, 0, Math.PI * 2);
          ctx!.fillStyle = '#ecfeff';
          ctx!.fill();
        }
        ctx!.restore();
      }

      // Nodes and labels.
      ctx!.font = '12px "JetBrains Mono Variable", ui-monospace, monospace';
      ctx!.textBaseline = 'middle';
      DEMO_NODES.forEach((n) => {
        const p = pos.get(n.id)!;
        const lit = onChain.has(n.id) && chain.fade > 0.1;
        const hover = mouse.active && Math.hypot(mouse.x - p.x, mouse.y - p.y) < 40;
        const r = lit || hover ? 7 : 5;
        if (lit) {
          ctx!.beginPath();
          ctx!.arc(p.x, p.y, 14, 0, Math.PI * 2);
          ctx!.fillStyle = 'rgba(34, 211, 238, 0.14)';
          ctx!.fill();
        }
        ctx!.beginPath();
        ctx!.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx!.fillStyle = lit ? PATH_COLOUR : hover ? '#a5b4fc' : '#818cf8';
        ctx!.fill();
        ctx!.lineWidth = 2;
        ctx!.strokeStyle = '#0a0f1d';
        ctx!.stroke();
        // On phones only the highlighted chain is labelled: ten labels would overlap.
        if (w < 480 && !lit && !hover) return;
        ctx!.fillStyle = lit || hover ? '#f1f5f9' : 'rgba(203, 213, 225, 0.75)';
        const right = p.x < w * 0.7;
        ctx!.textAlign = right ? 'left' : 'right';
        ctx!.fillText(n.id, p.x + (right ? 12 : -12), p.y - 1);
      });

      if (labelRef.current) {
        const txt = chain.path.join(' \u2192 ');
        if (labelRef.current.dataset.txt !== txt) {
          labelRef.current.dataset.txt = txt;
          labelRef.current.textContent = txt;
        }
      }
    }

    function loop(now: number) {
      draw(now);
      if (running) raf = requestAnimationFrame(loop);
    }
    function start() {
      if (reduced || running || !visible || document.hidden) return;
      running = true;
      raf = requestAnimationFrame(loop);
    }
    function stop() {
      running = false;
      cancelAnimationFrame(raf);
    }

    layout();
    draw(performance.now());
    start();

    const ro = new ResizeObserver(() => {
      layout();
      if (reduced || !running) draw(performance.now());
    });
    ro.observe(wrap);

    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) start();
      else stop();
    });
    io.observe(wrap);

    const onVis = () => (document.hidden ? stop() : start());
    document.addEventListener('visibilitychange', onVis);

    const onMove = (ev: PointerEvent) => {
      const r = wrap.getBoundingClientRect();
      mouse.x = ev.clientX - r.left;
      mouse.y = ev.clientY - r.top;
      mouse.active = true;
      if (reduced) draw(performance.now());
    };
    const onLeave = () => {
      mouse.active = false;
      if (reduced) draw(performance.now());
    };
    wrap.addEventListener('pointermove', onMove);
    wrap.addEventListener('pointerleave', onLeave);

    return () => {
      stop();
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      wrap.removeEventListener('pointermove', onMove);
      wrap.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  return (
    <div className="hero-network" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Animated interaction graph of 10 drugs. A highlighted chain shows warfarin and simvastatin linked through amiodarone."
      />
      <div className="hero-network-caption" aria-hidden="true">
        <span className="hero-network-caption-dot" />
        <span ref={labelRef} className="mono" />
      </div>
    </div>
  );
}
