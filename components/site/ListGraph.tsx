'use client';

import React from 'react';
import { titleCase, type Severity } from './engine';

export interface GraphNode {
  id: number;
  name: string;
}
export interface GraphEdge {
  a: number;
  b: number;
  severity: Severity;
  /** drawn as a chain step rather than a direct record */
  chain?: boolean;
}

const COLOR: Record<Severity, string> = { Major: 'var(--major)', Moderate: 'var(--moderate)', Minor: 'var(--minor)', Unknown: 'rgba(163,173,189,0.45)' };

interface Props {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** ids to draw bright; everything else is dimmed */
  focus?: number[];
  /** a gap to mark with a dashed line: no record between these two */
  gap?: [number, number];
  onNode?: (id: number) => void;
  selected?: number | null;
  label: string;
  size?: number;
}

/** The medicines of one list on a circle, a line for every record, and an optional dashed "no record" gap. */
export default function ListGraph({ nodes, edges, focus, gap, onNode, selected, label, size = 460 }: Props) {
  const c = size / 2;
  const r = size * 0.36;
  const pos = new Map(nodes.map((n, i) => {
    const t = (i / Math.max(1, nodes.length)) * Math.PI * 2 - Math.PI / 2;
    return [n.id, { x: c + r * Math.cos(t), y: c + r * Math.sin(t), t }] as const;
  }));
  const dim = (ids: number[]) => !!focus && focus.length > 0 && !ids.every((i) => focus.includes(i));
  return (
    <svg className="lg-svg" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
      {gap && pos.get(gap[0]) && pos.get(gap[1]) && (
        <line className="lg-gap" x1={pos.get(gap[0])!.x} y1={pos.get(gap[0])!.y} x2={pos.get(gap[1])!.x} y2={pos.get(gap[1])!.y} />
      )}
      {edges.map((e) => {
        const p = pos.get(e.a);
        const q = pos.get(e.b);
        if (!p || !q) return null;
        return (
          <line
            key={`${e.a}-${e.b}`}
            className={`lg-edge${e.chain ? ' lg-chain' : ''}${dim([e.a, e.b]) ? ' lg-dim' : ''}`}
            x1={p.x} y1={p.y} x2={q.x} y2={q.y}
            stroke={COLOR[e.severity]}
            strokeDasharray={e.severity === 'Unknown' ? '4 5' : undefined}
          />
        );
      })}
      {nodes.map((n) => {
        const p = pos.get(n.id)!;
        const left = Math.cos(p.t) < -0.2;
        const right = Math.cos(p.t) > 0.2;
        const anchor = left ? 'end' : right ? 'start' : 'middle';
        const dx = left ? -16 : right ? 16 : 0;
        const dy = !left && !right ? (Math.sin(p.t) < 0 ? -18 : 26) : 5;
        const isFocus = !focus || focus.length === 0 || focus.includes(n.id);
        return (
          <g
            key={n.id}
            className={`lg-node${isFocus ? '' : ' lg-dim'}${selected === n.id ? ' lg-sel' : ''}${onNode ? ' lg-click' : ''}`}
            transform={`translate(${p.x} ${p.y})`}
            onClick={onNode ? () => onNode(n.id) : undefined}
            onKeyDown={onNode ? (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onNode(n.id); } } : undefined}
            tabIndex={onNode ? 0 : undefined}
            role={onNode ? 'button' : undefined}
            aria-label={onNode ? `${titleCase(n.name)}: show its records` : undefined}
          >
            <circle r="10" />
            <text x={dx} y={dy} textAnchor={anchor}>{titleCase(n.name)}</text>
          </g>
        );
      })}
    </svg>
  );
}
