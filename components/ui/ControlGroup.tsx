import React, { useId } from 'react';

/** A labelled cluster of controls: a small sentence-case label above, the controls below. */
export default function ControlGroup({ label, hint, children, className = '' }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={`cgroup${className ? ` ${className}` : ''}`} role="group" aria-labelledby={id}>
      <span className="cgroup-label" id={id}>{label}</span>
      <div className="cgroup-body">{children}</div>
      {hint && <span className="cgroup-hint">{hint}</span>}
    </div>
  );
}
