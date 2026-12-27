'use client';

import React from 'react';
import { Lock } from 'lucide-react';

interface Props {
  title: string;
  sql: string;
  /** What this would do, in one sentence. */
  summary: string;
  onClose?: () => void;
  /** Machine code shown as a chip. Pass null when the action is not restricted, only SQL-only. */
  code?: string | null;
  /** Closing sentence. Defaults to the demo explanation. */
  note?: string;
}

/**
 * Shown instead of a dead button when the public demo admin tries a change.
 * The visitor sees exactly what would run, and why the demo does not run it.
 */
export default function RestrictedAction({ title, sql, summary, onClose, code = 'DEMO_RESTRICTED', note }: Props) {
  return (
    <section className="restricted" role="region" aria-label="Action not run in the demo" data-testid="demo-restricted">
      <div className="restricted-head">
        <Lock size={15} aria-hidden="true" />
        <strong>{title}</strong>
        {code && <code className="restricted-code">{code}</code>}
        {onClose && <button type="button" className="btn btn-ghost btn-sm restricted-close" onClick={onClose}>Close</button>}
      </div>
      <p>{summary}</p>
      <div className="code-block"><code aria-label="SQL that would run">{sql}</code></div>
      <p className="muted small">
        {note ?? 'The public demo admin is read-only, so anyone can explore without damaging the shared databases. Your own deployment runs this exactly as written.'}
      </p>
    </section>
  );
}
