'use client';

import React from 'react';
import { useCountUp } from '@/lib/ui/use-count-up';

interface Props {
  value: number | null;
  label: string;
  /** One quiet sentence under the label. */
  hint?: React.ReactNode;
  size?: 'md' | 'xl';
  tone?: 'ice' | 'gold' | 'steel' | 'major';
  testId?: string;
}

/** A key figure: a big serif numeral that counts up once when first seen, with a plain label. */
export default function Stat({ value, label, hint, size = 'md', tone = 'ice', testId }: Props) {
  const { ref, shown } = useCountUp(value);
  return (
    <div className={`stat stat-${size} stat-${tone}`}>
      <span className="stat-n" ref={ref as React.RefObject<HTMLSpanElement>} data-testid={testId} role={value === null ? undefined : 'img'} aria-label={value === null ? undefined : String(value)}>
        <span aria-hidden={value === null ? undefined : 'true'}>{shown === null ? '\u2026' : shown}</span>
      </span>
      <span className="stat-label">{label}</span>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}
