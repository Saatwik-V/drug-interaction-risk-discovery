'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Counts from 0 to `target` once, the first time the element is on screen. With reduced motion, or no
 * IntersectionObserver, it simply shows the number. Later changes of `target` snap (they are data, not a show).
 */
export function useCountUp(target: number | null, ms = 900) {
  const ref = useRef<HTMLElement | null>(null);
  const done = useRef(false);
  const [shown, setShown] = useState<number | null>(target);
  useEffect(() => {
    if (target === null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- mirrors the prop while it is not a number
      setShown(null);
      return;
    }
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const el = ref.current;
    if (done.current || calm || !el || typeof IntersectionObserver === 'undefined' || target < 3) {
      done.current = true;
      setShown(target);
      return;
    }
    setShown(0);
    let raf = 0;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      done.current = true;
      const t0 = performance.now();
      const tick = (now: number) => {
        const p = Math.min(1, (now - t0) / ms);
        setShown(Math.round(target * (1 - Math.pow(1 - p, 3))));
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [target, ms]);
  return { ref, shown };
}
