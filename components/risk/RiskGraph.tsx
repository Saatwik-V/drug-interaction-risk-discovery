'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  buildEdges,
  layoutNodes,
  findingMembers,
  FindingRef,
  DirectFindingLike,
  PathwayFindingLike,
} from '@/lib/risk-analysis/graph-layout';

const WIDE = { w: 760, h: 440 };
const NARROW = { w: 420, h: 470 };

const SEV_COLOUR: Record<string, string> = {
  Major: '#ef4444',
  Moderate: '#f59e0b',
  Minor: '#3b82f6',
  Unknown: '#8b5cf6',
};

interface Props {
  prescribed: string[];
  direct: DirectFindingLike[];
  pathways: PathwayFindingLike[];
  selected: FindingRef | null;
  onSelectDrug?: (name: string) => void;
}

/**
 * SVG graph of one patient's regimen.
 * - Circles on the outer ring are prescribed drugs; the inner amber-ringed ones are
 *   bridge drugs that only appear inside a candidate pathway.
 * - Solid line = documented interaction. Dashed line = a step of a candidate pathway.
 * - Selecting a finding in the list dims everything else and animates its edges.
 * Plain SVG, no physics loop: a fixed deterministic layout (see lib/risk-analysis/graph-layout.ts).
 */
export default function RiskGraph({ prescribed, direct, pathways, selected, onSelectDrug }: Props) {
  const [hover, setHover] = useState<string | null>(null);
  // On phones the picture is redrawn on a taller canvas so labels stay readable.
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 600px)');
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  const { w: W, h: H } = narrow ? NARROW : WIDE;

  const nodes = useMemo(() => layoutNodes(prescribed, pathways, { width: W, height: H }), [prescribed, pathways, W, H]);
  const edges = useMemo(() => buildEdges(direct, pathways), [direct, pathways]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const members = useMemo(
    () => (selected ? findingMembers(selected, direct, pathways) : null),
    [selected, direct, pathways]
  );

  const hoverNeighbours = useMemo(() => {
    if (!hover) return null;
    const set = new Set<string>([hover]);
    for (const e of edges) {
      if (e.a.toLowerCase() === hover) set.add(e.b.toLowerCase());
      if (e.b.toLowerCase() === hover) set.add(e.a.toLowerCase());
    }
    return set;
  }, [hover, edges]);

  if (nodes.length === 0) return null;

  return (
    <svg
      className="risk-graph"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Interaction graph of ${prescribed.length} prescribed drugs with ${direct.length} documented interactions and ${pathways.length} candidate pathways`}
    >
      <defs>
        <filter id="rg-glow" filterUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}>
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>

      {edges.map((e) => {
        const a = byId.get(e.a.toLowerCase());
        const b = byId.get(e.b.toLowerCase());
        if (!a || !b) return null;
        const active = members?.edgeKeys.has(e.key) ?? false;
        const dimmed = members ? !active : hoverNeighbours ? !(hoverNeighbours.has(a.id) && hoverNeighbours.has(b.id)) : false;
        const colour = SEV_COLOUR[e.severity] ?? SEV_COLOUR.Unknown;
        return (
          <line
            key={e.key}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={colour}
            strokeWidth={active ? 3.2 : 1.8}
            strokeDasharray={e.direct ? undefined : '6 5'}
            opacity={dimmed ? 0.12 : active ? 1 : 0.7}
            className={active && !e.direct ? 'rg-flow' : undefined}
            filter={active ? 'url(#rg-glow)' : undefined}
          />
        );
      })}

      {nodes.map((n) => {
        const active = members?.nodeIds.has(n.id) ?? false;
        const dimmed = members ? !active : hoverNeighbours ? !hoverNeighbours.has(n.id) : false;
        const right = n.x >= W / 2;
        const sideways = n.kind === 'prescribed' && !narrow;
        const labelX = sideways ? n.x + (right ? 16 : -16) : n.x;
        const anchor = sideways ? (right ? 'start' : 'end') : 'middle';
        const labelY = sideways ? n.y + 4 : n.kind === 'bridge' || n.y < H / 2 ? n.y - 17 : n.y + 28;
        return (
          <g
            key={n.id}
            className="rg-node"
            opacity={dimmed ? 0.22 : 1}
            tabIndex={0}
            role="button"
            aria-label={`${n.name}${n.kind === 'bridge' ? ' (bridge drug)' : ''}`}
            onMouseEnter={() => setHover(n.id)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(n.id)}
            onBlur={() => setHover(null)}
            onClick={() => onSelectDrug?.(n.name)}
            onKeyDown={(ev) => (ev.key === 'Enter' || ev.key === ' ') && onSelectDrug?.(n.name)}
          >
            <circle
              cx={n.x}
              cy={n.y}
              r={active ? 11 : 9}
              fill={n.kind === 'prescribed' ? '#6366f1' : '#0f172a'}
              stroke={n.kind === 'bridge' ? '#f59e0b' : active ? '#22d3ee' : '#0a0f1d'}
              strokeWidth={n.kind === 'bridge' ? 3 : 2.5}
            />
            <text
              x={labelX}
              y={labelY}
              textAnchor={anchor}
              className="rg-label"
              fill={active ? '#f8fafc' : '#cbd5e1'}
            >
              {n.name}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
