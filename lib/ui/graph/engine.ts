/**
 * GraphEngine: a small canvas renderer and interaction layer on top of d3-force.
 *
 * Design choices
 * - Canvas 2D, one draw pass per frame; the frame loop only runs while something moves
 *   (a tween, the simulation, a glow, a playback), so an idle graph costs nothing.
 * - Layout is seeded and incremental: nodes keep their positions when the hop changes; new nodes
 *   start next to a neighbour that is already on screen and the simulation is only gently reheated.
 * - Labels are collision managed in screen space each frame (priority order, greedy).
 * - Everything the pointer can do is also reachable from the keyboard (see onKeyDown).
 */
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import type { Selection, VEdge, VNode } from './types';
import { ENZYME_COLOR, SEVERITY_COLOR, SEVERITY_WEIGHT, normalizeSeverity } from './severity';

interface SimNode extends SimulationNodeDatum {
  id: string;
  data: VNode;
  x: number;
  y: number;
  r: number;
  appear: number; // 0..1 scale/opacity
  appearFrom: number; // time the entrance started
  leaving: boolean;
  leaveFrom: number;
  pinned: boolean;
  ring: { x: number; y: number } | null;
  degree: number;
  pulseAt: number;
}
interface SimEdge extends SimulationLinkDatum<SimNode> {
  id: string;
  data: VEdge;
  draw: number; // 0..1 progress
  drawFrom: number;
  delay: number;
  leaving: boolean;
  leaveFrom: number;
  glowAt: number; // time of the "first seen" glow; -1 none
  alpha: number;
}

export interface EngineOptions {
  onSelect?: (sel: Selection) => void;
  onHover?: (sel: Selection) => void;
  onAnnounce?: (text: string) => void;
  onPlayStep?: (step: number) => void;
  onPlayDone?: () => void;
  /** Plain mouse wheel zooms (explorer). When false only ctrl/cmd + wheel zooms. */
  captureWheel?: boolean;
  /** Dragging a node leaves it pinned where it was dropped. */
  pinOnDrag?: boolean;
  classTone?: (cls: string | null | undefined) => string | null;
  /** Highest zoom the automatic fit may use (the landing miniature wants to fill its frame). */
  maxFit?: number;
  /** A dotted line between two nodes that have no documented link: the absence is the story. */
  ghost?: { a: string; b: string; label: string } | null;
}

const TAU = Math.PI * 2;
const ease = (t: number) => 1 - Math.pow(1 - t, 3);
const easeBack = (t: number) => {
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const COLORS = {
  ward: '#0a1020',
  chart: '#0f1829',
  bench: '#152238',
  rule: '#26344b',
  bone: '#eef1f6',
  fog: '#a3adbd',
  mist: '#8e9ab0',
  enzyme: ENZYME_COLOR,
};

/** Quieter lines for weaker findings, so the Major ones read first. Emphasised edges are always full strength. */
function edgeOpacity(e: VEdge): number {
  if (!e.documented) return 0.85;
  if (e.type !== 'INTERACTS_WITH') return 0.7;
  const sev = normalizeSeverity(e.severity);
  return sev === 'Major' ? 1 : sev === 'Moderate' ? 0.82 : sev === 'Minor' ? 0.6 : 0.5;
}

/** Above this many nodes only the searched drugs, and whatever you hover or select, carry a label. */
const LABEL_ALL_MAX = 25;

export class GraphEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private opts: EngineOptions;
  private w = 600;
  private h = 400;
  private dpr = 1;
  private fontFamily = 'system-ui, sans-serif';
  private reduced = false;
  private mq: MediaQueryList | null = null;

  private nodes = new Map<string, SimNode>();
  private edges = new Map<string, SimEdge>();
  private cache = new Map<string, { x: number; y: number; pinned: boolean }>();
  private sim: Simulation<SimNode, SimulationLinkDatum<SimNode>> | null = null;
  private rand = mulberry32(20260101);

  private cam = { k: 1, x: 0, y: 0 };
  private camTarget: { k: number; x: number; y: number } | null = null;
  private camFrom: { k: number; x: number; y: number; t: number } | null = null;
  private userMoved = false;

  private selected: Selection = null;
  private hovered: Selection = null;
  private focusIdx = -1;
  private hoverDim = 0; // 0..1 eased
  private highlight: { nodes: Set<string>; edges: Set<string> } | null = null;
  private pulseEdges = new Map<string, number>(); // id -> end time
  private classFocus: string | null = null;

  private playback: { nodeIds: string[]; edgeIds: string[]; pos: number; playing: boolean; stepMs: number; last: number; lastStep: number } | null = null;

  /** A chain to run particles along, in walking order. Only drawn while the canvas is on screen. */
  private flow: { nodeIds: string[]; edgeIds: string[] } | null = null;
  private onScreen = true;

  private raf = 0;
  private running = false;
  private destroyed = false;
  private labelWidthCache = new Map<string, number>();

  // pointer state
  private pointers = new Map<number, { x: number; y: number }>();
  private drag: { type: 'node' | 'pan' | 'pinch'; id?: string; sx: number; sy: number; moved: boolean; camX: number; camY: number; dist?: number; k0?: number } | null = null;

  constructor(canvas: HTMLCanvasElement, opts: EngineOptions = {}) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    this.opts = opts;
    this.fontFamily = getComputedStyle(canvas).fontFamily || this.fontFamily;
    this.mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.reduced = this.mq.matches;
    this.mq.addEventListener?.('change', this.onMotionPref);

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('keydown', this.onKeyDown);
    canvas.addEventListener('dblclick', this.onDblClick);
  }

  /* ------------------------------------------------------------------ public API */

  setOptions(opts: Partial<EngineOptions>) {
    this.opts = { ...this.opts, ...opts };
  }

  resize(width: number, height: number, dpr = window.devicePixelRatio || 1) {
    this.w = Math.max(80, width);
    this.h = Math.max(80, height);
    this.dpr = Math.min(2, dpr);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.labelWidthCache.clear();
    if (!this.userMoved) this.fit(false);
    this.invalidate();
  }

  /** Replaces the visible graph. Retained nodes keep their place; new ones grow from a neighbour. */
  setData(nodes: VNode[], edges: VEdge[]) {
    const now = performance.now();
    const nextIds = new Set(nodes.map((n) => n.id));
    const nextEdgeIds = new Set(edges.map((e) => e.id));
    const first = this.nodes.size === 0;

    // leaving
    for (const n of this.nodes.values()) {
      if (!nextIds.has(n.id) && !n.leaving) {
        n.leaving = true;
        n.leaveFrom = now;
        this.cache.set(n.id, { x: n.x, y: n.y, pinned: n.pinned });
      }
    }
    for (const e of this.edges.values()) {
      if (!nextEdgeIds.has(e.id) && !e.leaving) {
        e.leaving = true;
        e.leaveFrom = now;
      }
    }

    // adjacency for placing newcomers
    const neighbours = new Map<string, string[]>();
    for (const e of edges) {
      (neighbours.get(e.source) ?? neighbours.set(e.source, []).get(e.source)!).push(e.target);
      (neighbours.get(e.target) ?? neighbours.set(e.target, []).get(e.target)!).push(e.source);
    }

    // ring slots for anchors (stable order by id)
    const anchors = nodes.filter((n) => n.anchor).sort((a, b) => a.id.localeCompare(b.id));
    const ringR = Math.min(this.w, this.h) * (anchors.length > 1 ? 0.3 : 0);
    // the ring takes the shape of the frame: wide on a desktop stage, tall on a phone
    const stretch = Math.min(1.5, Math.max(0.7, Math.sqrt(this.w / this.h)));
    const ringSlot = new Map<string, { x: number; y: number }>();
    anchors.forEach((a, i) => {
      const ang = -Math.PI / 2 + (i / Math.max(1, anchors.length)) * TAU;
      ringSlot.set(a.id, { x: Math.cos(ang) * ringR * 1.1 * stretch, y: Math.sin(ang) * ringR * 1.1 / stretch });
    });

    const entering: SimNode[] = [];
    for (const d of nodes) {
      let n = this.nodes.get(d.id);
      if (n) {
        n.data = d;
        if (n.leaving) {
          n.leaving = false;
          n.appearFrom = now;
        }
        continue;
      }
      const cached = this.cache.get(d.id);
      let x: number;
      let y: number;
      if (cached) {
        x = cached.x;
        y = cached.y;
      } else {
        const ring = ringSlot.get(d.id);
        const nbrs = (neighbours.get(d.id) ?? []).map((id) => this.nodes.get(id)).filter((m): m is SimNode => !!m && !m.leaving);
        const r = mulberry32(hash(d.id));
        if (ring && (first || !nbrs.length)) {
          x = ring.x + (r() - 0.5) * 20;
          y = ring.y + (r() - 0.5) * 20;
        } else if (nbrs.length) {
          const cx = nbrs.reduce((s, m) => s + m.x, 0) / nbrs.length;
          const cy = nbrs.reduce((s, m) => s + m.y, 0) / nbrs.length;
          const ang = r() * TAU;
          x = cx + Math.cos(ang) * 70;
          y = cy + Math.sin(ang) * 70;
        } else {
          const ang = r() * TAU;
          x = Math.cos(ang) * 160;
          y = Math.sin(ang) * 120;
        }
      }
      n = {
        id: d.id,
        data: d,
        x,
        y,
        vx: 0,
        vy: 0,
        r: nodeRadius(d),
        appear: this.reduced ? 1 : 0,
        appearFrom: now,
        leaving: false,
        leaveFrom: 0,
        pinned: cached?.pinned ?? false,
        ring: d.anchor ? ringSlot.get(d.id) ?? null : null,
        degree: 0,
        pulseAt: -1,
      };
      if (n.pinned) {
        n.fx = n.x;
        n.fy = n.y;
      }
      this.nodes.set(d.id, n);
      entering.push(n);
    }
    for (const n of this.nodes.values()) if (n.ring && !n.leaving) n.ring = ringSlot.get(n.id) ?? n.ring;

    // stagger: lower hop first, then by id
    entering.sort((a, b) => a.data.hop - b.data.hop || a.id.localeCompare(b.id));
    entering.forEach((n, i) => {
      n.appearFrom = now + Math.min(i, 24) * 55 + (first ? 0 : 120);
    });

    // edges
    const enteringEdges: SimEdge[] = [];
    for (const d of edges) {
      const ex = this.edges.get(d.id);
      if (ex) {
        ex.data = d;
        if (ex.leaving) ex.leaving = false;
        continue;
      }
      const s = this.nodes.get(d.source);
      const t = this.nodes.get(d.target);
      if (!s || !t) continue;
      const e: SimEdge = {
        id: d.id,
        data: d,
        source: s,
        target: t,
        draw: this.reduced ? 1 : 0,
        drawFrom: now,
        delay: 0,
        leaving: false,
        leaveFrom: 0,
        glowAt: -1,
        alpha: 1,
      };
      this.edges.set(d.id, e);
      enteringEdges.push(e);
    }
    enteringEdges.sort((a, b) => a.data.hop - b.data.hop || a.id.localeCompare(b.id));
    enteringEdges.forEach((e, i) => {
      e.delay = (first ? 250 : 380) + Math.min(i, 24) * 70;
      e.drawFrom = now + e.delay;
      const risky = e.data.documented ? !!e.data.severity : true;
      e.glowAt = risky && !this.reduced ? e.drawFrom + 450 : -1;
    });

    this.dropGone();
    this.rebuildSim(first ? 140 : 0);
    if (this.reduced) {
      this.settle(240);
    }
    if (!this.userMoved || first) this.fit(!first && !this.reduced);
    if (this.selected && !this.hasSelection(this.selected)) this.select(null);
    this.invalidate();
  }

  setSelected(sel: Selection) {
    this.selected = sel;
    this.invalidate();
  }
  setHighlight(h: { nodes: string[]; edges: string[] } | null) {
    this.highlight = h ? { nodes: new Set(h.nodes), edges: new Set(h.edges) } : null;
    this.invalidate();
  }
  setClassFocus(cls: string | null) {
    this.classFocus = cls;
    this.invalidate();
  }
  /** Pulses edges for a few seconds (used to show what a medication change added). */
  pulse(edgeIds: string[], ms = 3600) {
    if (this.reduced) return;
    const end = performance.now() + ms;
    edgeIds.forEach((id) => this.pulseEdges.set(id, end));
    this.invalidate();
  }
  pulseNode(id: string) {
    const n = this.nodes.get(id);
    if (n && !this.reduced) {
      n.pulseAt = performance.now();
      this.invalidate();
    }
  }
  pin(id: string, pinned: boolean) {
    const n = this.nodes.get(id);
    if (!n) return;
    n.pinned = pinned;
    n.fx = pinned ? n.x : null;
    n.fy = pinned ? n.y : null;
    this.cache.set(id, { x: n.x, y: n.y, pinned });
    this.invalidate();
  }
  isPinned(id: string) {
    return !!this.nodes.get(id)?.pinned;
  }
  pinnedIds(): string[] {
    return [...this.nodes.values()].filter((n) => n.pinned).map((n) => n.id);
  }
  zoomBy(factor: number) {
    this.userMoved = true;
    this.zoomAt(this.w / 2, this.h / 2, factor, true);
  }
  fitView() {
    this.userMoved = false;
    this.fit(true);
  }
  /** Moves the camera so a node is centred. */
  focusOn(id: string) {
    const n = this.nodes.get(id);
    if (!n) return;
    this.userMoved = true;
    this.tweenCam({ k: Math.max(this.cam.k, 1), x: this.w / 2 - n.x * Math.max(this.cam.k, 1), y: this.h / 2 - n.y * Math.max(this.cam.k, 1) });
  }

  /** Walks a chain: nodes and edges light up one step at a time. */
  play(nodeIds: string[], edgeIds: string[], stepMs = 1300) {
    this.playback = { nodeIds, edgeIds, pos: 0, playing: true, stepMs: this.reduced ? 1500 : stepMs, last: performance.now(), lastStep: -1 };
    this.opts.onPlayStep?.(0);
    this.invalidate();
  }
  pausePlayback() {
    if (this.playback) this.playback.playing = false;
    this.invalidate();
  }
  resumePlayback() {
    if (this.playback) {
      if (this.playback.pos >= this.playback.edgeIds.length) this.playback.pos = 0;
      this.playback.playing = true;
      this.playback.last = performance.now();
      this.invalidate();
    }
  }
  /** Jumps to a step (0 = only the first node lit). Pauses. */
  stepPlayback(step: number) {
    if (!this.playback) return;
    this.playback.pos = Math.max(0, Math.min(this.playback.edgeIds.length, step));
    this.playback.playing = false;
    this.opts.onPlayStep?.(Math.floor(this.playback.pos));
    this.invalidate();
  }
  stopPlayback() {
    this.playback = null;
    this.invalidate();
  }
  setFlow(flow: { nodeIds: string[]; edgeIds: string[] } | null) {
    this.flow = flow;
    this.invalidate();
  }
  setOnScreen(on: boolean) {
    this.onScreen = on;
    if (on) this.invalidate();
  }
  get playing() {
    return !!this.playback?.playing;
  }

  nodeIds(): string[] {
    return [...this.nodes.values()].filter((n) => !n.leaving).map((n) => n.id);
  }

  /** Reads the visible state for tests and for the accessible description. */
  stats() {
    const live = [...this.nodes.values()].filter((n) => !n.leaving);
    return { nodes: live.length, edges: [...this.edges.values()].filter((e) => !e.leaving).length, zoom: this.cam.k };
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.sim?.stop();
    const c = this.canvas;
    c.removeEventListener('pointerdown', this.onPointerDown);
    c.removeEventListener('pointermove', this.onPointerMove);
    c.removeEventListener('pointerup', this.onPointerUp);
    c.removeEventListener('pointercancel', this.onPointerUp);
    c.removeEventListener('pointerleave', this.onPointerLeave);
    c.removeEventListener('wheel', this.onWheel);
    c.removeEventListener('keydown', this.onKeyDown);
    c.removeEventListener('dblclick', this.onDblClick);
    this.mq?.removeEventListener?.('change', this.onMotionPref);
  }

  /* ------------------------------------------------------------------ simulation */

  private rebuildSim(prewarm: number) {
    this.sim?.stop();
    const live = [...this.nodes.values()].filter((n) => !n.leaving);
    for (const n of live) n.degree = 0;
    const links = [...this.edges.values()].filter((e) => !e.leaving);
    for (const l of links) {
      (l.source as SimNode).degree++;
      (l.target as SimNode).degree++;
    }
    const retained = new Map(live.map((n) => [n.id, { x: n.x, y: n.y, isNew: n.appear < 0.01 }]));
    const sim = forceSimulation<SimNode>(live)
      .randomSource(this.rand)
      .alphaDecay(0.045)
      .velocityDecay(0.42)
      .force(
        'link',
        forceLink<SimNode, SimulationLinkDatum<SimNode>>(links)
          .id((d) => (d as SimNode).id)
          .distance((l) => {
            const e = (l as SimEdge).data;
            if (!e.documented) return 78;
            return e.type === 'INTERACTS_WITH' ? 104 : 82;
          })
          .strength((l) => ((l as SimEdge).data.documented ? 0.5 : 0.28))
      )
      .force('charge', forceManyBody<SimNode>().strength((d) => (d.data.kind === 'drug' ? -300 : -190)).distanceMax(460))
      .force('collide', forceCollide<SimNode>().radius((d) => d.r + 18).strength(0.85))
      .force('x', forceX<SimNode>((d) => d.ring?.x ?? 0).strength((d) => (d.ring ? 0.1 : 0.028)))
      .force('y', forceY<SimNode>((d) => d.ring?.y ?? 0).strength((d) => (d.ring ? 0.1 : 0.028)))
      .force('stay', () => {
        // Nodes that were already placed are held loosely, so an expansion does not re-shuffle the picture.
        for (const n of live) {
          const r = retained.get(n.id);
          if (r && !r.isNew && sim.alpha() < 0.6) {
            n.vx = (n.vx ?? 0) + (r.x - n.x) * 0.012;
            n.vy = (n.vy ?? 0) + (r.y - n.y) * 0.012;
          }
        }
      })
      .alpha(prewarm ? 1 : 0.38)
      .alphaTarget(0)
      .stop();
    this.sim = sim;
    for (let i = 0; i < prewarm; i++) sim.tick();
  }

  private settle(ticks: number) {
    const sim = this.sim;
    if (!sim) return;
    sim.alpha(0.6);
    for (let i = 0; i < ticks && sim.alpha() > 0.02; i++) sim.tick();
    for (const n of this.nodes.values()) {
      this.cache.set(n.id, { x: n.x, y: n.y, pinned: n.pinned });
      n.appear = n.leaving ? 0 : 1;
    }
    this.fit(false);
  }

  private dropGone() {
    for (const [id, n] of this.nodes) {
      if (n.leaving && this.reduced) this.nodes.delete(id);
    }
    for (const [id, e] of this.edges) {
      if (e.leaving && this.reduced) this.edges.delete(id);
    }
  }

  /* ------------------------------------------------------------------ camera */

  private bounds() {
    const live = [...this.nodes.values()].filter((n) => !n.leaving);
    if (!live.length) return null;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const n of live) {
      x0 = Math.min(x0, n.x - n.r - 40);
      y0 = Math.min(y0, n.y - n.r - 26);
      x1 = Math.max(x1, n.x + n.r + 40);
      y1 = Math.max(y1, n.y + n.r + 30);
    }
    return { x0, y0, x1, y1 };
  }

  private fit(animate: boolean) {
    const b = this.bounds();
    if (!b) return;
    const pad = 28;
    const bw = Math.max(120, b.x1 - b.x0);
    const bh = Math.max(120, b.y1 - b.y0);
    const k = Math.min(this.opts.maxFit ?? 1.5, Math.max(0.2, Math.min((this.w - pad * 2) / bw, (this.h - pad * 2) / bh)));
    const target = { k, x: this.w / 2 - ((b.x0 + b.x1) / 2) * k, y: this.h / 2 - ((b.y0 + b.y1) / 2) * k };
    if (animate && !this.reduced) this.tweenCam(target);
    else {
      this.cam = target;
      this.camTarget = null;
    }
  }

  private tweenCam(target: { k: number; x: number; y: number }) {
    if (this.reduced) {
      this.cam = target;
      this.camTarget = null;
    } else {
      this.camFrom = { ...this.cam, t: performance.now() };
      this.camTarget = target;
    }
    this.invalidate();
  }

  private zoomAt(sx: number, sy: number, factor: number, animate = false) {
    const k = Math.min(3.2, Math.max(0.2, this.cam.k * factor));
    const f = k / this.cam.k;
    const target = { k, x: sx - (sx - this.cam.x) * f, y: sy - (sy - this.cam.y) * f };
    if (animate) this.tweenCam(target);
    else {
      this.cam = target;
      this.camTarget = null;
    }
    this.invalidate();
  }

  private toWorld(sx: number, sy: number) {
    return { x: (sx - this.cam.x) / this.cam.k, y: (sy - this.cam.y) / this.cam.k };
  }

  /* ------------------------------------------------------------------ hit testing */

  private hit(sx: number, sy: number): Selection {
    const p = this.toWorld(sx, sy);
    let best: SimNode | null = null;
    let bestD = Infinity;
    for (const n of this.nodes.values()) {
      if (n.leaving || n.appear < 0.4) continue;
      const d = Math.hypot(n.x - p.x, n.y - p.y);
      if (d <= n.r + 6 / this.cam.k && d < bestD) {
        best = n;
        bestD = d;
      }
    }
    if (best) return { type: 'node', id: best.id };
    let bestE: SimEdge | null = null;
    let bestED = 7 / this.cam.k;
    for (const e of this.edges.values()) {
      if (e.leaving || e.draw < 0.5) continue;
      const s = e.source as SimNode;
      const t = e.target as SimNode;
      const d = distToSegment(p.x, p.y, s.x, s.y, t.x, t.y);
      if (d < bestED) {
        bestED = d;
        bestE = e;
      }
    }
    return bestE ? { type: 'edge', id: bestE.id } : null;
  }

  private hasSelection(s: NonNullable<Selection>) {
    return s.type === 'node' ? !!this.nodes.get(s.id) && !this.nodes.get(s.id)!.leaving : !!this.edges.get(s.id) && !this.edges.get(s.id)!.leaving;
  }

  /* ------------------------------------------------------------------ input */

  private local(ev: PointerEvent | WheelEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  private onMotionPref = () => {
    this.reduced = !!this.mq?.matches;
  };

  private onPointerDown = (ev: PointerEvent) => {
    const p = this.local(ev);
    this.canvas.setPointerCapture?.(ev.pointerId);
    this.pointers.set(ev.pointerId, p);
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.drag = { type: 'pinch', sx: (a.x + b.x) / 2, sy: (a.y + b.y) / 2, moved: true, camX: this.cam.x, camY: this.cam.y, dist: Math.hypot(a.x - b.x, a.y - b.y), k0: this.cam.k };
      return;
    }
    const hit = this.hit(p.x, p.y);
    if (hit?.type === 'node') {
      const n = this.nodes.get(hit.id)!;
      this.drag = { type: 'node', id: hit.id, sx: p.x, sy: p.y, moved: false, camX: this.cam.x, camY: this.cam.y };
      n.fx = n.x;
      n.fy = n.y;
    } else {
      this.drag = { type: 'pan', sx: p.x, sy: p.y, moved: false, camX: this.cam.x, camY: this.cam.y };
    }
    this.canvas.focus({ preventScroll: true });
  };

  private onPointerMove = (ev: PointerEvent) => {
    const p = this.local(ev);
    if (this.pointers.has(ev.pointerId)) this.pointers.set(ev.pointerId, p);
    const d = this.drag;
    if (!d) {
      const h = this.hit(p.x, p.y);
      const changed = (h?.id ?? null) !== (this.hovered?.id ?? null);
      if (changed) {
        this.hovered = h;
        this.canvas.style.cursor = h ? (h.type === 'node' ? 'grab' : 'pointer') : 'default';
        this.opts.onHover?.(h);
        this.invalidate();
      }
      return;
    }
    if (d.type === 'pinch' && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const k = Math.min(3.2, Math.max(0.2, (d.k0 ?? 1) * (dist / (d.dist || 1))));
      const f = k / this.cam.k;
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      this.cam = { k, x: cx - (cx - this.cam.x) * f, y: cy - (cy - this.cam.y) * f };
      this.userMoved = true;
      this.invalidate();
      return;
    }
    const dx = p.x - d.sx;
    const dy = p.y - d.sy;
    if (!d.moved && Math.hypot(dx, dy) > 4) d.moved = true;
    if (!d.moved) return;
    if (d.type === 'node' && d.id) {
      const n = this.nodes.get(d.id);
      if (n) {
        const w = this.toWorld(p.x, p.y);
        n.fx = w.x;
        n.fy = w.y;
        this.canvas.style.cursor = 'grabbing';
        this.sim?.alphaTarget(0.22).restart().stop();
        this.reheat(0.22);
      }
    } else if (d.type === 'pan') {
      this.cam = { ...this.cam, x: d.camX + dx, y: d.camY + dy };
      this.userMoved = true;
      this.camTarget = null;
      this.canvas.style.cursor = 'grabbing';
      this.invalidate();
    }
  };

  private onPointerUp = (ev: PointerEvent) => {
    this.pointers.delete(ev.pointerId);
    const d = this.drag;
    if (this.pointers.size > 0 && d?.type === 'pinch') return;
    this.drag = null;
    if (!d) return;
    if (d.type === 'node' && d.id) {
      const n = this.nodes.get(d.id);
      if (n) {
        if (d.moved) {
          if (this.opts.pinOnDrag) {
            n.pinned = true;
            this.cache.set(n.id, { x: n.x, y: n.y, pinned: true });
          } else if (!n.pinned) {
            n.fx = null;
            n.fy = null;
          }
          this.sim?.alphaTarget(0);
          this.opts.onAnnounce?.(`${n.data.label} moved${n.pinned ? ' and pinned' : ''}.`);
        } else {
          if (!n.pinned) {
            n.fx = null;
            n.fy = null;
          }
          this.select({ type: 'node', id: n.id });
        }
      }
    } else if (d.type === 'pan' && !d.moved) {
      const p = this.local(ev);
      const h = this.hit(p.x, p.y);
      this.select(h);
    }
    this.canvas.style.cursor = this.hovered ? 'pointer' : 'default';
    this.invalidate();
  };

  private onPointerLeave = () => {
    if (this.drag) return;
    if (this.hovered) {
      this.hovered = null;
      this.opts.onHover?.(null);
      this.invalidate();
    }
  };

  private onDblClick = (ev: MouseEvent) => {
    const r = this.canvas.getBoundingClientRect();
    const h = this.hit(ev.clientX - r.left, ev.clientY - r.top);
    if (h?.type === 'node') {
      const n = this.nodes.get(h.id);
      if (n) {
        this.pin(n.id, !n.pinned);
        this.opts.onAnnounce?.(`${n.data.label} ${n.pinned ? 'pinned' : 'unpinned'}.`);
      }
    }
  };

  private onWheel = (ev: WheelEvent) => {
    if (!this.opts.captureWheel && !(ev.ctrlKey || ev.metaKey)) return;
    ev.preventDefault();
    const p = this.local(ev);
    this.userMoved = true;
    this.zoomAt(p.x, p.y, Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0015)));
  };

  private ordered(): SimNode[] {
    return [...this.nodes.values()]
      .filter((n) => !n.leaving)
      .sort((a, b) => a.data.hop - b.data.hop || a.data.label.localeCompare(b.data.label));
  }

  private onKeyDown = (ev: KeyboardEvent) => {
    const list = this.ordered();
    if (!list.length) return;
    const move = (delta: number) => {
      this.focusIdx = (this.focusIdx + delta + list.length) % list.length;
      const n = list[this.focusIdx];
      this.hovered = { type: 'node', id: n.id };
      this.opts.onHover?.(this.hovered);
      const nbrs = [...this.edges.values()].filter((e) => !e.leaving && ((e.source as SimNode).id === n.id || (e.target as SimNode).id === n.id)).length;
      this.opts.onAnnounce?.(`${n.data.label}, ${n.data.kind}${n.data.anchor ? ', prescribed' : ''}, ${nbrs} connection${nbrs === 1 ? '' : 's'}. Press Enter to open details.`);
      this.invalidate();
    };
    switch (ev.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        ev.preventDefault();
        move(1);
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        ev.preventDefault();
        move(-1);
        break;
      case 'Enter':
      case ' ': {
        ev.preventDefault();
        const n = list[Math.max(0, this.focusIdx)];
        if (this.focusIdx < 0) this.focusIdx = 0;
        this.select({ type: 'node', id: n.id });
        break;
      }
      case 'Escape':
        this.select(null);
        this.hovered = null;
        this.focusIdx = -1;
        this.opts.onHover?.(null);
        this.invalidate();
        break;
      case '+':
      case '=':
        ev.preventDefault();
        this.zoomBy(1.25);
        break;
      case '-':
      case '_':
        ev.preventDefault();
        this.zoomBy(0.8);
        break;
      case '0':
        ev.preventDefault();
        this.fitView();
        break;
      case 'p':
      case 'P': {
        const n = list[this.focusIdx];
        if (n) {
          this.pin(n.id, !n.pinned);
          this.opts.onAnnounce?.(`${n.data.label} ${n.pinned ? 'pinned' : 'unpinned'}.`);
        }
        break;
      }
    }
  };

  private select(sel: Selection) {
    this.selected = sel;
    this.opts.onSelect?.(sel);
    this.invalidate();
  }

  private reheat(alpha: number) {
    if (!this.sim) return;
    this.sim.alpha(Math.max(this.sim.alpha(), alpha));
    this.invalidate();
  }

  /* ------------------------------------------------------------------ frame loop */

  invalidate() {
    if (this.destroyed || this.running) return;
    this.running = true;
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    this.running = false;
    if (this.destroyed) return;
    const busy = this.update(now);
    this.draw(now);
    const flowing = !!this.flow && this.onScreen && !this.reduced;
    if (flowing) this.drawFlow(now);
    if (busy || flowing) this.invalidate();
  };

  /** Advances tweens and the simulation. Returns true while anything is still moving. */
  private update(now: number): boolean {
    let busy = false;
    const sim = this.sim;
    if (sim && (sim.alpha() > 0.02 || this.drag?.type === 'node')) {
      sim.tick();
      busy = true;
      if (sim.alpha() <= 0.02) {
        for (const n of this.nodes.values()) this.cache.set(n.id, { x: n.x, y: n.y, pinned: n.pinned });
        // the layout has just settled: frame the final shape, not the half-spread one
        if (!this.userMoved && !this.drag) this.fit(true);
      }
    }
    // appear / leave
    for (const [id, n] of this.nodes) {
      if (n.leaving) {
        const t = this.reduced ? 1 : Math.min(1, (now - n.leaveFrom) / 260);
        n.appear = 1 - t;
        if (t >= 1) {
          this.nodes.delete(id);
          this.sim?.nodes([...this.nodes.values()].filter((m) => !m.leaving));
        } else busy = true;
      } else if (n.appear < 1) {
        const t = Math.max(0, Math.min(1, (now - n.appearFrom) / 480));
        n.appear = this.reduced ? 1 : t;
        if (t < 1) busy = true;
      }
      if (n.pulseAt > 0 && now - n.pulseAt < 1600) busy = true;
    }
    for (const [id, e] of this.edges) {
      if (e.leaving) {
        const t = this.reduced ? 1 : Math.min(1, (now - e.leaveFrom) / 220);
        e.alpha = 1 - t;
        if (t >= 1) this.edges.delete(id);
        else busy = true;
      } else {
        e.alpha = 1;
        if (e.draw < 1) {
          const t = Math.max(0, Math.min(1, (now - e.drawFrom) / 520));
          e.draw = this.reduced ? 1 : ease(t);
          if (t < 1) busy = true;
        }
        if (e.glowAt > 0 && now - e.glowAt < 1500) busy = true;
      }
    }
    for (const [id, end] of this.pulseEdges) {
      if (now > end) this.pulseEdges.delete(id);
      else busy = true;
    }
    // hover dimming ease
    const wantDim = this.hovered || this.classFocus ? 1 : 0;
    if (Math.abs(this.hoverDim - wantDim) > 0.01) {
      this.hoverDim += (wantDim - this.hoverDim) * (this.reduced ? 1 : 0.28);
      busy = true;
    } else this.hoverDim = wantDim;
    // camera tween
    if (this.camTarget && this.camFrom) {
      const t = Math.min(1, (now - this.camFrom.t) / 520);
      const e = ease(t);
      this.cam = {
        k: this.camFrom.k + (this.camTarget.k - this.camFrom.k) * e,
        x: this.camFrom.x + (this.camTarget.x - this.camFrom.x) * e,
        y: this.camFrom.y + (this.camTarget.y - this.camFrom.y) * e,
      };
      if (t >= 1) {
        this.camTarget = null;
        this.camFrom = null;
      } else busy = true;
    } else if (!this.userMoved && this.sim && this.sim.alpha() > 0.02 && !this.drag) {
      // while the layout is still settling, keep it framed
      this.fit(false);
    }
    // playback
    const pb = this.playback;
    if (pb) {
      if (pb.playing) {
        const dt = now - pb.last;
        pb.pos = Math.min(pb.edgeIds.length, pb.pos + dt / pb.stepMs);
        const step = Math.floor(pb.pos);
        if (step !== pb.lastStep) {
          pb.lastStep = step;
          this.opts.onPlayStep?.(step);
        }
        if (pb.pos >= pb.edgeIds.length) {
          pb.playing = false;
          this.opts.onPlayDone?.();
        }
        busy = true;
      }
      pb.last = now;
    }
    return busy;
  }

  /* ------------------------------------------------------------------ drawing */

  /** Small dots travelling the chain from one end to the other, each in the colour of the link it is on. */
  private drawFlow(now: number) {
    const flow = this.flow;
    if (!flow) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const count = flow.edgeIds.length;
    const dots = count * 2;
    for (let i = 0; i < dots; i++) {
      const pos = ((now / 900 + (i * count) / dots) % count + count) % count;
      const seg = Math.floor(pos);
      const t = pos - seg;
      const a = this.nodes.get(flow.nodeIds[seg]);
      const b = this.nodes.get(flow.nodeIds[seg + 1]);
      const e = this.edges.get(flow.edgeIds[seg]);
      if (!a || !b || !e || e.leaving) continue;
      const x = (a.x + (b.x - a.x) * t) * this.cam.k + this.cam.x;
      const y = (a.y + (b.y - a.y) * t) * this.cam.k + this.cam.y;
      ctx.beginPath();
      ctx.arc(x, y, 3.6, 0, TAU);
      ctx.fillStyle = e.data.documented ? SEVERITY_COLOR[normalizeSeverity(e.data.severity)] : ENZYME_COLOR;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#eef1f6';
      ctx.stroke();
    }
    ctx.restore();
  }

  private measure(text: string, font: string): number {
    const key = `${font}|${text}`;
    let w = this.labelWidthCache.get(key);
    if (w == null) {
      this.ctx.font = font;
      w = this.ctx.measureText(text).width;
      this.labelWidthCache.set(key, w);
    }
    return w;
  }

  private neighbourhoodOf(id: string, kind: 'node' | 'edge') {
    const nodes = new Set<string>();
    const edges = new Set<string>();
    if (kind === 'node') {
      nodes.add(id);
      for (const e of this.edges.values()) {
        if (e.leaving) continue;
        const s = (e.source as SimNode).id;
        const t = (e.target as SimNode).id;
        if (s === id || t === id) {
          edges.add(e.id);
          nodes.add(s);
          nodes.add(t);
        }
      }
    } else {
      const e = this.edges.get(id);
      if (e) {
        edges.add(id);
        nodes.add((e.source as SimNode).id);
        nodes.add((e.target as SimNode).id);
      }
    }
    return { nodes, edges };
  }

  private draw(now: number) {
    const ctx = this.ctx;
    const { w, h, dpr, cam } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // dotted chart paper that travels with the camera
    const sp = 28 * Math.min(1.4, Math.max(0.6, cam.k));
    ctx.fillStyle = 'rgba(154,171,189,0.13)';
    const ox = ((cam.x % sp) + sp) % sp;
    const oy = ((cam.y % sp) + sp) % sp;
    for (let x = ox; x < w; x += sp) for (let y = oy; y < h; y += sp) ctx.fillRect(x - 0.6, y - 0.6, 1.2, 1.2);

    ctx.save();
    ctx.setTransform(dpr * cam.k, 0, 0, dpr * cam.k, dpr * cam.x, dpr * cam.y);

    // emphasis sets
    const focus = this.hovered ?? this.selected;
    let emph: { nodes: Set<string>; edges: Set<string> } | null = null;
    if (this.playback) {
      const pb = this.playback;
      const lit = Math.floor(pb.pos);
      emph = { nodes: new Set(pb.nodeIds.slice(0, lit + 1)), edges: new Set(pb.edgeIds.slice(0, lit)) };
    } else if (this.classFocus) {
      const nn = new Set<string>();
      for (const n of this.nodes.values()) if (n.data.therapeuticClass === this.classFocus || n.data.anchor) nn.add(n.id);
      emph = { nodes: nn, edges: new Set() };
    } else if (focus) emph = this.neighbourhoodOf(focus.id, focus.type);
    else if (this.highlight) emph = this.highlight;
    const dimAmount = this.playback ? 1 : this.hovered || this.classFocus ? this.hoverDim : this.highlight || this.selected ? 1 : 0;

    const dimmedNode = (id: string) => (emph && dimAmount ? (emph.nodes.has(id) ? 1 : 1 - 0.78 * dimAmount) : 1);
    const dimmedEdge = (id: string) => (emph && dimAmount ? (emph.edges.has(id) ? 1 : 1 - 0.85 * dimAmount) : 1);

    // the link that is missing
    const gh = this.opts.ghost;
    if (gh) {
      const a = this.nodes.get(gh.a);
      const b = this.nodes.get(gh.b);
      if (a && b && a.appear > 0.5 && b.appear > 0.5) {
        ctx.save();
        ctx.strokeStyle = 'rgba(154,171,189,0.55)';
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.setLineDash([0.1, 7]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    // edges
    const edgeList = [...this.edges.values()].sort((a, b) => sevW(a.data) - sevW(b.data));
    for (const e of edgeList) this.drawEdge(ctx, e, now, dimmedEdge(e.id), emph?.edges.has(e.id) ?? false);

    // playback traveller
    if (this.playback) this.drawTraveller(ctx, now);

    // nodes
    const nodeList = [...this.nodes.values()].sort((a, b) => Number(a.data.anchor) - Number(b.data.anchor));
    for (const n of nodeList) this.drawNode(ctx, n, now, dimmedNode(n.id), emph?.nodes.has(n.id) ?? false);
    ctx.restore();

    // labels in screen space
    this.drawLabels(ctx, emph, dimAmount);
    if (gh) {
      const a = this.nodes.get(gh.a);
      const b = this.nodes.get(gh.b);
      if (a && b && a.appear > 0.5 && b.appear > 0.5) {
        const mx = cam.x + ((a.x + b.x) / 2) * cam.k;
        const my = cam.y + ((a.y + b.y) / 2) * cam.k;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.font = `italic 500 12px ${this.fontFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const tw = ctx.measureText(gh.label).width;
        ctx.fillStyle = 'rgba(10,16,32,0.88)';
        roundRect(ctx, mx - tw / 2 - 7, my - 11, tw + 14, 22, 6);
        ctx.fill();
        ctx.fillStyle = COLORS.fog;
        ctx.fillText(gh.label, mx, my + 0.5);
        ctx.textAlign = 'left';
      }
    }
  }

  private edgeStyle(e: SimEdge) {
    const d = e.data;
    if (!d.documented) return { color: COLORS.enzyme, width: 1.9, dash: [6, 5] as number[], arrow: false, marker: null as null | string };
    if (d.type === 'INTERACTS_WITH') {
      const sev = normalizeSeverity(d.severity);
      return { color: SEVERITY_COLOR[sev], width: SEVERITY_WEIGHT[sev], dash: [] as number[], arrow: false, marker: sev };
    }
    return { color: '#8a9bb0', width: 1.5, dash: [] as number[], arrow: true, marker: null };
  }

  private drawEdge(ctx: CanvasRenderingContext2D, e: SimEdge, now: number, dim: number, emphasised: boolean) {
    const s = e.source as SimNode;
    const t = e.target as SimNode;
    const vis = Math.min(s.appear, t.appear);
    if (e.draw <= 0 || vis <= 0.05) return;
    const st = this.edgeStyle(e);
    const sx = s.x;
    const sy = s.y;
    const ex = sx + (t.x - sx) * e.draw;
    const ey = sy + (t.y - sy) * e.draw;
    const alpha = e.alpha * dim * Math.min(1, vis + 0.2) * (emphasised || e.data.betweenCenters ? 1 : edgeOpacity(e.data));
    ctx.globalAlpha = alpha;
    if (e.data.betweenCenters && dim > 0.5) {
      // outlined: a soft halo so the link between two searched drugs reads at a glance
      ctx.strokeStyle = st.color;
      ctx.globalAlpha = alpha * 0.22;
      ctx.lineWidth = st.width + 8;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.globalAlpha = alpha;
    }
    ctx.lineCap = 'round';

    // one-time glow when a risk edge is first seen, plus pulses for "new" edges
    const pulseEnd = this.pulseEdges.get(e.id);
    let glow = 0;
    if (e.glowAt > 0 && now >= e.glowAt && now - e.glowAt < 1500) glow = Math.sin(((now - e.glowAt) / 1500) * Math.PI);
    if (pulseEnd) glow = Math.max(glow, 0.5 + 0.5 * Math.sin(now / 170));
    if (glow > 0.02) {
      ctx.strokeStyle = st.color;
      ctx.globalAlpha = alpha * 0.35 * glow;
      ctx.lineWidth = st.width + 9 * glow;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.globalAlpha = alpha;
    }

    ctx.strokeStyle = st.color;
    ctx.lineWidth = st.width + (emphasised && dim === 1 ? 0.8 : 0);
    ctx.setLineDash(st.dash);
    if (st.dash.length && emphasised) ctx.lineDashOffset = -(now / 60) % 22;
    else ctx.lineDashOffset = 0;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.setLineDash([]);

    if (e.draw > 0.98) {
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const len = Math.hypot(dx, dy) || 1;
      if (st.arrow) {
        // INHIBITS ends in a bar; the other documented mechanisms end in an arrowhead.
        const ux = dx / len;
        const uy = dy / len;
        const tx = t.x - ux * (t.r + 3);
        const ty = t.y - uy * (t.r + 3);
        ctx.fillStyle = st.color;
        ctx.strokeStyle = st.color;
        if (e.data.type === 'INHIBITS') {
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(tx - uy * 6, ty + ux * 6);
          ctx.lineTo(tx + uy * 6, ty - ux * 6);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(tx - ux * 9 - uy * 4.5, ty - uy * 9 + ux * 4.5);
          ctx.lineTo(tx - ux * 9 + uy * 4.5, ty - uy * 9 - ux * 4.5);
          ctx.closePath();
          ctx.fill();
        }
      }
      if (st.marker && len > 56) {
        drawMarker(ctx, st.marker, (s.x + t.x) / 2, (s.y + t.y) / 2, st.color, COLORS.ward);
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawTraveller(ctx: CanvasRenderingContext2D, now: number) {
    const pb = this.playback;
    if (!pb || pb.edgeIds.length === 0) return;
    const i = Math.min(pb.edgeIds.length - 1, Math.floor(pb.pos));
    const frac = pb.pos >= pb.edgeIds.length ? 1 : pb.pos - Math.floor(pb.pos);
    const e = this.edges.get(pb.edgeIds[i]);
    if (!e) return;
    const from = this.nodes.get(pb.nodeIds[i]);
    const to = this.nodes.get(pb.nodeIds[i + 1]);
    if (!from || !to) return;
    const x = from.x + (to.x - from.x) * ease(frac);
    const y = from.y + (to.y - from.y) * ease(frac);
    const col = this.edgeStyle(e).color;
    ctx.globalAlpha = 1;
    ctx.fillStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(x, y, 5.5, 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = COLORS.bone;
    ctx.beginPath();
    ctx.arc(x, y, 2.4, 0, TAU);
    ctx.fill();
    void now;
  }

  private drawNode(ctx: CanvasRenderingContext2D, n: SimNode, now: number, dim: number, emphasised: boolean) {
    if (n.appear <= 0.01) return;
    const sc = this.reduced ? 1 : easeBack(Math.min(1, n.appear));
    const r = n.r * Math.max(0.01, sc);
    ctx.globalAlpha = Math.min(1, n.appear * 1.6) * dim;
    const d = n.data;
    const tone = this.opts.classTone?.(d.therapeuticClass) ?? null;

    // pulse ring (first appearance of an anchor, or a changed node)
    if (n.pulseAt > 0 && now - n.pulseAt < 1600) {
      const t = (now - n.pulseAt) / 1600;
      ctx.strokeStyle = COLORS.bone;
      ctx.globalAlpha = (1 - t) * 0.7 * dim;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r + 4 + t * 22, 0, TAU);
      ctx.stroke();
      ctx.globalAlpha = Math.min(1, n.appear * 1.6) * dim;
    }

    if (d.anchor && dim > 0.5) {
      const g = ctx.createRadialGradient(n.x, n.y, r * 0.8, n.x, n.y, r * (emphasised ? 3.4 : 2.6));
      g.addColorStop(0, emphasised ? 'rgba(238,241,246,0.3)' : 'rgba(238,241,246,0.14)');
      g.addColorStop(1, 'rgba(238,241,246,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r * (emphasised ? 3.4 : 2.6), 0, TAU);
      ctx.fill();
    }
    if (!d.anchor && d.kind === 'drug' && tone && dim > 0.5) {
      // a soft glow in the class colour, no blur filter (cheap)
      const g = ctx.createRadialGradient(n.x, n.y, r * 0.6, n.x, n.y, r * (emphasised ? 2.8 : 2.1));
      g.addColorStop(0, hexA(tone, emphasised ? 0.4 : 0.22));
      g.addColorStop(1, hexA(tone, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r * (emphasised ? 2.8 : 2.1), 0, TAU);
      ctx.fill();
    }
    ctx.lineWidth = 2;
    if (d.kind === 'enzyme' || d.kind === 'transporter') {
      ctx.fillStyle = '#2a2145';
      ctx.strokeStyle = COLORS.enzyme;
      ctx.beginPath();
      if (d.kind === 'enzyme') polygon(ctx, n.x, n.y, r, 6, Math.PI / 6);
      else roundRect(ctx, n.x - r * 0.9, n.y - r * 0.9, r * 1.8, r * 1.8, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = COLORS.enzyme;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r * 0.28, 0, TAU);
      ctx.fill();
    } else if (d.kind === 'effect') {
      ctx.fillStyle = COLORS.chart;
      ctx.strokeStyle = COLORS.fog;
      ctx.beginPath();
      polygon(ctx, n.x, n.y, r, 3, -Math.PI / 2);
      ctx.fill();
      ctx.stroke();
    } else if (d.anchor) {
      ctx.fillStyle = COLORS.bone;
      ctx.strokeStyle = tone ?? COLORS.ward;
      ctx.lineWidth = tone ? 3 : 2;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, TAU);
      ctx.fill();
      ctx.stroke();
      // pill glyph: a drug, not a dot
      ctx.save();
      ctx.translate(n.x, n.y);
      ctx.rotate(-0.6);
      ctx.fillStyle = COLORS.ward;
      roundRect(ctx, -r * 0.5, -r * 0.2, r, r * 0.4, r * 0.2);
      ctx.fill();
      ctx.fillStyle = COLORS.bone;
      ctx.fillRect(-r * 0.03, -r * 0.2, r * 0.06, r * 0.4);
      ctx.restore();
    } else {
      ctx.fillStyle = COLORS.chart;
      ctx.strokeStyle = tone ?? COLORS.fog;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }

    if (n.pinned) {
      ctx.fillStyle = COLORS.bone;
      ctx.strokeStyle = COLORS.ward;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(n.x + r * 0.78, n.y - r * 0.78, 3.6, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
    const isSel = this.selected?.type === 'node' && this.selected.id === n.id;
    const isFocus = this.hovered?.type === 'node' && this.hovered.id === n.id;
    if (isSel || (isFocus && this.focusIdx >= 0)) {
      ctx.strokeStyle = COLORS.bone;
      ctx.lineWidth = 2;
      ctx.setLineDash(isSel ? [] : [3, 3]);
      ctx.beginPath();
      ctx.arc(n.x, n.y, r + 5, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
  }

  private drawLabels(ctx: CanvasRenderingContext2D, emph: { nodes: Set<string>; edges: Set<string> } | null, dimAmount: number) {
    const { cam } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const list = [...this.nodes.values()].filter((n) => n.appear > 0.5);
    const hovId = this.hovered?.type === 'node' ? this.hovered.id : null;
    const selId = this.selected?.type === 'node' ? this.selected.id : null;
    const prio = (n: SimNode) =>
      (n.id === hovId ? 1000 : 0) + (n.id === selId ? 900 : 0) + (emph?.nodes.has(n.id) && dimAmount ? 400 : 0) + (n.data.anchor ? 300 : 0) + (n.data.kind !== 'drug' ? 120 : 0) + n.degree * 6 - n.data.hop;
    list.sort((a, b) => prio(b) - prio(a));
    const placed: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    const lowZoom = cam.k < 0.55;
    // node discs also block labels
    const discs = list.map((n) => ({ x: cam.x + n.x * cam.k, y: cam.y + n.y * cam.k, r: (n.r + 3) * cam.k }));
    const maxLabels = list.length > 90 ? 70 : 999;
    let count = 0;
    for (const n of list) {
      const forced = n.id === hovId || n.id === selId || (this.playback ? emph?.nodes.has(n.id) : false);
      if (!forced && !n.data.anchor && lowZoom) continue;
      if (!forced && !n.data.anchor && list.length > LABEL_ALL_MAX && !(emph?.nodes.has(n.id) && dimAmount)) continue;
      if (!forced && count >= maxLabels) continue;
      const fs = n.data.anchor ? 13 : 12;
      const font = `${n.data.anchor ? 600 : 500} ${fs}px ${this.fontFamily}`;
      const text = n.data.label.length > 24 ? `${n.data.label.slice(0, 23)}...` : n.data.label;
      const tw = this.measure(text, font);
      const sx = cam.x + n.x * cam.k;
      const sy = cam.y + n.y * cam.k;
      const rr = (n.r + 5) * Math.min(1.3, Math.max(0.7, cam.k));
      const cands = [
        { x: sx - tw / 2, y: sy + rr + 8 },
        { x: sx - tw / 2, y: sy - rr - 8 },
        { x: sx + rr + 2, y: sy },
        { x: sx - rr - 2 - tw, y: sy },
        { x: sx + rr * 0.7, y: sy + rr + 8 },
        { x: sx - tw - rr * 0.7, y: sy - rr - 8 },
      ];
      let chosen: { x: number; y: number } | null = null;
      for (const c of cands) {
        const box = { x0: c.x - 3, y0: c.y - fs / 2 - 2, x1: c.x + tw + 3, y1: c.y + fs / 2 + 2 };
        if (box.x0 < 2 || box.x1 > this.w - 2 || box.y0 < 2 || box.y1 > this.h - 2) continue;
        if (placed.some((p) => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0)) continue;
        if (discs.some((d, i) => list[i] !== n && closestDist(box, d.x, d.y) < d.r)) continue;
        chosen = c;
        placed.push(box);
        break;
      }
      if (!chosen && forced) {
        chosen = cands[0];
        placed.push({ x0: chosen.x - 3, y0: chosen.y - fs / 2 - 2, x1: chosen.x + tw + 3, y1: chosen.y + fs / 2 + 2 });
      }
      if (!chosen) continue;
      count++;
      const dimmed = emph && dimAmount && !emph.nodes.has(n.id) ? 1 - 0.7 * dimAmount : 1;
      ctx.font = font;
      ctx.globalAlpha = Math.min(1, n.appear) * dimmed;
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = COLORS.ward;
      ctx.strokeText(text, chosen.x, chosen.y);
      ctx.fillStyle = n.data.kind === 'enzyme' || n.data.kind === 'transporter' ? COLORS.enzyme : n.data.anchor ? COLORS.bone : '#c3cfdb';
      ctx.fillText(text, chosen.x, chosen.y);
    }
    // edges between two searched drugs keep a small caption at every zoom, so the pair you asked about is never anonymous
    for (const e of this.edges.values()) {
      if (!e.data.betweenCenters) continue;
      const a = e.source as SimNode;
      const b = e.target as SimNode;
      if (a.appear < 0.5 || b.appear < 0.5) continue;
      const text = `${e.data.severity ?? 'Unrated'} between your drugs`;
      const font = `600 11px ${this.fontFamily}`;
      const tw = this.measure(text, font);
      const mx = cam.x + ((a.x + b.x) / 2) * cam.k;
      const my = cam.y + ((a.y + b.y) / 2) * cam.k + 15;
      ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(10,16,32,0.88)';
      ctx.strokeStyle = this.edgeStyle(e).color;
      ctx.lineWidth = 1;
      roundRect(ctx, mx - tw / 2 - 7, my - 10, tw + 14, 20, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = COLORS.bone;
      ctx.font = font;
      ctx.fillText(text, mx - tw / 2, my);
    }
    // edge label for the focused edge
    const fe = this.hovered?.type === 'edge' ? this.hovered : this.selected?.type === 'edge' ? this.selected : null;
    if (fe) {
      const e = this.edges.get(fe.id);
      if (e) {
        const s = e.source as SimNode;
        const t = e.target as SimNode;
        const text = edgeCaption(e.data);
        const font = `600 12px ${this.fontFamily}`;
        const tw = this.measure(text, font);
        const mx = cam.x + ((s.x + t.x) / 2) * cam.k;
        const my = cam.y + ((s.y + t.y) / 2) * cam.k - 16;
        ctx.globalAlpha = 1;
        ctx.fillStyle = 'rgba(10,16,32,0.94)';
        ctx.strokeStyle = this.edgeStyle(e).color;
        ctx.lineWidth = 1;
        roundRect(ctx, mx - tw / 2 - 8, my - 11, tw + 16, 22, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = COLORS.bone;
        ctx.font = font;
        ctx.fillText(text, mx - tw / 2, my);
      }
    }
    ctx.globalAlpha = 1;
  }
}

/* ---------------------------------------------------------------------- helpers */

/** #rrggbb to rgba(), for the soft glows. */
function hexA(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return `rgba(163,173,189,${a})`;
  return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
}

export function edgeCaption(e: VEdge): string {
  if (!e.documented) return e.viaEnzyme ? `hypothesis through ${e.viaEnzyme}` : 'hypothesis';
  if (e.type === 'INTERACTS_WITH') return `${e.severity ?? 'Unrated'} interaction (documented)`;
  const verb: Record<string, string> = { INHIBITS: 'inhibits', INDUCES: 'induces', SUBSTRATE_OF: 'is a substrate of', PROLONGS_QT: 'prolongs QT' };
  return `${verb[e.type] ?? e.type.toLowerCase()} (documented)`;
}

function sevW(e: VEdge): number {
  return e.documented && e.severity ? SEVERITY_WEIGHT[e.severity] : 0;
}

function nodeRadius(n: VNode): number {
  if (n.kind === 'enzyme') return 12.5;
  if (n.kind === 'transporter') return 11.5;
  if (n.kind === 'effect') return 11;
  return n.anchor ? 16 : 10.5;
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function closestDist(box: { x0: number; y0: number; x1: number; y1: number }, cx: number, cy: number) {
  const x = Math.max(box.x0, Math.min(cx, box.x1));
  const y = Math.max(box.y0, Math.min(cy, box.y1));
  return Math.hypot(cx - x, cy - y);
}

function polygon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, sides: number, rot: number) {
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * TAU;
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Severity marker drawn at the middle of a documented edge: triangle = Major, diamond = Moderate, square = Minor. */
function drawMarker(ctx: CanvasRenderingContext2D, sev: string, x: number, y: number, color: string, outline: string) {
  ctx.fillStyle = color;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (sev === 'Major') polygon(ctx, x, y + 0.8, 7.2, 3, -Math.PI / 2);
  else if (sev === 'Moderate') polygon(ctx, x, y, 6.6, 4, 0);
  else if (sev === 'Minor') ctx.rect(x - 4.2, y - 4.2, 8.4, 8.4);
  else ctx.arc(x, y, 4, 0, TAU);
  ctx.stroke();
  ctx.fill();
}

export { SEVERITY_COLOR };
