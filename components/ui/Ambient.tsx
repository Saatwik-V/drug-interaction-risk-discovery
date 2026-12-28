'use client';

import { useEffect } from 'react';

/**
 * The one global pointer handler for the interface's ambient light. It runs only with a fine pointer and no
 * reduced-motion preference, and does three small things, all as CSS custom properties (no re-render, no layout):
 *  - tiles, panels and cards get --mx / --my so their glow follows the cursor;
 *  - elements marked data-tilt lean a few degrees towards the cursor (--rx / --ry, at most 4 degrees);
 *  - html gets .tab-hidden while the tab is not visible, which pauses the slow background drift.
 */
export default function Ambient() {
  useEffect(() => {
    const root = document.documentElement;
    const onVis = () => root.classList.toggle('tab-hidden', document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVis);
    onVis();

    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!fine.matches || calm.matches) return () => document.removeEventListener('visibilitychange', onVis);

    let raf = 0;
    let last: PointerEvent | null = null;
    let lit: HTMLElement | null = null;
    const frame = () => {
      raf = 0;
      const ev = last;
      if (!ev) return;
      const el = (ev.target as HTMLElement | null)?.closest?.<HTMLElement>('.tile, .panel, .card, [data-spot]') ?? null;
      if (lit && lit !== el) { lit.style.removeProperty('--rx'); lit.style.removeProperty('--ry'); }
      lit = el;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const x = ev.clientX - r.left;
      const y = ev.clientY - r.top;
      el.style.setProperty('--mx', `${x}px`);
      el.style.setProperty('--my', `${y}px`);
      if (el.hasAttribute('data-tilt')) {
        el.style.setProperty('--ry', `${((x / r.width) - 0.5) * 8}deg`);
        el.style.setProperty('--rx', `${(0.5 - (y / r.height)) * 8}deg`);
      }
    };
    const onMove = (ev: PointerEvent) => {
      last = ev;
      if (!raf) raf = requestAnimationFrame(frame);
    };
    const onLeave = () => {
      if (lit) { lit.style.removeProperty('--rx'); lit.style.removeProperty('--ry'); lit = null; }
    };
    document.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      document.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onVis);
      cancelAnimationFrame(raf);
    };
  }, []);
  return null;
}
