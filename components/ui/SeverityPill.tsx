'use client';

import React from 'react';
import { normalizeSeverity } from '@/lib/ui/graph/severity';

interface SeverityPillProps {
  severity: 'Major' | 'Moderate' | 'Minor' | 'Safe' | 'Unknown' | string;
  size?: 'sm' | 'md';
}

/** Small glyph so severity is never carried by colour alone: triangle = Major, diamond = Moderate, square = Minor. */
export function SeverityGlyph({ severity, size = 10 }: { severity: string; size?: number }) {
  const s = normalizeSeverity(severity);
  const common = { width: size, height: size, viewBox: '0 0 10 10', 'aria-hidden': true as const, focusable: false as const };
  if (s === 'Major') return <svg {...common}><path d="M5 0.8 9.4 9H0.6z" fill="currentColor" /></svg>;
  if (s === 'Moderate') return <svg {...common}><path d="M5 0.4 9.6 5 5 9.6 0.4 5z" fill="currentColor" /></svg>;
  if (s === 'Minor') return <svg {...common}><rect x="1" y="1" width="8" height="8" fill="currentColor" /></svg>;
  return <svg {...common}><circle cx="5" cy="5" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>;
}

export default function SeverityPill({ severity, size = 'md' }: SeverityPillProps) {
  const norm = (severity ?? 'unknown').toLowerCase();
  const cls = norm === 'safe' || norm === 'guarded' ? 'safe' : normalizeSeverity(severity).toLowerCase();
  return (
    <span className={`sev-pill sev-${cls} sev-${size}`}>
      <SeverityGlyph severity={severity} size={size === 'sm' ? 8 : 10} />
      {severity}
    </span>
  );
}
