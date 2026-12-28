'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import DemoChooser from '@/components/auth/DemoChooser';
import { api } from '@/lib/ui/api';
import { startTour } from '@/lib/ui/tour';
import { useDemoInfo } from '@/lib/ui/use-demo';
import { dotFor, useSystemStatus } from '@/lib/ui/use-status';
import type { DemoAccount } from '@/lib/contracts/v2';

/** The front door: three ways in for someone with two minutes. */
export default function PathChooser() {
  const router = useRouter();
  const { info, loaded } = useDemoInfo();
  const { status } = useSystemStatus();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const enter = async (a: DemoAccount) => {
    if (!info) return;
    setBusy(a.username);
    setError(null);
    try {
      await api.login(a.username, info.password);
      router.push(a.role === 'ADMIN' ? '/admin' : '/dashboard');
      router.refresh();
    } catch (e) {
      setError((e as Error).message || 'Sign-in failed.');
      setBusy(null);
    }
  };

  const tour = async () => {
    startTour(false);
    router.push('/login');
  };

  return (
    <section className="paths app-container" aria-labelledby="paths-h">
      <h2 id="paths-h">Choose your way in</h2>
      <div className="paths-grid">
        <article className="path path-tour">
          <h3>Take the 2-minute tour</h3>
          <p>A guided walk through the real app. Skip any time.</p>
          <button type="button" className="btn btn-primary" onClick={tour} data-testid="start-tour">Start the tour</button>
        </article>

        <article className="path path-product">
          <h3>Try the product</h3>
          <p>One click, no typing. Patients are synthetic.</p>
          {info ? (
            <DemoChooser accounts={info.accounts} busy={busy} onEnter={enter} compact />
          ) : (
            <p className="muted small">{loaded ? 'Not a public demo server. Use the sign-in page.' : 'Looking for the demo accounts'}</p>
          )}
          {error && <div className="alert alert-error" role="alert">{error}</div>}
          <Link href="/login" className="small">Or sign in with a username</Link>
        </article>

        <article className="path path-eng">
          <h3>See the engineering</h3>
          <p>Live status of every service.</p>
          <ul className="svc-list" aria-label="Live service status">
            {(status?.services ?? []).map((s) => (
              <li key={s.name}><span className={`sdot sdot-${dotFor(s.state)}`} aria-hidden="true" />
                <span>{s.name}</span>
                <span className="muted small">{s.state}{s.latencyMs != null ? `, ${s.latencyMs} ms` : ''}</span></li>
            ))}
            {!status && <li className="muted small">Reading the status endpoint</li>}
          </ul>
          <div className="row-actions">
            <Link href="/system" className="btn btn-secondary btn-sm">Open the system view</Link>
            <Link href="/status" className="btn btn-ghost btn-sm">Status page</Link>
          </div>
        </article>
      </div>
    </section>
  );
}
