'use client';

import React from 'react';
import { Hourglass } from 'lucide-react';

interface GraphWakingProps {
  onRetry?: () => void;
  busy?: boolean;
}

/**
 * Shown where a page needs Neo4j and the graph database cannot be reached. The free Aura
 * instance pauses after 3 days without use, and can take a moment to answer after it is
 * resumed. PostgreSQL features keep working, so this panel stays local to the graph section.
 */
export default function GraphWaking({ onRetry, busy }: GraphWakingProps) {
  return (
    <div
      role="status"
      data-testid="graph-waking"
      style={{
        marginTop: 16,
        padding: '18px 20px',
        borderRadius: 'var(--radius-md)',
        background: 'rgba(14, 165, 233, 0.06)',
        border: '1px solid rgba(14, 165, 233, 0.3)',
        display: 'flex',
        gap: 14,
        alignItems: 'flex-start',
      }}
    >
      <Hourglass size={20} style={{ color: '#38bdf8', flexShrink: 0, marginTop: 2 }} />
      <div>
        <div style={{ fontWeight: 700, color: '#f8fafc' }}>The graph database is waking up, try again in a minute.</div>
        <p style={{ margin: '6px 0 12px', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
          The patient and prescription pages still work, because they use PostgreSQL. If this message stays for
          several minutes, the free graph instance may have been paused for inactivity and its owner needs to resume it.
        </p>
        {onRetry && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry} disabled={busy}>
            {busy ? 'Checking…' : 'Try again'}
          </button>
        )}
      </div>
    </div>
  );
}
