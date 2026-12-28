'use client';

import React from 'react';
import Link from 'next/link';
import { RefreshCw } from 'lucide-react';
import { dotFor, useSystemStatus } from '@/lib/ui/use-status';
import type { ServiceState } from '@/lib/contracts/v2';

const STATE_TEXT: Record<ServiceState, string> = { healthy: 'Healthy', degraded: 'Degraded', down: 'Down', unconfigured: 'Not configured' };
const REPO = 'https://github.com/Saatwik-V/drug-interaction-risk-discovery';

/** Plain-language reason for a service that is not healthy, used when the API gives no note of its own. */
function explain(name: string, state: ServiceState, note?: string): string | null {
  if (state === 'healthy') return null;
  if (note) return note;
  if (state === 'unconfigured') return `${name} has no connection settings on this server yet, so features that need it are switched off.`;
  if (/neo4j|aura/i.test(name)) return 'A free Aura instance pauses after about 3 days idle and wakes on the next request. Try again in a minute. PostgreSQL features still work.';
  if (/postgres|neon/i.test(name)) return 'A free Neon database sleeps when idle and wakes in a second or two. If this stays red, the database or its credentials need attention.';
  return 'This service did not answer its health check.';
}

export default function StatusPage() {
  const { status, error, loading, refresh, checkedLocally } = useSystemStatus(60_000);
  const overall = status?.overall;
  const headline = !status ? (error ? 'Status is unavailable' : 'Checking') : overall === 'operational' ? 'Deployed and healthy' : overall === 'degraded' ? 'Running, with a problem' : 'Not working';

  return (
    <div className="app-container page status-page">
      <div className="page-head">
        <div>
          <h1>System status</h1>
          <p>Asked live of the running app and its databases.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={refresh} disabled={loading} data-testid="check-again">
          <RefreshCw size={14} className={loading ? 'spin-icon' : undefined} /> Check again
        </button>
      </div>

      {error && !status && (
        <div className="alert alert-error" role="alert">
          <strong>The status endpoint did not answer.</strong> {error} If the site loaded, the backend may be starting. Try again in a few seconds.
        </div>
      )}

      {status && (
        <>
          <section className={`overall overall-${overall}`} aria-live="polite" data-testid="overall-status">
            <span className={`sdot sdot-${dotFor(overall)} sdot-lg`} aria-hidden="true" />
            <div>
              <h2>{headline}</h2>
              <p className="small">Checked {new Date(status.checkedAt).toLocaleString()}{checkedLocally ? `, fetched ${new Date(checkedLocally).toLocaleTimeString()}` : ''}</p>
            </div>
          </section>

          <ul className="svc-cards">
            {status.services.map((s) => {
              const why = explain(s.name, s.state, s.note);
              return (
                <li key={s.name} className="panel svc" data-testid={`svc-${s.name.split(' ')[0].toLowerCase()}`}>
                  <div className="svc-head">
                    <span className={`sdot sdot-${dotFor(s.state)}`} aria-hidden="true" />
                    <h3>{s.name}</h3>
                    <span className={`svc-state svc-${s.state}`}>{STATE_TEXT[s.state]}</span>
                  </div>
                  <dl className="svc-dl">
                    <dt>Response time</dt>
                    <dd className="tabular">{s.latencyMs != null ? `${s.latencyMs} ms` : 'not measured'}</dd>
                    {Object.entries(s.detail ?? {}).map(([k, v]) => (
                      <React.Fragment key={k}>
                        <dt>{k.replace(/([A-Z])/g, ' $1').toLowerCase()}</dt>
                        <dd className="tabular">{String(v)}</dd>
                      </React.Fragment>
                    ))}
                  </dl>
                  {why && <p className="svc-why">{why}</p>}
                </li>
              );
            })}
          </ul>

          <section className="panel" aria-labelledby="dep-h">
            <h2 id="dep-h" className="h-sm">What is deployed</h2>
            <dl className="svc-dl wide">
              <dt>Commit</dt>
              <dd>
                {status.app.commit ? <a className="mono" href={`${status.app.repoUrl ?? REPO}/commit/${status.app.commit}`} target="_blank" rel="noreferrer noopener">{status.app.commit.slice(0, 7)}</a> : 'not reported by this host'}
                {status.app.branch ? <span className="muted"> on {status.app.branch}</span> : null}
              </dd>
              {status.app.builtAt && (<><dt>Built</dt><dd>{new Date(status.app.builtAt).toLocaleString()}</dd></>)}
              <dt>Region</dt>
              <dd>{status.app.region ?? 'not reported'}</dd>
              <dt>Environment</dt>
              <dd>{status.app.environment ?? 'not reported'}{status.app.demoMode ? ', public demo' : ''}</dd>
              {status.ci && status.ci.state !== 'unknown' && (<><dt>CI on main</dt><dd>{status.ci.url ? <a href={status.ci.url} target="_blank" rel="noreferrer noopener">{status.ci.state}</a> : status.ci.state}</dd></>)}
            </dl>
            <p className="small muted">Want the picture? <Link href="/system">Open the system view</Link>.</p>
          </section>
        </>
      )}
    </div>
  );
}
