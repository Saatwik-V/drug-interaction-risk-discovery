'use client';

import React from 'react';
import Link from 'next/link';
import LiveNumbers from '@/components/landing/LiveNumbers';
import { dotFor, useSystemStatus } from '@/lib/ui/use-status';

interface Props {
  checks: number;
  suites: number;
  recordedOn: string;
}

/** Quiet on purpose: the counts, the services as they answer now, the test record, and three ways further in. */
export default function Proof({ checks, suites, recordedOn }: Props) {
  const { status } = useSystemStatus();
  return (
    <>
      <section className="proof app-container" aria-labelledby="proof-h">
        <h2 id="proof-h">It is running now</h2>
        <LiveNumbers />
        <div className="proof-row">
          <ul className="svc-list" aria-label="Live service status">
            {(status?.services ?? []).map((s) => (
              <li key={s.name}>
                <span className={`sdot sdot-${dotFor(s.state)}`} aria-hidden="true" />
                <span>{s.name}</span>
                <span className="muted small">{s.state}{s.latencyMs != null ? `, ${s.latencyMs} ms` : ''}</span>
              </li>
            ))}
            {!status && <li className="muted small">Reading the status endpoint</li>}
          </ul>
          <p className="proof-tests">
            <strong className="tabular">{checks}</strong> automated checks in {suites} suites, as recorded on {recordedOn}. A record of a
            past run, not a live one.
          </p>
        </div>
      </section>

      <nav className="deeper app-container" aria-label="Go deeper">
        <Link href="/learn">
          <strong>How it works</strong>
          <span>Why PostgreSQL and Neo4j, with the two queries side by side</span>
        </Link>
        <Link href="/system">
          <strong>Under the hood</strong>
          <span>Architecture, commit, and a real request traced end to end</span>
        </Link>
        <Link href="/dbms-studio">
          <strong>Database lab</strong>
          <span>Fire constraints, triggers, the stored procedure and grants. Needs sign-in</span>
        </Link>
      </nav>
    </>
  );
}
