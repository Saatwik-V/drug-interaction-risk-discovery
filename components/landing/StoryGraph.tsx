import React from 'react';
import { STORY_DRUGS, STORY_PAIRS, storyChains, type StoryDrug, type StorySeverity } from '@/lib/demo/story-regimen';
import { SEVERITY_COLOR } from '@/lib/ui/graph/severity';

/**
 * Six drugs, drawn as plain SVG from the real records: no layout engine, no animation loop, the same picture on
 * the server and in the browser. `step`: 0 the silent pair, 1 the records, 2 one bridge, 3 every chain.
 */
export type StoryStep = 0 | 1 | 2 | 3;

const POS: Record<StoryDrug, [number, number]> = {
  hydrochlorothiazide: [120, 96],
  losartan: [480, 96],
  ibuprofen: [300, 232],
  metformin: [96, 352],
  simvastatin: [504, 352],
  amlodipine: [300, 440],
};

const BRIDGE: StoryDrug[] = ['hydrochlorothiazide', 'ibuprofen', 'losartan'];
/** A chain with two drugs in the middle whose ends have no record at all. */
const LONG: StoryDrug[] = ['amlodipine', 'ibuprofen', 'metformin', 'hydrochlorothiazide'];

const edgeKey = (a: string, b: string) => [a, b].sort().join('|');
const chainKeys = (path: StoryDrug[]) => path.slice(1).map((d, i) => edgeKey(path[i], d));
const ALL_CHAIN_KEYS = new Set(storyChains().flatMap(chainKeys));
const pathD = (path: StoryDrug[]) => path.map((d, i) => `${i ? 'L' : 'M'}${POS[d][0]} ${POS[d][1]}`).join(' ');

function Marker({ severity, x, y }: { severity: StorySeverity; x: number; y: number }) {
  const fill = SEVERITY_COLOR[severity];
  const d =
    severity === 'Major' ? 'M0 -7 7 6H-7z' : severity === 'Moderate' ? 'M0 -7 7 0 0 7-7 0z' : severity === 'Minor' ? 'M-5 -5h10v10h-10z' : null;
  return (
    <g transform={`translate(${x} ${y})`}>
      {d ? <path d={d} fill={fill} /> : <circle r="4" fill="#0d1524" stroke={fill} strokeWidth="1.6" />}
    </g>
  );
}

export default function StoryGraph({ step }: { step: StoryStep }) {
  const lit = new Set(step === 2 ? chainKeys(BRIDGE) : step === 3 ? ALL_CHAIN_KEYS : []);
  const flowing = step === 2 ? [BRIDGE] : step === 3 ? [BRIDGE, LONG] : [];
  const onStage = (d: StoryDrug) => step > 0 || d === 'hydrochlorothiazide' || d === 'losartan';
  const focus = (d: StoryDrug) => (step === 2 ? BRIDGE.includes(d) : true);

  return (
    <svg className="sg" viewBox="0 0 600 500" data-step={step} aria-hidden="true" focusable="false">
      {STORY_PAIRS.map((p) => {
        const [x1, y1] = POS[p.a];
        const [x2, y2] = POS[p.b];
        const k = edgeKey(p.a, p.b);
        const on = lit.has(k);
        const cls = step === 0 ? 'off' : on ? 'lit' : step >= 2 ? 'dim' : 'rest';
        // markers sit a little off centre so crossing lines do not stack them
        const t = p.a === 'ibuprofen' || p.b === 'ibuprofen' ? 0.5 : 0.36;
        return (
          <g key={k} className={`sg-edge sg-${cls}`}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={SEVERITY_COLOR[p.severity]} strokeWidth={p.severity === 'Unknown' ? 1.2 : 2.6} />
            <Marker severity={p.severity} x={x1 + (x2 - x1) * t} y={y1 + (y2 - y1) * t} />
          </g>
        );
      })}

      <g className="sg-ghost">
        <line x1={POS.hydrochlorothiazide[0] + 24} y1={96} x2={POS.losartan[0] - 24} y2={96} />
        <rect x="236" y="82" width="128" height="28" rx="14" />
        <text x="300" y="101" textAnchor="middle">no record</text>
      </g>

      {flowing.map((path, n) => (
        <g key={`${step}-${n}`} className="sg-flow">
          {[0, 1, 2].map((i) => (
            <circle key={i} r="5" fill={SEVERITY_COLOR.Moderate}>
              <animateMotion dur="2.4s" begin={`${i * 0.8 + n * 0.4}s`} repeatCount="indefinite" path={pathD(path)} />
            </circle>
          ))}
        </g>
      ))}

      {STORY_DRUGS.map((d) => {
        const [x, y] = POS[d];
        const below = y > 120;
        return (
          <g key={d} className={`sg-node${onStage(d) ? '' : ' sg-hidden'}${focus(d) ? '' : ' sg-faded'}${step >= 2 && d === 'ibuprofen' ? ' sg-bridge' : ''}`}>
            <circle cx={x} cy={y} r="17" />
            <rect x={x - 5} y={y - 9} width="10" height="18" rx="5" />
            <text x={x} y={below ? y + 40 : y - 28} textAnchor="middle">{d}</text>
          </g>
        );
      })}
    </svg>
  );
}
