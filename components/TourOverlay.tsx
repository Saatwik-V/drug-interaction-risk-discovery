'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { hasSeenTour, markTourSeen, readTour, startTour, stopTour, TOUR_ACTION, TOUR_EVENT, writeTour, type TourActionDetail, type TourState } from '@/lib/ui/tour';

/**
 * A guided spotlight tour that drives the real interface.
 * Each step highlights a real control (marked with data-tour in the page), says one thing in a few words,
 * and where it helps, performs the action itself so the visitor watches the result.
 */

interface Ctx {
  router: ReturnType<typeof useRouter>;
  patientId?: number;
  click: (testid: string) => boolean;
  later: (fn: () => void, ms: number) => void;
  setBusy: (b: boolean) => void;
}

interface Step {
  title: string;
  body: string;
  /** Route the step lives on; the tour navigates there when the visitor is elsewhere. */
  route: (patientId?: number) => string | null;
  /** data-tour names, first one present wins. */
  targets: string[];
  onEnter?: (c: Ctx) => void;
  /** What "Next" does before moving on. Resolve to false to stay put. */
  beforeNext?: (c: Ctx) => Promise<boolean | void>;
  nextLabel?: string;
}

const PATIENT = (pid?: number) => (pid ? `/patients/${pid}` : '/dashboard');
const ADD_CANDIDATES = ['Clarithromycin', 'Fluconazole', 'Ciprofloxacin', 'Amiodarone', 'Diltiazem', 'Aspirin', 'Ibuprofen'];

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(test: () => boolean, ms = 9000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (test()) return true;
    await wait(120);
  }
  return false;
}
const tid = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

export const TOUR_STEPS: Step[] = [
  {
    title: 'Pick a doctor',
    body: 'Each card signs in as a demo doctor. The admin card shows the other side.',
    route: () => '/login',
    targets: ['chooser'],
    nextLabel: 'Sign in for me',
    beforeNext: async () => {
      const btn = document.querySelector<HTMLButtonElement>('[data-tour="chooser"] button:not(.is-admin)');
      if (!btn) return false;
      btn.click();
      return until(() => window.location.pathname === '/dashboard');
    },
  },
  {
    title: 'Open a showcase patient',
    body: 'Patients are ranked by hidden risk. The top one has the most to find.',
    route: () => '/dashboard',
    targets: ['patient-row'],
    nextLabel: 'Open patient',
    beforeNext: async () => {
      const a = document.querySelector<HTMLAnchorElement>('[data-tour="patient-row"] a');
      if (!a) return false;
      a.click();
      return until(() => /^\/patients\/\d+/.test(window.location.pathname));
    },
  },
  {
    title: 'Follow the chain further',
    body: 'A hop is one drug-to-drug link. Direct pairs are one hop; each tab after that follows the chain one drug further, through a bridge drug.',
    route: PATIENT,
    targets: ['hops'],
    onEnter: (c) => {
      c.later(() => c.click('hop-1'), 700);
      c.later(() => c.click('hop-2'), 2300);
      c.later(() => c.click('hop-3'), 4000);
    },
  },
  {
    title: 'Play the pathway',
    body: 'Follow one chain, drug to drug, to see how the harm travels.',
    route: PATIENT,
    targets: ['play'],
    onEnter: (c) => c.later(() => {
      const b = tid('play-pathway');
      if (b && /Play/.test(b.textContent ?? '')) b.click();
    }, 700),
  },
  {
    title: 'Pairwise or graph',
    body: 'A pairwise lookup misses the chains. The graph finds them.',
    route: PATIENT,
    targets: ['mode'],
    onEnter: (c) => {
      c.later(() => c.click('mode-pairwise'), 700);
    },
    beforeNext: async () => {
      tid('mode-graph')?.click();
    },
  },
  {
    title: 'Add a medicine',
    body: 'We add one for you. The graph re-runs and shows what it created.',
    route: PATIENT,
    targets: ['diff', 'add-med'],
    onEnter: (c) => {
      c.setBusy(true);
      c.later(() => {
        let finished = false;
        const done = () => {
          if (!finished) {
            finished = true;
            c.setBusy(false);
          }
        };
        const detail: TourActionDetail = { action: 'add-medicine', candidates: ADD_CANDIDATES, done };
        window.dispatchEvent(new CustomEvent(TOUR_ACTION, { detail }));
        c.later(done, 12000);
      }, 900);
    },
  },
  {
    title: 'See the whole system',
    body: 'Browser, app, PostgreSQL and Neo4j, each with live status. Trace a real request.',
    route: () => '/system',
    targets: ['arch'],
  },
  {
    title: 'Check the status dot',
    body: 'Green means both databases answered moments ago. Click it for details.',
    route: () => null,
    targets: ['status-chip'],
    nextLabel: 'Finish',
  },
];

interface Rect { top: number; left: number; width: number; height: number }

const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export default function TourOverlay({ signedIn }: { signedIn: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<TourState>({ active: false, step: 0 });
  const [rect, setRect] = useState<Rect | null>(null);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const [offer, setOffer] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const routedFor = useRef<number | null>(null);
  const foundEl = useRef<Element | null>(null);

  const total = TOUR_STEPS.length;
  const step = Math.min(state.step, total - 1);
  const def = TOUR_STEPS[step];

  // keep in sync with storage
  useEffect(() => {
    const sync = () => setState(readTour());
    sync();
    window.addEventListener(TOUR_EVENT, sync);
    return () => window.removeEventListener(TOUR_EVENT, sync);
  }, []);

  // already signed in: the "pick a doctor" step is done
  useEffect(() => {
    if (state.active && signedIn && state.step === 0) writeTour({ ...state, step: 1 });
  }, [state, signedIn]);

  // remember which patient the tour is on
  useEffect(() => {
    const m = /^\/patients\/(\d+)/.exec(pathname);
    if (state.active && m && Number(m[1]) !== state.patientId) writeTour({ ...state, patientId: Number(m[1]) });
  }, [pathname, state]);

  // go to the page the step lives on, once per step
  useEffect(() => {
    if (!state.active) {
      routedFor.current = null;
      return;
    }
    if (routedFor.current === state.step) return;
    routedFor.current = state.step;
    const want = TOUR_STEPS[step].route(state.patientId);
    if (want && !(pathname === want || (want === '/dashboard' && pathname.startsWith('/dashboard')))) router.push(want);
  }, [state, step, pathname, router]);

  // the step's own automation
  useEffect(() => {
    if (!state.active) return;
    const mine: ReturnType<typeof setTimeout>[] = [];
    const ctx: Ctx = {
      router,
      patientId: state.patientId,
      click: (id) => {
        const el = tid(id) as HTMLButtonElement | null;
        if (!el || el.disabled) return false;
        el.click();
        return true;
      },
      later: (fn, ms) => {
        // wait for the route to be right before acting
        const t = setTimeout(fn, reduced() ? Math.min(ms, 300) : ms);
        mine.push(t);
        timers.current.push(t);
      },
      setBusy,
    };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the busy flag for the new step
    setBusy(false);
    const enter = TOUR_STEPS[step].onEnter;
    // give a route change time to land before the first action
    const kick = setTimeout(() => enter?.(ctx), 500);
    mine.push(kick);
    return () => mine.forEach(clearTimeout);
  }, [state.active, step, state.patientId, router]);

  // find and follow the target
  useEffect(() => {
    if (!state.active) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the spotlight when the tour ends
      setRect(null);
      foundEl.current = null;
      return;
    }
    let last = '';
    const measure = () => {
      let el: HTMLElement | null = null;
      for (const t of def.targets) {
        const found = document.querySelector<HTMLElement>(`[data-tour="${t}"]`);
        if (found && found.getClientRects().length) {
          el = found;
          break;
        }
      }
      if (!el) {
        if (last !== 'none') {
          last = 'none';
          setRect(null);
          foundEl.current = null;
        }
        return;
      }
      if (foundEl.current !== el) {
        foundEl.current = el;
        const r = el.getBoundingClientRect();
        const vh = window.innerHeight;
        const small = window.innerWidth < 640;
        const inView = r.top >= 56 && r.bottom <= (small ? vh * 0.55 : vh - 40);
        if (!inView) {
          const top = window.scrollY + r.top - (small ? vh * 0.12 : Math.max(80, (vh - r.height) / 2.6));
          window.scrollTo({ top: Math.max(0, top), behavior: reduced() ? 'auto' : 'smooth' });
        }
        setMoving(true);
      }
      const r = el.getBoundingClientRect();
      const next = { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height) };
      const key = `${next.top}.${next.left}.${next.width}.${next.height}`;
      if (key !== last) {
        last = key;
        setRect(next);
      }
    };
    measure();
    const iv = setInterval(measure, 140);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, { passive: true });
    return () => {
      clearInterval(iv);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure);
    };
  }, [state.active, step, def]);

  // heading takes focus on each step so screen readers announce it
  useEffect(() => {
    if (state.active) headingRef.current?.focus({ preventScroll: true });
  }, [state.active, step]);

  const finish = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    markTourSeen();
    stopTour();
    setBusy(false);
  }, []);

  const go = useCallback((n: number) => {
    setBusy(false);
    setMoving(false);
    writeTour({ ...readTour(), active: true, step: Math.max(signedIn ? 1 : 0, Math.min(total - 1, n)) });
  }, [signedIn, total]);

  const next = async () => {
    if (step >= total - 1) return finish();
    setBusy(true);
    try {
      const ok = await def.beforeNext?.({ router, patientId: state.patientId, click: () => false, later: () => undefined, setBusy });
      if (ok === false) {
        setBusy(false);
        return;
      }
    } catch {
      /* the tour carries on even if an automation could not run */
    }
    go(step + 1);
  };

  // Esc skips; Tab stays inside the card
  useEffect(() => {
    if (!state.active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finish();
        return;
      }
      if (e.key !== 'Tab') return;
      const card = cardRef.current;
      if (!card) return;
      const items = Array.from(card.querySelectorAll<HTMLElement>('button:not([disabled]), [href], h2[tabindex]'));
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !card.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && (active === first || active === headingRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [state.active, finish]);

  // first-visit offer, on the landing page only, never over an active tour
  useEffect(() => {
    if (state.active || pathname !== '/' || hasSeenTour()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- hide the offer when it no longer applies
      setOffer(false);
      return;
    }
    const t = setTimeout(() => setOffer(true), 2200);
    return () => clearTimeout(t);
  }, [state.active, pathname]);

  // placement of the card
  const [cardH, setCardH] = useState(210);
  useLayoutEffect(() => {
    if (cardRef.current) setCardH(cardRef.current.offsetHeight);
  }, [step, state.active, busy]);

  if (offer && !state.active) {
    return (
      <aside className="tour-offer" aria-label="Guided tour" data-testid="tour-offer">
        <p><strong>New here?</strong> Take a 2-minute guided tour of the real app.</p>
        <div className="tour-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { markTourSeen(); setOffer(false); }}>Not now</button>
          <button type="button" className="btn btn-primary btn-sm" data-testid="tour-offer-start" onClick={() => { setOffer(false); startTour(signedIn); }}>Start the tour</button>
        </div>
      </aside>
    );
  }
  if (!state.active) return null;

  const pad = 8;
  const hole = rect && { top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 };
  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth;
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight;
  const cardW = Math.min(340, vw - 24);
  let style: React.CSSProperties | undefined;
  if (vw >= 640) {
    if (hole) {
      const below = vh - (hole.top + hole.height);
      const above = hole.top;
      const left = Math.max(12, Math.min(vw - cardW - 12, hole.left + Math.min(hole.width / 2, 120) - cardW / 2));
      if (below >= cardH + 28) style = { top: hole.top + hole.height + 14, left, width: cardW };
      else if (above >= cardH + 28) style = { top: hole.top - cardH - 14, left, width: cardW };
      else style = { bottom: 20, right: 20, width: cardW };
    } else style = { top: Math.max(80, vh / 2 - cardH / 2), left: vw / 2 - cardW / 2, width: cardW };
  }

  const isLast = step === total - 1;
  const minStep = signedIn ? 1 : 0;
  const position = step + 1;
  const count = total;

  return (
    <div className="tour-root" data-testid="tour">
      {hole ? (
        <div className={`tour-hole${moving ? ' moving' : ''}`} style={hole} onTransitionEnd={() => setMoving(false)} aria-hidden="true" />
      ) : (
        <div className="tour-dim" aria-hidden="true" />
      )}
      <div
        ref={cardRef}
        className={`tour-card${hole ? '' : ' tour-card-free'}`}
        style={style}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
      >
        <div className="tour-meta">
          <span data-testid="tour-count">{position} of {count}</span>
          <button type="button" className="tour-skip" onClick={finish} data-testid="tour-skip">Skip tour</button>
        </div>
        <h2 id="tour-title" ref={headingRef} tabIndex={-1} className="tour-title">{def.title}</h2>
        <p id="tour-body" className="tour-body">{def.body}</p>
        <div className="tour-foot">
          <div className="tour-dots" aria-hidden="true">
            {TOUR_STEPS.map((_, i) => <i key={i} className={i === step ? 'on' : i < step ? 'done' : ''} />)}
          </div>
          <div className="tour-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => go(step - 1)} disabled={step <= minStep || busy} data-testid="tour-back">Back</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={next} disabled={busy} data-testid="tour-next">
              {busy ? 'Working' : def.nextLabel ?? (isLast ? 'Finish' : 'Next')}
            </button>
          </div>
        </div>
        <p className="sr-only" role="status" aria-live="polite">Step {position} of {count}: {def.title}</p>
      </div>
    </div>
  );
}
