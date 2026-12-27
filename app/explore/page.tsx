'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Maximize2, Minus, Pin, Plus, X } from 'lucide-react';
import DrugCombobox from '@/components/patient/DrugCombobox';
import SeverityPill from '@/components/ui/SeverityPill';
import { api } from '@/lib/ui/api';
import { buildNeighborhoodModel } from '@/lib/ui/graph/model';
import type { GraphEngine } from '@/lib/ui/graph/engine';
import type { GraphModel, Selection } from '@/lib/ui/graph/types';
import type { NeighborhoodResponse } from '@/lib/contracts/v2';
import { EdgeDetail } from '@/components/graph/HopGraph';

const GraphCanvas = dynamic(() => import('@/components/graph/GraphCanvas'), { ssr: false, loading: () => <div className="hopg-skeleton">Preparing the graph</div> });

const TONES = ['#5fb7a6', '#a1bb6e', '#cdb877', '#c58aa5', '#8fa8cc', '#7cc3d3', '#c2a58e', '#9aa7b3'];

interface Centre { id: number; name: string }

function Explorer() {
  const sp = useSearchParams();
  const [centres, setCentres] = useState<Centre[]>([]);
  const [hops, setHops] = useState(1);
  const [data, setData] = useState<NeighborhoodResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selection>(null);
  const [classFocus, setClassFocus] = useState<string | null>(null);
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

  useEffect(() => {
    if (!centres.length || !auto.current) return;
    const t1 = setTimeout(() => auto.current && setHops(2), 1500);
    return () => clearTimeout(t1);
  }, [centres.length]);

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
      .neighborhood(centres.map((c) => c.id), hops, 300, ac.signal)
      .then((r) => {
        setData(r);
        setAnnounce(`${r.nodes.length} nodes and ${r.edges.length} links shown.`);
      })
      .catch((e) => !ac.signal.aborted && setError((e as Error).message || 'The graph could not be loaded.'))
      .finally(() => !ac.signal.aborted && setLoading(false));
    return () => ac.abort();
  }, [centres, hops]);

  const model: GraphModel | null = useMemo(() => (data ? buildNeighborhoodModel(data) : null), [data]);
  const classes = useMemo(() => {
    const m = new Map<string, number>();
    model?.nodes.forEach((n) => n.therapeuticClass && m.set(n.therapeuticClass, (m.get(n.therapeuticClass) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([name, count], i) => ({ name, count, tone: TONES[i % TONES.length] }));
  }, [model]);
  const toneOf = useMemo(() => {
    const map = new Map(classes.map((c) => [c.name, c.tone]));
    return (cls: string | null | undefined) => (cls ? map.get(cls) ?? null : null);
  }, [classes]);

  const nodeById = useMemo(() => new Map((model?.nodes ?? []).map((n) => [n.id, n])), [model]);
  const edgeById = useMemo(() => new Map((model?.edges ?? []).map((e) => [e.id, e])), [model]);
  const selNode = selected?.type === 'node' ? nodeById.get(selected.id) : null;
  const selEdge = selected?.type === 'edge' ? edgeById.get(selected.id) : null;

  const addCentre = useCallback((c: Centre) => {
    auto.current = false;
    setCentres((l) => (l.some((x) => x.id === c.id) ? l : [...l, c].slice(-4)));
  }, []);

  const perHop = useMemo(() => {
    const c = [0, 0, 0, 0];
    model?.nodes.forEach((n) => (c[Math.min(3, n.hop)] += 1));
    return c;
  }, [model]);

  const togglePin = (id: string) => {
    const e = engine.current;
    if (!e) return;
    e.pin(id, !e.isPinned(id));
    setPinned(e.pinnedIds());
  };

  return (
    <div className="app-container page">
      <div className="page-head">
        <div>
          <h1>Explore the graph</h1>
          <p>Search a drug, then expand it hop by hop.</p>
        </div>
      </div>

      <div className="explore">
        <div className="explore-main">
          <div className="explore-bar">
            <div className="explore-search">
              <DrugCombobox label="Search a drug" id="explore-drug" clearOnPick placeholder="amiodarone, warfarin, fluconazole" onPick={(d) => addCentre({ id: d.id, name: d.name })} />
            </div>
            <div className="hopctl" role="group" aria-label="Hops to expand">
              {[1, 2, 3].map((h) => (
                <button key={h} type="button" className={`hopctl-btn${hops === h ? ' on' : ''}`} aria-pressed={hops === h} data-testid={`explore-hop-${h}`} onClick={() => { auto.current = false; setHops(h); }}>
                  <span className="hopctl-n">{h} {h === 1 ? 'hop' : 'hops'}</span>
                  <span className="hopctl-c">{perHop.slice(0, h + 1).reduce((a, b) => a + b, 0)} nodes</span>
                </button>
              ))}
            </div>
            <div className="hopg-tools">
              <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => engine.current?.zoomBy(0.8)}><Minus size={15} /></button>
              <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => engine.current?.zoomBy(1.25)}><Plus size={15} /></button>
              <button type="button" className="icon-btn" aria-label="Fit graph to view" onClick={() => engine.current?.fitView()}><Maximize2 size={15} /></button>
            </div>
          </div>

          {centres.length > 0 && (
            <ul className="chips explore-centres" aria-label="Drugs being explored">
              {centres.map((c) => (
                <li key={c.id} className="drug-chip"><span className="drug-chip-name">{c.name}</span>
                  <button type="button" className="drug-chip-x" aria-label={`Stop exploring ${c.name}`} onClick={() => { auto.current = false; setCentres((l) => l.filter((x) => x.id !== c.id)); }}><X size={13} /></button></li>
              ))}
            </ul>
          )}

          <div className="hopg-stage explore-stage" data-testid="explore-stage">
            {model ? (
              <GraphCanvas
                nodes={model.nodes}
                edges={model.edges}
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
                {error ? (<><strong>The graph could not be loaded.</strong><span>{error}</span></>) : loading ? <strong>Loading</strong> : (<><strong>Search a drug to begin.</strong><span>Its interactions, enzymes and neighbours appear here.</span></>)}
              </div>
            )}
            {error && model && <div className="hopg-overlay" role="alert"><strong>Could not refresh.</strong><span>{error}</span></div>}
            <div className="sr-only" aria-live="polite" role="status">{announce}</div>
            {model?.nodes.length ? (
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
          <p className="explore-foot small muted">
            {model ? `${model.nodes.length} nodes, ${model.edges.length} links.` : ''}{data?.truncated ? ' Showing the first 300 nodes: remove a drug or lower the hops to see all.' : ''} Drag a node to pin it. Double-click to unpin.
          </p>
        </div>

        <aside className="explore-side" aria-label="Legend and details">
          <section className="panel">
            <h2 className="h-sm">Therapeutic classes</h2>
            {classes.length === 0 ? <p className="muted small">Classes appear with the graph.</p> : (
              <ul className="legend-list">
                {classes.map((c) => (
                  <li key={c.name}>
                    <button type="button" className={`legend-chip${classFocus === c.name ? ' on' : ''}`} aria-pressed={classFocus === c.name} onClick={() => setClassFocus((f) => (f === c.name ? null : c.name))}>
                      <i style={{ background: c.tone }} aria-hidden="true" />{c.name}<span className="muted">{c.count}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel" aria-live="polite">
            <h2 className="h-sm">Selected</h2>
            {selEdge ? (
              <EdgeDetail edge={selEdge} nodeById={nodeById} />
            ) : selNode ? (
              <div className="detail">
                <h3 className="detail-title">{selNode.label}</h3>
                <p className="muted small">{selNode.kind === 'enzyme' ? 'Enzyme' : selNode.therapeuticClass ?? 'Drug'}, hop {selNode.hop}</p>
                <div className="row-actions">
                  {selNode.kind === 'drug' && selNode.drugId && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => addCentre({ id: selNode.drugId!, name: selNode.label })}>Expand from here</button>
                  )}
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => togglePin(selNode.id)}><Pin size={13} /> {pinned.includes(selNode.id) ? 'Unpin' : 'Pin'}</button>
                </div>
                <ul className="link-list">
                  {(model?.edges ?? []).filter((e) => e.source === selNode.id || e.target === selNode.id).slice(0, 12).map((e) => {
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
          </section>

          {pinned.length > 0 && (
            <section className="panel">
              <h2 className="h-sm">Pinned</h2>
              <ul className="chips">{pinned.map((id) => <li key={id} className="drug-chip"><span className="drug-chip-name">{nodeById.get(id)?.label ?? id}</span><button type="button" className="drug-chip-x" aria-label="Unpin" onClick={() => togglePin(id)}><X size={13} /></button></li>)}</ul>
            </section>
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
