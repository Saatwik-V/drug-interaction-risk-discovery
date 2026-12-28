'use client';

import React from 'react';
import { Check } from 'lucide-react';

interface Props extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'onToggle'> {
  pressed: boolean;
  onToggle: (next: boolean) => void;
  /** Colour family of the checked state. */
  tone?: 'plain' | 'major' | 'moderate' | 'minor' | 'unrated' | 'documented' | 'hypothesis';
  /** A small count after the label. */
  count?: number | string;
  /** A glyph drawn before the label (a severity glyph, a line swatch). */
  icon?: React.ReactNode;
}

/**
 * A checkbox-style toggle: it shows a box with a check when on, so it reads as "show this" rather than as a legend
 * entry. aria-pressed carries the state for assistive technology.
 */
export default function ToggleChip({ pressed, onToggle, tone = 'plain', count, icon, children, className = '', ...rest }: Props) {
  return (
    <button type="button" className={`tchip tchip-${tone}${pressed ? ' on' : ''}${className ? ` ${className}` : ''}`} aria-pressed={pressed} onClick={() => onToggle(!pressed)} {...rest}>
      <span className="tchip-box" aria-hidden="true"><Check size={11} strokeWidth={3.2} /></span>
      {icon && <span className="tchip-icon" aria-hidden="true">{icon}</span>}
      <span className="tchip-label">{children}</span>
      {count !== undefined && <span className="tchip-count">{count}</span>}
    </button>
  );
}
