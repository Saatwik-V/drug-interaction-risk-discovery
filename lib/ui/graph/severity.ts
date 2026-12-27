import type { Severity } from '@/lib/contracts/v2';

export const SEVERITY_ORDER: Severity[] = ['Major', 'Moderate', 'Minor'];

export const SEVERITY_COLOR: Record<Severity | 'Unknown', string> = {
  Major: '#ff6b5f',
  Moderate: '#f0b13c',
  Minor: '#62a8ff',
  Unknown: '#9aabbd',
};

/** Marker glyph names used on the canvas and in the DOM, so severity never depends on colour alone. */
export const SEVERITY_SHAPE: Record<Severity | 'Unknown', 'triangle' | 'diamond' | 'square' | 'circle'> = {
  Major: 'triangle',
  Moderate: 'diamond',
  Minor: 'square',
  Unknown: 'circle',
};

export const SEVERITY_WEIGHT: Record<Severity | 'Unknown', number> = { Major: 3.4, Moderate: 2.4, Minor: 1.5, Unknown: 1.4 };

export const ENZYME_COLOR = '#b49cff';

export function normalizeSeverity(label: string | null | undefined): Severity | 'Unknown' {
  const v = (label ?? '').toLowerCase();
  if (v === 'major' || v === 'critical' || v === 'severe') return 'Major';
  if (v === 'moderate') return 'Moderate';
  if (v === 'minor') return 'Minor';
  return 'Unknown';
}

export function severityRank(s: string | null | undefined): number {
  const n = normalizeSeverity(s);
  return n === 'Major' ? 3 : n === 'Moderate' ? 2 : n === 'Minor' ? 1 : 0;
}

export function worst(list: Array<string | null | undefined>): Severity | 'Unknown' {
  let best: Severity | 'Unknown' = 'Unknown';
  for (const s of list) if (severityRank(s) > severityRank(best)) best = normalizeSeverity(s);
  return best;
}
