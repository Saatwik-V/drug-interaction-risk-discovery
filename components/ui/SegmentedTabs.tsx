'use client';

import React from 'react';

export interface SegOption<T extends string | number> {
  value: T;
  label: React.ReactNode;
  /** A small second line, for counts. */
  sub?: React.ReactNode;
  disabled?: boolean;
  title?: string;
  testId?: string;
}

interface Props<T extends string | number> {
  options: SegOption<T>[];
  value: T;
  onChange: (v: T) => void;
  /** Names the group for assistive technology. The visible group label lives next to it (see ControlGroup). */
  label: string;
  size?: 'md' | 'lg';
  className?: string;
}

/**
 * One choice out of a few, with a thumb that slides to the chosen option. Buttons with aria-pressed (it is a filter
 * or a mode, not a set of tabs that own panels). Equal-width segments, so the thumb is a pure CSS transform.
 */
export default function SegmentedTabs<T extends string | number>({ options, value, onChange, label, size = 'md', className = '' }: Props<T>) {
  const found = options.findIndex((o) => o.value === value);
  const index = Math.max(0, found);
  return (
    <div className={`segtabs segtabs-${size}${found < 0 ? ' segtabs-none' : ''}${className ? ` ${className}` : ''}`} role="group" aria-label={label} style={{ ['--n' as string]: options.length, ['--i' as string]: index }}>
      <span className="segtabs-thumb" aria-hidden="true" />
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          className={`segtabs-btn${o.value === value ? ' on' : ''}`}
          aria-pressed={o.value === value}
          disabled={o.disabled}
          title={o.title}
          data-testid={o.testId}
          onClick={() => onChange(o.value)}
        >
          <span className="segtabs-label">{o.label}</span>
          {o.sub !== undefined && <span className="segtabs-sub">{o.sub}</span>}
        </button>
      ))}
    </div>
  );
}
