'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { dotFor, useSystemStatus } from '@/lib/ui/use-status';
import TraceRequest from '@/components/system/TraceRequest';
import evidenceFile from '@/lib/ui/generated/evidence.json';
import { api } from '@/lib/ui/api';
import type { QualityResponse } from '@/lib/contracts/v2';

const REPO = 'https://github.com/Saatwik-V/drug-interaction-risk-discovery';

type BoxId = 'browser' | 'app' | 'pg' | 'neo';
const INFO: Record<BoxId, { title: string; what: string; where: string; why: string; match?: RegExp }> = {
  browser: { title: 'Your browser', what: 'React pages and a canvas graph drawn with d3-force.', where: 'Runs on your device. It only talks to the app.', why: 'The security policy blocks every other host.' },
  app: { title: 'Next.js app', what: 'Pages and API routes in TypeScript. Checks your role, runs both databases.', where: 'Vercel.', why: 'Free for personal projects and built for Next.js.', match: /application|vercel/i },
  pg: { title: 'PostgreSQL', what: 'Patients, prescriptions, audit trail, accounts. Constraints and triggers enforce the rules.', where: 'Neon.', why: 'Real PostgreSQL on a free tier that sleeps when idle.', match: /postgres|neon/i },
  neo: { title: 'Neo4j', what: 'The interaction graph. Walks chains of 1 to 3 hops.', where: 'Aura.', why: 'Neo4j\u2019s own free hosted service. It pauses after days of no use.', match: /neo4j|aura/i },
};

const STACK: Array<[string, string, string]> = [
  ['Interface', 'React 19, Next.js 16, TypeScript, canvas and d3-force', 'Your browser'],
  ['API', 'Next.js route handlers, zod validation', 'Vercel'],
  ['Relational data', 'PostgreSQL 16 with PL/pgSQL triggers and roles', 'Neon'],
  ['Graph data', 'Neo4j 5, Cypher', 'Aura'],
  ['Sign-in', 'bcrypt hashes, signed JWT in an HttpOnly cookie', 'In the app'],
  ['Tests', 'tsx, Python unittest, Playwright', 'GitHub Actions and local'],
];
const SECURITY = [
  'Two PostgreSQL roles: doctors cannot edit findings or read accounts',
  'bcrypt password hashes, login throttling',
  'HttpOnly session cookie, same-origin check on writes',
  'Content-Security-Policy: no third-party hosts',
  'TLS to both databases in production',
];

export default function SystemView({ signedIn }: { signedIn: boolean }) {
  const { status, error } = useSystemStatus(30_000);
  const [open, setOpen] = useState<BoxId>('app');
  const [quality, setQuality] = useState<QualityResponse | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    api.quality(ac.signal).then(setQuality).catch(() => undefined); // older servers have no /api/system/quality: the recorded file is used instead
    return () => ac.abort();
  }, []);
  const evidence = useMemo(() => {
    if (quality?.suites?.length) {
      const suites = quality.suites.map((x) => ({ name: x.label, command: x.command, passed: x.passed ?? 0, total: x.total ?? x.passed ?? 0 }));
      return { recordedAt: quality.recordedAt, total: suites.reduce((n, x) => n + x.passed, 0), suites };
    }
    return evidenceFile as { recordedAt: string | null; total: number; suites: Array<{ name: string; command: string; passed: number; total?: number }> };
  }, [quality]);
  const svc = (id: BoxId) => (INFO[id].match ? status?.services.find((s) => INFO[id].match!.test(s.name)) : undefined);
  const commit = status?.app.commit;
  const repo = status?.app.repoUrl ?? REPO;

  const box = (id: BoxId) => {
    const s = svc(id);
    const kind = id === 'browser' ? 'ok' : dotFor(s?.state);
    return (
      <button key={id} type="button" className={`arch-box${open === id ? ' on' : ''}`} aria-pressed={open === id} onClick={() => setOpen(id)} data-testid={`arch-${id}`}>
        <span className="arch-title"><span className={`sdot sdot-${kind}`} aria-hidden="true" />{INFO[id].title}</span>
        <span className="arch-meta">
          {id === 'browser' ? 'you are here' : s ? `${s.state}${s.latencyMs != null ? `, ${s.latencyMs} ms` : ''}` : status ? 'not reported' : 'checking'}
        </span>
        {id === 'app' && status?.app.region && <span className="arch-meta">region {status.app.region}</span>}
        {s?.detail && <span className="arch-meta">{Object.entries(s.detail).slice(0, 3).map(([k, v]) => `${v} ${k.replace(/([A-Z])/g, ' $1').toLowerCase()}`).join(', ')}</span>}
      </button>
    );
  };

  return (
    <div className="app-container page">
      <div className="page-head">
        <div>
          <h1>How it is built and where it runs</h1>
          <p className="deployed-line" data-testid="deployed-line">
            {status ? (
              <>
                Deployed: <strong>{status.overall === 'down' ? 'not healthy' : 'yes'}</strong>
                {commit ? <>, commit <a className="mono" href={`${repo}/commit/${commit}`} target="_blank" rel="noreferrer noopener">{commit.slice(0, 7)}</a></> : ''}
                {status.app.builtAt ? `, built ${new Date(status.app.builtAt).toLocaleString()}` : ''}
              </>
            ) : error ? 'Status endpoint unavailable.' : 'Checking.'}
            {' '}<Link href="/status">Full status</Link>
          </p>
        </div>
      </div>

      <dl className="facts" data-testid="deploy-facts" aria-label="Deployment facts">
        <div><dt>Commit</dt><dd>{commit ? <a className="mono" href={status?.app.commitUrl ?? `${repo}/commit/${commit}`} target="_blank" rel="noreferrer noopener">{commit.slice(0, 7)}</a> : 'unknown'}</dd></div>
        <div><dt>Built</dt><dd>{status?.app.builtAt ? new Date(status.app.builtAt).toLocaleString() : 'unknown'}</dd></div>
        <div><dt>Region</dt><dd>{status?.app.regionLabel ?? status?.app.region ?? 'unknown'}</dd></div>
        <div><dt>CI on main</dt><dd>{status?.ci && status.ci.state !== 'unknown' ? (status.ci.url ? <a href={status.ci.url} target="_blank" rel="noreferrer noopener">{status.ci.state}</a> : status.ci.state) : 'unknown'}</dd></div>
        <div><dt>Source</dt><dd><a href={repo} target="_blank" rel="noreferrer noopener">GitHub</a></dd></div>
      </dl>

      <section className="panel arch" aria-label="Live architecture" data-tour="arch">
        <div className="arch-grid">
          {box('browser')}
          <span className="arch-link" aria-hidden="true" />
          {box('app')}
          <span className="arch-fork" aria-hidden="true" />
          <div className="arch-dbs">{box('pg')}{box('neo')}</div>
        </div>
        <div className="arch-detail" aria-live="polite">
          <h2 className="h-sm">{INFO[open].title}</h2>
          <p>{INFO[open].what}</p>
          <p className="small"><strong>Hosted on:</strong> {INFO[open].where} <strong>Why:</strong> {INFO[open].why}</p>
        </div>
      </section>

      <TraceRequest signedIn={signedIn} />

      <section className="panel" aria-labelledby="ev-h">
        <h2 id="ev-h" className="h-sm">Engineering evidence</h2>
        <div className="ev-grid">
          <div>
            <h3 className="ev-sub">Stack</h3>
            <table className="table">
              <thead><tr><th>Layer</th><th>Technology</th><th>Runs on</th></tr></thead>
              <tbody>{STACK.map(([a, b, c]) => <tr key={a}><td>{a}</td><td>{b}</td><td>{c}</td></tr>)}</tbody>
            </table>
          </div>
          <div>
            <h3 className="ev-sub">Automated tests, {evidence.total} checks</h3>
            <ul className="tests" data-testid="test-counts">
              {evidence.suites.map((s) => (
                <li key={s.name}><span>{s.name}</span><strong className="tabular">{s.passed}{s.total && s.total !== s.passed ? ` of ${s.total}` : ''}</strong></li>
              ))}
            </ul>
            <p className="small muted">Recorded {evidence.recordedAt ?? 'earlier'} from real runs{status?.ci && status.ci.state !== 'unknown' ? '' : ''}.
              {status?.ci && status.ci.state !== 'unknown' && <> Latest CI on main: {status.ci.url ? <a href={status.ci.url} target="_blank" rel="noreferrer noopener">{status.ci.state}</a> : status.ci.state}.</>}
            </p>
          </div>
          <div>
            <h3 className="ev-sub">Security</h3>
            <ul className="plain-list">{SECURITY.map((x) => <li key={x}>{x}</li>)}</ul>
            <h3 className="ev-sub">Read the source</h3>
            <ul className="plain-list">
              <li><a href={repo} target="_blank" rel="noreferrer noopener">Repository</a></li>
              <li><a href={`${REPO}#readme`} target="_blank" rel="noreferrer noopener">README</a></li>
              <li><a href={`${REPO}/blob/main/docs/database-design/ER_Diagram_Final.png`} target="_blank" rel="noreferrer noopener">ER diagram</a></li>
              <li><a href={`${REPO}/blob/main/docs/database-design/RELATIONAL_SCHEMA.md`} target="_blank" rel="noreferrer noopener">Schema and normalization</a></li>
              <li><a href={`${REPO}/blob/main/docs/07-deployment.md`} target="_blank" rel="noreferrer noopener">Deployment guide</a></li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
