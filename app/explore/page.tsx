'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Maximize2, Minus, Pin, Plus, X } from 'lucide-react';
import DrugCombobox from '@/components/patient/DrugCombobox';
import SeverityPill from '@/components/ui/SeverityPill';
import ControlGroup from '@/components/ui/ControlGroup';
import SegmentedTabs from '@/components/ui/SegmentedTabs';
import ToggleChip from '@/components/ui/ToggleChip';
import Tile from '@/components/ui/Tile';
import { api } from '@/lib/ui/api';
import { buildNeighborhoodModel, limitToHop } from '@/lib/ui/graph/model';
import { SHOW_MORE_MAX, SHOW_MORE_STEP, summarizeNeighborhood } from '@/lib/ui/graph/explore';
import type { GraphEngine } from '@/lib/ui/graph/engine';
import type { GraphModel, Selection } from '@/lib/ui/graph/types';
import type { NeighborhoodResponse, SeverityFilterValue } from '@/lib/contracts/v2';
import { EdgeDetail } from '@/components/graph/HopGraph';

const GraphCanvas = dynamic(() => import('@/components/graph/GraphCanvas'), { ssr: false, loading: () => <div className="hopg-skeleton">Preparing the graph</div> });

/** Muted jewel tones: distinct from each other and from the red, amber and blue of the severity lines. */
const TONES = ['#4aa8b0', '#4fae8a', '#c9708a', '#d4b483', '#6f9fd8', '#9a8fc4', '#c98a5a', '#9aa95a'];
const CLASS_TOP = 8;
const TAB_LABELS = ['Direct only', 'Plus 1 step out', 'Plus 2 steps out'];

interface Centre { id: number; name: string }

function Explorer() {
  const sp = useSearchParams();
  const [centres, setCentres] = useState<Centre[]>([]);
  const [hops, setHops] = useState(1);
  const [sev, setSev] = useState<{ major: boolean; moderate: boolean; rest: boolean }>({ major: true, moderate: true, rest: false });
  const [perCenter, setPerCenter] = useState(SHOW_MORE_STEP);
  const [data, setData] = useState<NeighborhoodResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selection>(null);
  const [classFocus, setClassFocus] = useState<string | null>(null);
  const [allClasses, setAllClasses] = useState(false);
  const [pinned, setPinned] = useState<string[]>([]);
  const [announce, setAnnounce] = useState('');
  const engine = useRef<GraphEngine | null>(null);
  const auto = useRef(true);

  // First visit: open on a showcase drug and let it grow by itself, so the page is doing something at once.
  useEffect(() => {
    const id = Number(sp.get('drug'));
    (async () => {
      try {
        if (id) {
          const r = await api.searchDrugs('', 25);
          const hit = r.drugs.find((d) => d.id === id);
          setCentres([{ id, name: hit?.name ?? `drug ${id}` }]);
          auto.current = false;
          setHops(2);
          return;
        }
        const r = await api.searchDrugs('amiodarone', 5);
        const d = r.drugs[0] ?? (await api.searchDrugs('', 5)).drugs[0];
        if (d) setCentres([{ id: d.id, name: d.name }]);
      } catch (e) {
        setError((e as Error).message || 'The drug search is not available.');
      }
    })();
  }, [sp]);

  // Two or more searched drugs: start with their direct interactions only, so the graph stays readable.
  const prevCount = useRef(0);
  useEffect(() => {
    if (centres.length >= 2 && prevCount.current < 2) {
      setHops(1);
    }
    prevCount.current = centres.length;
  }, [centres.length]);

  useEffect(() => {
    if (!centres.length || !auto.current) return;
    const t1 = setTimeout(() => auto.current && setHops(2), 1500);
    return () => clearTimeout(t1);
  }, [centres.length]);

  const severities = useMemo<SeverityFilterValue[]>(
    () => [...(sev.major ? ['Major' as const] : []), ...(sev.moderate ? ['Moderate' as const] : []), ...(sev.rest ? ['Minor' as const, 'Unrated' as const] : [])],
    [sev]
  );
  const sevKey = severities.join(',');

  // Always ask for three steps: the tabs only hide what they have not reached, so a tab click never refetches and
  // the counts on the tabs never move.
  useEffect(() => {
    if (!centres.length) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the graph when the last centre is removed
      setData(null);
      return;
    }
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    api
      .neighborhood(centres.map((c) => c.id), 3, { severities, perCenter }, ac.signal)
      .then((r) => {
        setData(r);
        setAnnounce(`Loaded ${r.nodes.length} drugs and enzymes, ${r.edges.length} links.`);
      })
      .catch((e) => !ac.signal.aborted && setError((e as Error).message || 'The graph could not be loaded.'))
      .finally(() => !ac.signal.aborted && setLoading(false));
    return () => ac.abort();
    // severities is derived from sevKey; depending on the key keeps the request from re-firing on a new array identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centres, sevKey, perCenter]);

  const full: GraphModel | null = useMemo(() => (data ? buildNeighborhoodModel(data) : null), [data]);
  const view = useMemo(() => (full ? limitToHop(full, hops) : null), [full, hops]);
  const summary = useMemo(() => (data ? summarizeNeighborhood(data, hops, severities, perCenter) : null), [data, hops, severities, perCenter]);

  const classes = useMemo(() => {
    const m = new Map<string, number>();
    view?.nodes.forEach((n) => n.therapeuticClass && m.set(n.therapeuticClass, (m.get(n.therapeuticClass) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count], i) => ({ name, count, tone: i < CLASS_TOP ? TONES[i] : null }));
  }, [view]);
  const toneOf = useMemo(() => {
    const map = new Map(classes.map((c) => [c.name, c.tone]));
    return (cls: string | null | undefined) => (cls ? map.get(cls) ?? null : null);
  }, [classes]);
  const shownClasses = allClasses ? classes : classes.slice(0, CLASS_TOP);

  const nodeById = useMemo(() => new Map((full?.nodes ?? []).map((n) => [n.id, n])), [full]);
  const edgeById = useMemo(() => new Map((full?.edges ?? []).map((e) => [e.id, e])), [full]);
  const selNode = selected?.type === 'node' ? nodeById.get(selected.id) : null;
  const selEdge = selected?.type === 'edge' ? edgeById.get(selected.id) : null;

  const addCentre = useCallback((c: Centre) => {
    auto.current = false;
    setPerCenter(SHOW_MORE_STEP);
    setCentres((l) => (l.some((x) => x.id === c.id) ? l : [...l, c].slice(-4)));
  }, []);

  const bySev = useMemo(() => {
    const t = { Major: 0, Moderate: 0, Minor: 0, Unrated: 0 };
    data?.centerSummary?.forEach((c) => (Object.keys(t) as Array<keyof typeof t>).forEach((k) => (t[k] += c.bySeverity[k])));
    return t;
  }, [data]);

  const togglePin = (id: string) => {
    const e = engine.current;
    if (!e) return;
    e.pin(id, !e.isPinned(id));
    setPinned(e.pinnedIds());
  };

  const stageNote = summary && view ? `${view.nodes.length} drugs and enzymes shown. ${TAB_LABELS[hops - 1]}, severity ${severities.length ? severities.map((x) => x.toLowerCase()).join(', ') : 'none'}.` : '';

  return (
    <div className="app-container page">
      <div className="page-head">
        <div>
          <h1>Explore the graph</h1>
          <p>Search up to 4 drugs. We draw their most severe interactions first, then step outward.</p>
        </div>
      </div>

      <Tile className="xp-controls" aria-label="Explorer controls">
        <ControlGroup label="Drug(s)" className="xp-drugs">
          <div className="xp-search">
            <DrugCombobox label="Add a drug" id="explore-drug" clearOnPick placeholder="amiodarone, warfarin, fluconazole" onPick={(d) => addCentre({ id: d.id, name: d.name })} />
          </div>
          {centres.length > 0 && (
            <ul className="chips explore-centres" aria-label="Drugs being explored">
              {centres.map((c) => (
                <li key={c.id} className="drug-chip"><span className="drug-chip-name">{c.name}</span>
                  <button type="button" className="drug-chip-x" aria-label={`Stop exploring ${c.name}`} onClick={() => { auto.current = false; setPerCenter(SHOW_MORE_STEP); setCentres((l) => l.filter((x) => x.id !== c.id)); }}><X size={13} /></button></li>
              ))}
            </ul>
          )}
        </ControlGroup>

        <ControlGroup label="How far to expand" className="xp-depth">
          <SegmentedTabs
            label="How far to expand"
            size="lg"
            value={hops}
            onChange={(h) => { auto.current = false; setHops(h); }}
            options={[1, 2, 3].map((h) => ({
              value: h,
              label: TAB_LABELS[h - 1],
              sub: summary ? `${summary.tabs[h - 1].total} drugs` : undefined,
              testId: `explore-hop-${h}`,
            }))}
          />
        </ControlGroup>

        <ControlGroup label="Severity shown" className="xp-sev" hint={sev.rest ? undefined : 'Minor and unrated interactions are hidden by default.'}>
          <ToggleChip tone="major" pressed={sev.major} count={data ? bySev.Major : undefined} disabled={sev.major && !sev.moderate && !sev.rest} onToggle={(v) => setSev((x) => ({ ...x, major: v }))} data-testid="explore-sev-major">Major</ToggleChip>
          <ToggleChip tone="moderate" pressed={sev.moderate} count={data ? bySev.Moderate : undefined} disabled={sev.moderate && !sev.major && !sev.rest} onToggle={(v) => setSev((x) => ({ ...x, moderate: v }))} data-testid="explore-sev-moderate">Moderate</ToggleChip>
          <ToggleChip tone="minor" pressed={sev.rest} count={data ? bySev.Minor + bySev.Unrated : undefined} disabled={sev.rest && !sev.major && !sev.moderate} onToggle={(v) => setSev((x) => ({ ...x, rest: v }))} data-testid="explore-sev-rest">Include minor and unrated</ToggleChip>
        </ControlGroup>
      </Tile>

      <div className="explore">
        <div className="explore-main">
          <Tile className="xp-stage-tile" tone="steel">
            <div className="hopg-stage explore-stage" data-testid="explore-stage">
              {view ? (
                <GraphCanvas
                  nodes={view.nodes}
                  edges={view.edges}
                  selected={selected}
                  classFocus={classFocus}
                  captureWheel
                  pinOnDrag
                  classTone={toneOf}
                  ariaLabel="Drug interaction neighbourhood. Arrow keys move between nodes, Enter opens details, P pins a node."
                  onSelect={setSelected}
                  onAnnounce={setAnnounce}
                  onReady={(e) => { engine.current = e; }}
                />
              ) : (
                <div className="hopg-overlay hopg-overlay-quiet">
                  {error ? (<><strong>The graph could not be loaded.</strong><span>{error}</span></>) : loading ? <strong>Loading</strong> : (<><strong>Search a drug to begin.</strong><span>Its most severe interactions appear here.</span></>)}
                </div>
              )}
              {error && view && <div className="hopg-overlay" role="alert"><strong>Could not refresh.</strong><span>{error}</span></div>}
              <div className="sr-only" aria-live="polite" role="status">{announce}</div>
              {stageNote && <p className="hopg-caption" data-testid="stage-caption"><i aria-hidden="true" />{stageNote}</p>}
              <div className="hopg-tools xp-tools">
                <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => engine.current?.zoomBy(0.8)}><Minus size={15} /></button>
                <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => engine.current?.zoomBy(1.25)}><Plus size={15} /></button>
                <button type="button" className="icon-btn" aria-label="Fit graph to view" onClick={() => engine.current?.fitView()}><Maximize2 size={15} /></button>
              </div>
              {view?.nodes.length ? (
                <div className="hopg-legend" aria-hidden="true">
                  <span><i className="lg-node lg-presc" />searched</span>
                  <span><i className="lg-node lg-bridge" />drug</span>
                  <span><i className="lg-node lg-enz" />enzyme</span>
                  <span><i className="lg-edge lg-major" />Major</span>
                  <span><i className="lg-edge lg-moderate" />Moderate</span>
                  <span><i className="lg-edge lg-minor" />Minor</span>
                </div>
              ) : null}
            </div>
          </Tile>

          {summary && (
            <div className="xp-summary" data-testid="explore-summary">
              <p className="xp-summary-main">
                {summary.headline}
                {summary.canShowMore && (
                  <button type="button" className="btn btn-secondary btn-sm xp-more" data-testid="explore-show-more" onClick={() => setPerCenter(summary.nextPerCenter)}>
                    Show {summary.nextPerCenter - perCenter} more
                  </button>
                )}
                {!summary.complete && summary.atMax && <span className="muted small"> That is the most we draw per drug ({SHOW_MORE_MAX}).</span>}
              </p>
              {summary.lines.slice(1).map((l) => <p key={l} className="small muted">{l}</p>)}
              <p className="small muted">Drag a node to pin it. Double-click to unpin.</p>
            </div>
          )}
        </div>

        <aside className="explore-side" aria-label="Legend and details">
          <Tile as="section" className="xp-side-tile">
            <h2 className="h-sm">Colour by drug class (click to highlight)</h2>
            {classes.length === 0 ? <p className="muted small">Classes appear with the graph.</p> : (
              <>
                <ul className="legend-list">
                  {shownClasses.map((c) => (
                    <li key={c.name}>
                      <button type="button" className={`legend-chip${classFocus === c.name ? ' on' : ''}`} aria-pressed={classFocus === c.name} onClick={() => setClassFocus((f) => (f === c.name ? null : c.name))}>
                        <i style={{ background: c.tone ?? 'transparent', boxShadow: c.tone ? 'none' : 'inset 0 0 0 1.5px #8e9ab0' }} aria-hidden="true" />{c.name}<span className="muted">{c.count}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {classes.length > CLASS_TOP && (
                  <button type="button" className="linklike small" aria-expanded={allClasses} onClick={() => setAllClasses((v) => !v)}>
                    {allClasses ? `Show top ${CLASS_TOP} only` : `Show all ${classes.length}`}
                  </button>
                )}
              </>
            )}
          </Tile>

          <Tile as="section" className="xp-side-tile" aria-live="polite">
            <h2 className="h-sm">Selected</h2>
            {selEdge ? (
              <EdgeDetail edge={selEdge} nodeById={nodeById} />
            ) : selNode ? (
              <div className="detail">
                <h3 className="detail-title">{selNode.label}</h3>
                <p className="muted small">{selNode.kind === 'enzyme' ? 'Enzyme' : selNode.therapeuticClass ?? 'Drug'}, {selNode.hop === 0 ? 'searched drug' : selNode.hop === 1 ? 'direct interaction' : `${selNode.hop - 1} ${selNode.hop === 2 ? 'step' : 'steps'} out`}</p>
                <div className="row-actions">
                  {selNode.kind === 'drug' && selNode.drugId && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => addCentre({ id: selNode.drugId!, name: selNode.label })}>Expand from here</button>
                  )}
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => togglePin(selNode.id)}><Pin size={13} /> {pinned.includes(selNode.id) ? 'Unpin' : 'Pin'}</button>
                </div>
                <ul className="link-list">
                  {(full?.edges ?? []).filter((e) => e.source === selNode.id || e.target === selNode.id).slice(0, 12).map((e) => {
                    const o = nodeById.get(e.source === selNode.id ? e.target : e.source);
                    return (
                      <li key={e.id}><button type="button" className="link-row" onClick={() => setSelected({ type: 'edge', id: e.id })}>
                        <span>{o?.label}</span>{e.severity ? <SeverityPill severity={e.severity} size="sm" /> : <span className="tag">{e.type.toLowerCase().replace(/_/g, ' ')}</span>}
                      </button></li>
                    );
                  })}
                </ul>
              </div>
            ) : <p className="muted small">Click a node or a line.</p>}
          </Tile>

          {pinned.length > 0 && (
            <Tile as="section" className="xp-side-tile">
              <h2 className="h-sm">Pinned</h2>
              <ul className="chips">{pinned.map((id) => <li key={id} className="drug-chip"><span className="drug-chip-name">{nodeById.get(id)?.label ?? id}</span><button type="button" className="drug-chip-x" aria-label="Unpin" onClick={() => togglePin(id)}><X size={13} /></button></li>)}</ul>
            </Tile>
          )}
          <p className="small muted">Patient-specific view: <Link href="/dashboard">open a patient</Link>.</p>
        </aside>
      </div>
    </div>
  );
}

export default function ExplorePage() {
  return <Suspense fallback={<div className="app-container page"><div className="skeleton" style={{ height: 480 }} /></div>}><Explorer /></Suspense>;
}
