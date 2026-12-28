'use client';

import React from 'react';
import type { DemoAccount } from '@/lib/contracts/v2';
import { STORY_DOCTOR, STORY_PATIENT } from '@/lib/demo/story-regimen';

interface Props {
  accounts: DemoAccount[];
  busy: string | null;
  onEnter: (a: DemoAccount) => void;
  compact?: boolean;
}

/** One-click sign-in cards for the public demo accounts. The credentials are public by design. */
export default function DemoChooser({ accounts, busy, onEnter, compact }: Props) {
  return (
    <ul className={`chooser${compact ? ' chooser-compact' : ''}`} data-testid="demo-accounts" data-tour="chooser">
      {accounts.map((a) => (
        <li key={a.username}>
          <button type="button" className={`chooser-card${a.role === 'ADMIN' ? ' is-admin' : ''}${a.username === STORY_DOCTOR ? ' is-start' : ''}`} onClick={() => onEnter(a)} disabled={!!busy} data-testid={`enter-${a.username}`} aria-label={`Enter as ${a.displayName}`}>
            <span className="chooser-top">
              <span className="chooser-name">{a.displayName}</span>
              <span className={`badge ${a.role === 'ADMIN' ? 'badge-admin' : 'badge-doctor'}`}>{a.role === 'ADMIN' ? 'Admin' : 'Doctor'}</span>
            </span>
            <span className="chooser-title">{a.title}{a.patientCount != null ? `, ${a.patientCount} patients` : ''}</span>
            <span className="chooser-blurb">{a.blurb}</span>
            {a.username === STORY_DOCTOR && <span className="chooser-start">Start here: {STORY_PATIENT} is on this panel</span>}
            <span className="chooser-go">{busy === a.username ? 'Signing in' : `Enter as ${a.displayName.replace(/^Dr\.\s+/, 'Dr. ')}`}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
