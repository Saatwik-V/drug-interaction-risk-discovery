'use client';

import { GLOSSARY } from '@/lib/ui/glossary';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, Minus, Pause, Play, Plus, Maximize2, SkipBack, SkipForward, Pin } from 'lucide-react';
import GraphCanvas from '@/components/graph/GraphCanvas';
import SeverityPill, { SeverityGlyph } from '@/components/ui/SeverityPill';
import VerifyOnDisk from '@/components/ui/VerifyOnDisk';
import type { GraphEngine } from '@/lib/ui/graph/engine';
import { edgeCaption } from '@/lib/ui/graph/engine';
import { ALL_SEVERITIES, countModel, evidenceCounts, findingPasses, findingsAtHop, groupFindings, hopBreakdown, severityCounts, visibleView } from '@/lib/ui/graph/model';
import type { Finding, GraphModel, Selection, VEdge, VNode, ViewMode } from '@/lib/ui/graph/types';
import type { Severity } from '@/lib/contracts/v2';
import { useHint } from '@/lib/ui/hints';
import SegmentedTabs from '@/components/ui/SegmentedTabs';
import ToggleChip from '@/components/ui/ToggleChip';
import ControlGroup from '@/components/ui/ControlGroup';
import { SEVERITY_ORDER, severityRank } from '@/lib/ui/graph/severity';

const esc = (v: string) => v.replace(/'/g, "''");

interface Props {
  model: GraphModel;
  patientName: string;
  drugIds: number[];
  maxHopSearched: number;
  graphStatus?: 'ok' | 'skipped' | 'unavailable';
  /** Edge ids to pulse after a medication change. */
  pulseEdgeIds?: string[];
  /** Bumps whenever the pulse should be (re)played. */
  pulseToken?: number;
  /** Real server-side timings of the last screening, when the server reports them. */
  timings?: { postgresMs: number; neo4jMs: number; totalMs: number };
}

const HOP_WORDS: Record<number, string> = { 1: 'direct pairs only', 2: 'pathways with one stop in between: another drug or a shared enzyme', 3: 'pathways with up to two stops in between' };

const UNRATED_TIP = 'DDInter lists this pair as an interaction but gives it no severity. We show it as it is and do not guess one.';

export default function HopGraph({ model, patientName, drugIds, maxHopSearched, graphStatus, pulseEdgeIds, pulseToken, timings }: Props) {
  const counts = useMemo(() => countModel(model), [model]);
  // The graph opens on its own: one hop, then two, then three, so the first thing a visitor sees is it growing.
  // Any touch on the panel cancels the sequence and leaves the graph where the visitor put it.
  const [hop, setHop] = useState(() => {
    const max = Math.max(1, Math.min(3, maxHopSearched));
    const calm = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return max > 1 && !calm ? 1 : max;
  });
  const autoRef = useRef(true);
  const interact = useCallback(() => {
    autoRef.current = false;
  }, []);
  const hopHint = useHint('hops');
  const modeHint = useHint('mode');
  const playHint = useHint('play');
  const [mode, setMode] = useState<ViewMode>('graph');
  const [severities, setSeverities] = useState<Set<Severity>>(new Set(ALL_SEVERITIES));
  const [showDocumented, setShowDocumented] = useState(true);
  const [showHypotheses, setShowHypotheses] = useState(true);
  const [showUnrated, setShowUnrated] = useState(true);
  const [selected, setSelected] = useState<Selection>(null);
  // A screening never opens on an empty explanation: one chain is picked, preferring ends with no record at all.
  const [activeFinding, setActiveFinding] = useState<string | null>(() => chainToExplain(model, askedEnds())?.id ?? null);
  const [tab, setTab] = useState<'findings' | 'query'>('findings');
  const [announce, setAnnounce] = useState('');
  const [playStep, setPlayStep] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const engineRef = useRef<GraphEngine | null>(null);
  const pendingPlay = useRef<Finding | null>(null);

  const filters = useMemo(() => ({ severities, showDocumented, showHypotheses, showUnrated }), [severities, showDocumented, showHypotheses, showUnrated]);
  const view = useMemo(() => visibleView(model, hop, mode, filters), [model, hop, mode, filters]);
  const visibleFindings = useMemo(() => findingsAtHop(model, hop, mode, filters), [model, hop, mode, filters]);

  const nodeById = useMemo(() => new Map(model.nodes.map((n) => [n.id, n])), [model]);
  const edgeById = useMemo(() => new Map(model.edges.map((e) => [e.id, e])), [model]);
  const finding = activeFinding ? model.findings.find((f) => f.id === activeFinding) ?? null : null;

  // Keep the hop inside what was actually searched.
  const maxHop = Math.max(1, Math.min(3, maxHopSearched));
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clamp when a new screening searched fewer hops
    setHop((h) => Math.min(h, maxHop));
  }, [maxHop]);

  useEffect(() => {
    if (maxHop < 2 || !autoRef.current) return;
    const timers = [2, 3].filter((h) => h <= maxHop).map((h, i) =>
      setTimeout(() => {
        if (autoRef.current) setHop(h);
      }, 1500 + i * 1700)
    );
    return () => timers.forEach(clearTimeout);
    // runs once per mounted graph
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new assessment arrives (medication added or removed): drop anything pointing at a finding that is gone.
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- drop selections that no longer exist in the new model */
    if (activeFinding && !model.findings.some((f) => f.id === activeFinding)) setActiveFinding(null);
    if (selected && !(selected.type === 'node' ? nodeById.has(selected.id) : edgeById.has(selected.id))) setSelected(null);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [model, activeFinding, selected, nodeById, edgeById]);

  // pulse what a medication change added
  useEffect(() => {
    if (!pulseToken || !pulseEdgeIds?.length) return;
    const t = setTimeout(() => engineRef.current?.pulse(pulseEdgeIds), 650);
    return () => clearTimeout(t);
  }, [pulseToken, pulseEdgeIds]);

  const highlight = useMemo(() => {
    if (finding) return { nodes: finding.nodes, edges: finding.edges };
    return null;
  }, [finding]);
  const flow = useMemo(
    () => (finding && finding.edges.length >= 2 && mode === 'graph' && !playing && finding.hop <= hop ? { nodeIds: finding.nodes, edgeIds: finding.edges } : null),
    [finding, mode, playing, hop]
  );

  const [pins, setPins] = useState<Set<string>>(new Set());
  const onSelect = useCallback((s: Selection) => {
    setSelected(s);
    if (engineRef.current) setPins(new Set(engineRef.current.pinnedIds()));
    if (s) {
      setActiveFinding(null);
    }
  }, []);

  const setHopTo = (h: number) => {
    engineRef.current?.stopPlayback();
    setPlayStep(null);
    setPlaying(false);
    setHop(h);
    const added = h > hop ? model.findings.filter((f) => f.hop === h).length : 0;
    setAnnounce(
      h > hop
        ? `Hop ${h}: ${added} new ${added === 1 ? 'pathway' : 'pathways'} found.`
        : `Hop ${h}: showing ${model.findings.filter((f) => f.hop <= h).length} findings.`
    );
  };

  const toggleSeverity = (s: Severity) => {
    setSeverities((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  };

  /* ----- play pathway ----- */
  const playable = useMemo(() => {
    // "The longest hidden pathway": documented chains first, the most links first, then the most severe.
    const chains = model.findings.filter((f) => f.edges.length >= 2);
    const rank = (f: Finding) => (f.kind === 'pathway' ? 1000 : 0) + f.edges.length * 100 + severityRank(f.severity) * 10;
    return [...chains].sort((a, b) => rank(b) - rank(a) || a.title.localeCompare(b.title));
  }, [model]);

  const startPlay = useCallback(
    (f: Finding) => {
      setMode('graph');
      setActiveFinding(f.id);
      setSelected(null);
      const run = () => {
        engineRef.current?.play(f.nodes, f.edges, 1500);
        setPlaying(true);
        setPlayStep(0);
      };
      const needsHop = f.hop > hop || mode !== 'graph' || !findingPasses(f, filters);
      if (needsHop) {
        setHop(Math.max(hop, f.hop));
        setSeverities(new Set(ALL_SEVERITIES));
        setShowDocumented(true);
        setShowHypotheses(true);
        setShowUnrated(true);
        pendingPlay.current = f;
      } else run();
    },
    [hop, mode, filters]
  );

  // start a queued playback once the extra nodes have entered
  useEffect(() => {
    const f = pendingPlay.current;
    if (!f) return;
    const t = setTimeout(() => {
      if (pendingPlay.current === f) {
        pendingPlay.current = null;
        engineRef.current?.play(f.nodes, f.edges, 1500);
        setPlaying(true);
        setPlayStep(0);
      }
    }, 1100);
    return () => clearTimeout(t);
  }, [hop, mode, view]);

  const stopPlay = () => {
    engineRef.current?.stopPlayback();
    setPlaying(false);
    setPlayStep(null);
  };

  /* ----- derived text ----- */
  const description = `Graph of ${view.nodes.length} nodes and ${view.edges.length} links for ${patientName}. ${counts.pairwise} documented pairs and ${counts.hidden} indirect pathways in total. Use the findings list for the same information as text.`;
  const breakdown = useMemo(() => hopBreakdown(model, maxHop), [model, maxHop]);
  const sevCounts = useMemo(() => severityCounts(model, hop, mode, filters), [model, hop, mode, filters]);
  const evCounts = useMemo(() => evidenceCounts(model, hop, mode, filters), [model, hop, mode, filters]);
  const unfiltered = useMemo(() => findingsAtHop(model, hop, mode).length, [model, hop, mode]);
  const hasUnrated = sevCounts.Unrated > 0 || !showUnrated;
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  /** One line that always says what the picture and the list show, built from the same numbers as the tabs. */
  const caption = useMemo(() => {
    const n = visibleFindings.length;
    const directShown = visibleFindings.filter((f) => f.kind === 'direct').length;
    const hiddenShown = n - directShown;
    const cut = unfiltered - n;
    const tail = cut > 0 ? ` ${cut} more ${cut === 1 ? 'is' : 'are'} switched off by the filters.` : '';
    if (mode === 'pairwise') return `Showing ${plural(directShown, 'direct pair')}: the only kind a lookup table can find. The graph finds ${breakdown.hidden} more.${tail}`;
    if (hiddenShown === 0) return `Showing ${plural(n, 'finding')}: ${plural(directShown, 'direct pair')} (a lookup table finds these).${hop < maxHop ? ' Open the next tab to follow the links one step further.' : ''}${tail}`;
    return `Showing ${plural(n, 'finding')}: ${plural(directShown, 'direct pair')} (a lookup table finds these) plus ${plural(hiddenShown, 'hidden pathway')} that ${hiddenShown === 1 ? 'runs' : 'run'} through other drugs or a shared enzyme (only the graph finds these).${tail}`;
  }, [visibleFindings, unfiltered, mode, hop, maxHop, breakdown.hidden]);
  const stageNote = mode === 'pairwise'
    ? `${plural(visibleFindings.length, 'direct pair')} shown`
    : `${plural(view.nodes.length, 'drug or enzyme', 'drugs and enzymes')} and ${plural(view.edges.length, 'link')} shown`;

  const selectedNode = selected?.type === 'node' ? nodeById.get(selected.id) ?? null : null;
  const selectedEdge = selected?.type === 'edge' ? edgeById.get(selected.id) ?? null : null;

  const nothing = model.findings.length === 0;

  return (
    <section className="hopg" aria-label="Interaction graph" onPointerDownCapture={interact} onKeyDownCapture={interact}>
      <div className="hopg-main">
        <div className="hopg-verdict">
          <div className="hopg-counter" data-testid="pairwise-counter" aria-live="polite">
            <p className="hopg-counter-main">
              A pairwise lookup finds <strong>{breakdown.lookup}</strong>. The graph finds <strong>{breakdown.total}</strong>.
            </p>
            <p className="hopg-counter-sub">
              {breakdown.hidden > 0
                ? `The other ${breakdown.hidden} ${breakdown.hidden === 1 ? 'is a chain' : 'are chains'} through ${counts.hypotheses ? 'other drugs or a shared enzyme' : 'other drugs'}: ${breakdown.hidden === 1 ? 'a candidate' : 'candidates'} for review, not proven interactions.`
                : 'No pathway beyond the direct pairs was found.'}
            </p>
          </div>
          <div className="hint-wrap" data-tour="mode">
            {modeHint.show && <span className="hint-dot" aria-hidden="true" />}
            <SegmentedTabs
              label="What to show"
              value={mode}
              onChange={(m) => { interact(); modeHint.used(); if (m === 'pairwise') { stopPlay(); setActiveFinding(null); } setMode(m); }}
              options={[
                { value: 'pairwise', label: 'Pairwise lookup', testId: 'mode-pairwise', title: 'What a lookup table finds: only documented pairs between two prescribed drugs.' },
                { value: 'graph', label: 'Graph', testId: 'mode-graph', title: 'Everything the graph finds, including hidden pathways.' },
              ]}
            />
          </div>
        </div>

        <div className="hopg-bar" role="toolbar" aria-label="Graph controls">
          <ControlGroup label="How far the graph follows links" className="hopg-depth">
            <div className="hint-wrap" data-tour="hops">
              {hopHint.show && <span className="hint-chip" aria-hidden="true">Try this</span>}
              <SegmentedTabs
                label="How far the graph follows links"
                size="lg"
                value={mode === 'graph' ? hop : 0}
                onChange={(h) => { interact(); hopHint.used(); setMode('graph'); setHopTo(h); }}
                options={[1, 2, 3].map((h) => {
                  const disabled = h > maxHop || graphStatus === 'unavailable';
                  const n = h === 1 ? breakdown.direct : h === 2 ? breakdown.throughOne : breakdown.throughTwo;
                  return {
                    value: h,
                    label: h === 1 ? 'Direct pairs' : h === 2 ? 'Through 1 other drug' : 'Through 2 other drugs',
                    sub: disabled ? 'not searched' : h === 1 ? n : `+${n}`,
                    disabled,
                    testId: `hop-${h}`,
                    title: disabled ? 'This screening did not search that deep.' : `${HOP_WORDS[h]}. ${h === 1 ? '' : 'The number is how many findings this step adds.'}`.trim(),
                  };
                })}
              />
            </div>
          </ControlGroup>
          <button
            type="button"
            className="btn btn-secondary btn-sm hint-host hopg-play"
            data-tour="play"
            data-testid="play-pathway"
            disabled={!playable.length || graphStatus === 'unavailable'}
            onClick={() => { interact(); playHint.used(); if (playing) engineRef.current?.pausePlayback(); else startPlay(finding && finding.edges.length >= 2 ? finding : playable[0]); }}
            title={playable.length ? 'Follow the longest hidden pathway one step at a time' : 'This regimen has no hidden pathway to play'}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}
            {playing ? 'Pause' : 'Play the longest hidden pathway'}
            {playHint.show && !playing && <span className="hint-dot" aria-hidden="true" />}
          </button>
        </div>

        <div className="hopg-stage" data-testid="hop-stage">
          <p className="hopg-caption" data-testid="stage-caption"><i aria-hidden="true" />{stageNote}</p>
          <div className="hopg-tools" role="group" aria-label="Zoom">
            <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => engineRef.current?.zoomBy(0.8)}><Minus size={15} /></button>
            <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => engineRef.current?.zoomBy(1.25)}><Plus size={15} /></button>
            <button type="button" className="icon-btn" aria-label="Fit graph to view" onClick={() => engineRef.current?.fitView()}><Maximize2 size={15} /></button>
          </div>
          <GraphCanvas
            nodes={view.nodes}
            edges={view.edges}
            selected={selected}
            highlight={highlight}
            maxFit={1.7}
            flow={flow}
            ariaLabel={`Interaction graph for ${patientName}. Arrow keys move between nodes, Enter opens details, plus and minus zoom, zero fits the view.`}
            description="hopg-desc"
            onSelect={onSelect}
            onAnnounce={setAnnounce}
            onPlayStep={(n) => setPlayStep(n)}
            onPlayDone={() => setPlaying(false)}
            onReady={(e) => {
              engineRef.current = e;
            }}
          />
          <p id="hopg-desc" className="sr-only">{description}</p>
          <div className="sr-only" aria-live="polite" role="status">{announce}</div>
          {graphStatus === 'unavailable' && (
            <div className="hopg-overlay" role="alert">
              <strong>The graph database is waking up.</strong>
              <span>Only the medicines are shown. Try again in a minute; the documented pairs from PostgreSQL are still valid.</span>
            </div>
          )}
          {nothing && graphStatus !== 'unavailable' && (
            <div className="hopg-overlay hopg-overlay-quiet">
              <strong>No interactions found for this regimen.</strong>
              <span>That describes this dataset only. It is not a guarantee of safety.</span>
            </div>
          )}
          <Legend />
        </div>

        {playing || playStep !== null ? (
          <PlayBar
            finding={finding}
            step={playStep ?? 0}
            playing={playing}
            nodeById={nodeById}
            edgeById={edgeById}
            onToggle={() => (playing ? engineRef.current?.pausePlayback() : (engineRef.current?.resumePlayback(), setPlaying(true)))}
            onStep={(s) => {
              engineRef.current?.stepPlayback(s);
              setPlaying(false);
              setPlayStep(s);
            }}
            onClose={stopPlay}
          />
        ) : null}

        <p className="hopg-caption-line" data-testid="hop-caption" aria-live="polite">{caption}</p>
      </div>

      <aside className="hopg-panel" aria-label="Findings and details">
        <section className="explain" aria-label="Explanation" data-testid="explain">
          <div className="explain-head">
            <h2>Explain</h2>
            {(finding || selected) && (
              <button type="button" className="link-btn" onClick={() => { stopPlay(); setActiveFinding(null); setSelected(null); }}>
                Clear the highlight
              </button>
            )}
          </div>
          {finding ? (
            <FindingDetail finding={finding} model={model} onPlay={() => startPlay(finding)} canPlay={finding.edges.length >= 2} />
          ) : selectedEdge ? (
            <EdgeDetail edge={selectedEdge} nodeById={nodeById} />
          ) : selectedNode ? (
            <NodeDetail
              node={selectedNode}
              model={model}
              pinned={pins.has(selectedNode.id)}
              onPin={(p) => { engineRef.current?.pin(selectedNode.id, p); setPins((prev) => { const n = new Set(prev); if (p) n.add(selectedNode.id); else n.delete(selectedNode.id); return n; }); setAnnounce(`${selectedNode.label} ${p ? 'pinned' : 'unpinned'}.`); }}
              onPickEdge={(id) => setSelected({ type: 'edge', id })}
            />
          ) : (
            <p className="muted">
              {mode === 'pairwise'
                ? 'A pairwise lookup stops here: it lists records one pair at a time and has no chain to explain. Switch to Graph.'
                : 'Pick a finding, a drug or a line to see the records behind it.'}
            </p>
          )}
        </section>

        <details className="fold">
          <summary>Filter by severity and evidence</summary>
          <div className="hopg-filters" role="group" aria-label="Filters">
          <ControlGroup label="Show severity">
            {SEVERITY_ORDER.map((sv) => (
              <ToggleChip
                key={sv}
                tone={sv === 'Major' ? 'major' : sv === 'Moderate' ? 'moderate' : 'minor'}
                pressed={severities.has(sv)}
                count={sevCounts[sv]}
                icon={<SeverityGlyph severity={sv} size={9} />}
                onToggle={() => toggleSeverity(sv)}
                data-testid={`sev-${sv.toLowerCase()}`}
              >
                {sv}
              </ToggleChip>
            ))}
            {hasUnrated && (
              <ToggleChip tone="unrated" pressed={showUnrated} count={sevCounts.Unrated} title={UNRATED_TIP} icon={<SeverityGlyph severity="Unknown" size={9} />} onToggle={setShowUnrated} data-testid="sev-unrated">
                No rating
              </ToggleChip>
            )}
          </ControlGroup>
          <ControlGroup label="Show evidence" hint="Documented means DDInter lists the pair. A hypothesis is only two drugs that share an enzyme.">
            <ToggleChip
              tone="documented"
              pressed={showDocumented}
              count={evCounts.documented}
              title="Interactions that DDInter, a public database, documents."
              icon={<i className="swatch swatch-solid" aria-hidden="true" />}
              onToggle={setShowDocumented}
              data-testid="ev-documented"
            >
              Documented in DDInter
            </ToggleChip>
            <ToggleChip
              tone="hypothesis"
              pressed={showHypotheses}
              count={evCounts.hypotheses}
              title="Two drugs share an enzyme or transporter, but no interaction between them is documented. A hypothesis for a clinician to review, never a documented fact."
              icon={<i className="swatch swatch-dash" aria-hidden="true" />}
              onToggle={setShowHypotheses}
              data-testid="ev-hypothesis"
            >
              Enzyme hypothesis (not documented)
            </ToggleChip>
          </ControlGroup>
        </div>
        </details>

        <details className="fold" data-testid="howto">
          <summary>How to read the graph</summary>
          <ul className="howto-list">
            <li><span className="lg-node lg-presc" aria-hidden="true" /> Circles with a pill are the patient&rsquo;s medicines.</li>
            <li><span className="lg-edge lg-major" aria-hidden="true" /> Coloured lines are documented interactions: red Major, amber Moderate, blue Minor.</li>
            <li><span className="lg-edge lg-hyp" aria-hidden="true" /> Dashed violet lines are enzyme hypotheses: not documented pairs.</li>
            <li><span className="lg-node lg-bridge" aria-hidden="true" /> Grey rings are bridge drugs in the middle of a chain.</li>
          </ul>
          <p className="hopg-glossary">{GLOSSARY.map((g, i) => <React.Fragment key={g.term}>{i > 0 ? ' ' : ''}A <em>{g.term}</em> is {g.plain}</React.Fragment>)}</p>
        </details>

        <div className="tabs" role="tablist">
          {(['findings', 'query'] as const).map((t) => (
            <button key={t} type="button" role="tab" id={`tab-${t}`} aria-selected={tab === t} aria-controls={`panel-${t}`} className={`tab${tab === t ? ' on' : ''}`} onClick={() => setTab(t)}>
              {t === 'findings' ? `Findings (${visibleFindings.length})` : 'Query'}
            </button>
          ))}
        </div>

        {tab === 'findings' && (
          <div role="tabpanel" id="panel-findings" aria-labelledby="tab-findings" className="panel-body">
            <FindingsList findings={visibleFindings} activeId={activeFinding} onPick={(f) => { interact(); setActiveFinding(f.id); setSelected(null); if (mode === 'graph' && f.hop > hop) setHopTo(f.hop); }} />
          </div>
        )}
        {tab === 'query' && (
          <div role="tabpanel" id="panel-query" aria-labelledby="tab-query" className="panel-body">
            <QueryPanel hop={hop} mode={mode} drugIds={drugIds} timings={timings} />
          </div>
        )}
      </aside>
    </section>
  );
}

/** `?explain=drug,drug` asks for the chain between two drugs (the landing page links here with its own example). */
function askedEnds(): string[] {
  return typeof window === 'undefined' ? [] : (new URLSearchParams(window.location.search).get('explain') ?? '').split(',').filter(Boolean);
}

/** The chain worth explaining first: ends with no record at all, then the shortest, then the most severe. */
function chainToExplain(model: GraphModel, asked: string[]): Finding | null {
  const wanted = (f: Finding) => asked.length === 2 && f.kind === 'pathway' && asked.every((n) => f.endpoints.includes(n));
  const recorded = (f: Finding) => model.findings.some((d) => d.kind === 'direct' && d.nodes.includes(f.nodes[0]) && d.nodes.includes(f.nodes[f.nodes.length - 1]));
  const chains = model.findings.filter((f) => f.kind === 'pathway');
  return (
    [...chains].sort(
      (a, b) => Number(wanted(b)) - Number(wanted(a)) || Number(recorded(a)) - Number(recorded(b)) || a.hop - b.hop || severityRank(b.severity) - severityRank(a.severity) || a.title.localeCompare(b.title)
    )[0] ?? null
  );
}

/** One or two sentences a non-specialist can read, built only from the records in the chain. */
function plainChain(finding: Finding, model: GraphModel): string | null {
  if (finding.kind !== 'pathway') return null;
  const nodes = new Map(model.nodes.map((n) => [n.id, n]));
  const edges = new Map(model.edges.map((e) => [e.id, e]));
  const first = finding.nodes[0];
  const last = finding.nodes[finding.nodes.length - 1];
  const own = model.findings.find((d) => d.kind === 'direct' && d.nodes.includes(first) && d.nodes.includes(last));
  const [a, b] = finding.endpoints;
  const ends = !own
    ? `${a} and ${b} have no record together.`
    : own.severity === 'Unknown'
      ? `${a} and ${b} have a record with no severity rating.`
      : `${a} and ${b} have a ${own.severity} record of their own.`;
  const links = finding.edges.map((id, i) => {
    const e = edges.get(id);
    const from = nodes.get(finding.nodes[i])?.label;
    const to = nodes.get(finding.nodes[i + 1])?.label;
    return `${from} with ${to} (${e?.severity ?? 'no rating'})`;
  });
  return `${ends.charAt(0).toUpperCase()}${ends.slice(1)} The chain between them is made of ${links.length} records: ${links.join(', then ')}.`;
}

function Legend() {
  return (
    <div className="hopg-legend" aria-hidden="true">
      <span><i className="lg-node lg-presc" />prescribed</span>
      <span><i className="lg-node lg-bridge" />bridge drug</span>
      <span><i className="lg-node lg-enz" />enzyme</span>
      <span><i className="lg-edge lg-major" />Major</span>
      <span><i className="lg-edge lg-moderate" />Moderate</span>
      <span><i className="lg-edge lg-minor" />Minor</span>
      <span><i className="lg-edge lg-hyp" />hypothesis</span>
    </div>
  );
}

function RatingPill({ finding }: { finding: Finding }) {
  if (finding.kind === 'hypothesis') return <span className="tag tag-hyp" title="No documented interaction exists between these two drugs. This is a hypothesis for review.">Not documented</span>;
  if (finding.severity === 'Unknown') {
    return (
      <span className="sev-pill sev-unknown sev-sm" title={UNRATED_TIP}>
        <SeverityGlyph severity="Unknown" size={8} />
        No severity rating
      </span>
    );
  }
  return <SeverityPill severity={finding.severity} size="sm" />;
}

function FindingsList({ findings, activeId, onPick }: { findings: Finding[]; activeId: string | null; onPick: (f: Finding) => void }) {
  if (!findings.length) return <p className="muted">Nothing matches these filters at this depth.</p>;
  const groups = groupFindings(findings);
  return (
    <div className="finding-groups" data-testid="findings-list">
      {groups.map((g) => (
        <section key={g.key} aria-label={g.title}>
          <h3 className="finding-group-title">{g.title} <span className="finding-group-n">{g.findings.length}</span></h3>
          <ul className="finding-list">
            {g.findings.map((f) => (
              <li key={f.id}>
                <button type="button" className={`finding${activeId === f.id ? ' on' : ''}`} onClick={() => onPick(f)} aria-pressed={activeId === f.id}>
                  <span className={`finding-kind finding-kind-${f.kind}`}>
                    {f.kind === 'direct' ? 'Documented pair' : f.kind === 'pathway' ? `${f.hop} hops, documented links` : `Hypothesis through ${f.viaEnzyme ?? 'an enzyme'}`}
                  </span>
                  <span className="finding-title">{f.title.replace(/ to /g, ' \u2192 ')}</span>
                  <RatingPill finding={f} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function FindingDetail({ finding, model, onPlay, canPlay }: { finding: Finding; model: GraphModel; onPlay: () => void; canPlay: boolean }) {
  const nodes = new Map(model.nodes.map((n) => [n.id, n]));
  const edges = new Map(model.edges.map((e) => [e.id, e]));
  const [a, b] = finding.endpoints;
  const cypher = `MATCH path = (d1:Drug {canonical_name: "${a}"})-[:INTERACTS_WITH*${finding.hop}]-(d2:Drug {canonical_name: "${b}"})\nRETURN [n IN nodes(path) | n.canonical_name] AS chain;`;
  const sql = `SELECT p.pair_id, a.canonical_name AS drug_a, b.canonical_name AS drug_b, s.severity_level\nFROM ddi_pairs p\nJOIN drugs a ON a.drug_id = p.drug_a_id\nJOIN drugs b ON b.drug_id = p.drug_b_id\nLEFT JOIN ddi_severities s ON s.pair_id = p.pair_id\nWHERE (a.canonical_name = '${esc(a)}' AND b.canonical_name = '${esc(b)}')\n   OR (a.canonical_name = '${esc(b)}' AND b.canonical_name = '${esc(a)}');`;
  return (
    <div className="detail" data-testid="finding-detail">
      <span className={`finding-kind finding-kind-${finding.kind}`}>
        {finding.kind === 'direct' ? 'Documented interaction' : finding.kind === 'pathway' ? 'Candidate pathway (hypothesis for review)' : `Hypothesis through ${finding.viaEnzyme ?? 'a shared enzyme'}`}
      </span>
      <h3 className="detail-title">{finding.title.replace(/ to /g, ' \u2192 ')}</h3>
      <p className="detail-plain">{plainChain(finding, model) ?? finding.summary}</p>
      <ol className="steps-list">
        {finding.edges.map((id, i) => {
          const e = edges.get(id);
          if (!e) return null;
          return (
            <li key={id} className={e.documented ? '' : 'step-hyp'}>
              <div className="step-head">
                <span>{nodes.get(finding.nodes[i])?.label} to {nodes.get(finding.nodes[i + 1])?.label}</span>
                {e.documented && e.severity ? <SeverityPill severity={e.severity} size="sm" /> : <span className="tag tag-hyp">hypothesis</span>}
              </div>
              <div className="step-body">
                {e.mechanisms.length ? e.mechanisms.join('; ') : e.documented ? 'No mechanism category recorded' : `Both drugs are linked to ${e.viaEnzyme ?? 'the same enzyme'}; no direct interaction is documented.`}
                {e.evidence && <span className="step-src">{e.evidence}</span>}
              </div>
            </li>
          );
        })}
      </ol>
      {finding.kind !== 'direct' && (
        <p className="caveat">
          A pathway is a hypothesis for a clinician to review. The data does not show that the two end-point drugs interact with each other.
        </p>
      )}
      {canPlay && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={onPlay}>
          <Play size={13} /> Play this pathway
        </button>
      )}
      <details className="disclose-d">
        <summary>Check it in the database</summary>
      <VerifyOnDisk
        query={finding.kind === 'direct' ? sql : cypher}
        language={finding.kind === 'direct' ? 'sql' : 'cypher'}
        expected={finding.kind === 'direct' ? 'One row with the same severity shown here.' : `A chain of ${finding.hop + 1} items: the same pathway shown here.`}
      />
      </details>
    </div>
  );
}

export function EdgeDetail({ edge, nodeById }: { edge: VEdge; nodeById: Map<string, VNode> }) {
  const s = nodeById.get(edge.source);
  const t = nodeById.get(edge.target);
  const a = s?.label ?? edge.source;
  const b = t?.label ?? edge.target;
  const cypher = edge.documented
    ? `MATCH (a)-[r:${edge.type}]-(b)\nWHERE a.canonical_name = "${a}" AND b.canonical_name = "${b}"\nRETURN a.canonical_name, type(r), r.severity_level, r.mechanism_categories;`
    : `MATCH (a:Drug)-[:${edge.type}]->(e {name: "${edge.viaEnzyme ?? ''}"})\nRETURN a.canonical_name, e.name;`;
  return (
    <div className="detail" data-testid="edge-detail">
      <span className={`finding-kind ${edge.documented ? 'finding-kind-direct' : 'finding-kind-hypothesis'}`}>
        {edge.documented ? 'Documented link' : `Hypothesis through ${edge.viaEnzyme ?? 'a shared enzyme'}`}
      </span>
      <h3 className="detail-title">{a} and {b}</h3>
      <dl className="why-dl">
        <dt>What it says</dt>
        <dd>{edgeCaption(edge)}</dd>
        {edge.severity && (<><dt>Severity</dt><dd><SeverityPill severity={edge.severity} size="sm" /></dd></>)}
        <dt>Mechanism</dt>
        <dd>{edge.mechanisms.length ? edge.mechanisms.join('; ') : edge.documented ? 'No mechanism category recorded' : 'Shared enzyme route, inferred rather than observed'}</dd>
        <dt>Evidence</dt>
        <dd>{edge.evidence ?? (edge.documented ? 'Not recorded' : 'None: this is an inference, not a documented fact')}</dd>
      </dl>
      {!edge.documented && <p className="caveat">Dashed violet lines are hypotheses. They are never drawn like documented interactions.</p>}
      <VerifyOnDisk query={cypher} language="cypher" expected="The same relationship, with the same severity and mechanism." />
    </div>
  );
}

function NodeDetail({ node, model, pinned, onPin, onPickEdge }: { node: VNode; model: GraphModel; pinned: boolean; onPin: (p: boolean) => void; onPickEdge: (id: string) => void }) {
  const nodeById = new Map(model.nodes.map((n) => [n.id, n]));
  const links = model.edges.filter((e) => e.source === node.id || e.target === node.id);
  return (
    <div className="detail" data-testid="node-detail">
      <span className="finding-kind finding-kind-node">
        {node.kind === 'enzyme' ? 'Enzyme' : node.anchor ? 'Prescribed drug' : 'Bridge drug'}
      </span>
      <h3 className="detail-title">{node.label}</h3>
      <p className="muted">
        {node.therapeuticClass ? `${node.therapeuticClass}. ` : ''}
        {node.anchor ? 'On this patient\u2019s active list.' : `First reached at hop ${node.hop}.`}
      </p>
      <div className="row-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onPin(!pinned)} aria-pressed={pinned}>
          <Pin size={13} /> {pinned ? 'Unpin' : 'Pin in place'}
        </button>
        {node.kind === 'drug' && node.drugId && (
          <Link href={`/explore?drug=${node.drugId}`} className="btn btn-secondary btn-sm">Explore its neighbourhood</Link>
        )}
      </div>
      <h4 className="detail-sub">Links ({links.length})</h4>
      <ul className="link-list">
        {links.map((e) => {
          const other = nodeById.get(e.source === node.id ? e.target : e.source);
          return (
            <li key={e.id}>
              <button type="button" className="link-row" onClick={() => onPickEdge(e.id)}>
                <span>{other?.label ?? '?'}</span>
                {e.severity ? <SeverityPill severity={e.severity} size="sm" /> : <span className={`tag${e.documented ? '' : ' tag-hyp'}`}>{e.documented ? e.type.toLowerCase().replace(/_/g, ' ') : 'hypothesis'}</span>}
              </button>
            </li>
          );
        })}
        {!links.length && <li className="muted">No links at this hop.</li>}
      </ul>
    </div>
  );
}

function QueryPanel({ hop, mode, drugIds, timings }: { hop: number; mode: ViewMode; drugIds: number[]; timings?: Props['timings'] }) {
  const [open, setOpen] = useState(true);
  const ids = `[${drugIds.join(', ')}]`;
  const sql = `-- what a pairwise lookup runs (PostgreSQL)\nSELECT dp.pair_id, da.canonical_name AS drug_a, db.canonical_name AS drug_b,\n       COALESCE(ds.severity_level, 'Unknown') AS severity\nFROM ddi_pairs dp\nJOIN drugs da ON da.drug_id = dp.drug_a_id\nJOIN drugs db ON db.drug_id = dp.drug_b_id\nLEFT JOIN ddi_severities ds ON ds.pair_id = dp.pair_id\nWHERE dp.drug_a_id = ANY(ARRAY${ids}) AND dp.drug_b_id = ANY(ARRAY${ids});`;
  const cypher = `// what the graph runs for hop ${hop} (Neo4j)\n:param activeDrugIds => ${ids};\nMATCH path = (d1:Drug)-[r:INTERACTS_WITH*2..${Math.max(2, hop)}]-(d2:Drug)\nWHERE d1.drug_id IN $activeDrugIds AND d2.drug_id IN $activeDrugIds\n  AND d1.drug_id < d2.drug_id\n  AND ALL(n IN nodes(path) WHERE size([m IN nodes(path) WHERE m = n]) = 1)\nRETURN [n IN nodes(path) | n.canonical_name] AS chain, length(path) AS hops\nORDER BY hops;`;
  return (
    <div className="detail">
      <p className="muted">The view on the left is produced by these queries. Paste either one into pgAdmin or Neo4j Browser to see the same rows.</p>
      <button type="button" className="disclose" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <ChevronDown size={14} className={open ? 'rot' : ''} /> {mode === 'pairwise' ? 'Pairwise lookup (SQL)' : `Hop ${hop} traversal (Cypher)`}
      </button>
      <p className="small muted" data-testid="query-timings">
        {timings
          ? <>Last screening on the server: {timings.postgresMs} ms in PostgreSQL, {timings.neo4jMs} ms in Neo4j, {timings.totalMs} ms in all.</>
          : 'This server does not report query timings, so none are shown.'}
      </p>
      {open && (
        <div className={`code-block${mode === 'graph' && hop > 1 ? ' code-cypher' : ''}`} data-testid="query-code">
          <code>{mode === 'pairwise' ? sql : hop === 1 ? sql : cypher}</code>
        </div>
      )}
      {mode === 'graph' && hop > 1 && (
        <details className="disclose-d">
          <summary>Also run for hop 1 (SQL)</summary>
          <div className="code-block"><code>{sql}</code></div>
        </details>
      )}
    </div>
  );
}

function PlayBar({
  finding, step, playing, nodeById, edgeById, onToggle, onStep, onClose,
}: {
  finding: Finding | null; step: number; playing: boolean; nodeById: Map<string, VNode>; edgeById: Map<string, VEdge>;
  onToggle: () => void; onStep: (s: number) => void; onClose: () => void;
}) {
  if (!finding) return null;
  const total = finding.edges.length;
  const i = Math.min(step, total - 1);
  const e = edgeById.get(finding.edges[i]);
  const from = nodeById.get(finding.nodes[i])?.label;
  const to = nodeById.get(finding.nodes[i + 1])?.label;
  const done = step >= total;
  return (
    <div className="playbar" data-testid="playbar" role="group" aria-label="Pathway playback">
      <button type="button" className="icon-btn" onClick={() => onStep(Math.max(0, step - 1))} aria-label="Previous step"><SkipBack size={14} /></button>
      <button type="button" className="icon-btn" onClick={onToggle} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={14} /> : <Play size={14} />}</button>
      <button type="button" className="icon-btn" onClick={() => onStep(Math.min(total, step + 1))} aria-label="Next step"><SkipForward size={14} /></button>
      <div className="playbar-text" aria-live="polite">
        <strong>{done ? 'Chain complete' : `Step ${i + 1} of ${total}`}</strong>
        <span>
          {done
            ? `${finding.endpoints[0]} reaches ${finding.endpoints[1]} through ${total - 1} intermediate ${total - 1 === 1 ? 'step' : 'steps'}. A hypothesis, not a proven interaction.`
            : `${from} to ${to}: ${e ? edgeCaption(e) : ''}${e?.mechanisms.length ? `. ${e.mechanisms[0]}` : ''}`}
        </span>
      </div>
      <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Close</button>
    </div>
  );
}
