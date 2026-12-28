'use client';

import React, { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Play } from 'lucide-react';
import { api, type Assessment } from '@/lib/ui/api';
import { useDemoInfo } from '@/lib/ui/use-demo';

type Stage = 'browser' | 'api' | 'postgres' | 'neo4j' | 'response';
const STAGES: Array<{ id: Stage; label: string }> = [
  { id: 'browser', label: 'Browser' },
  { id: 'api', label: 'API on Vercel' },
  { id: 'postgres', label: 'PostgreSQL' },
  { id: 'neo4j', label: 'Neo4j' },
  { id: 'response', label: 'Response' },
];

interface Result {
  roundTrip: number;
  assessment: Assessment;
  patient: string;
}

/**
 * Runs one real risk assessment and lights up each stage while it runs. Per-stage times are shown only
 * when the API returns them (assessment.timings); otherwise only the browser's own round trip is real.
 */
export default function TraceRequest({ signedIn }: { signedIn: boolean }) {
  const router = useRouter();
  const { info } = useDemoInfo();
  const [running, setRunning] = useState(false);
  const [active, setActive] = useState<Stage | null>(null);
  const [done, setDone] = useState<Set<Stage>>(new Set());
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timers = useRef<number[]>([]);

  const wait = (ms: number) => new Promise<void>((r) => timers.current.push(window.setTimeout(r, ms)));
  const light = async (s: Stage, ms: number) => {
    setActive(s);
    await wait(ms);
    setDone((d) => new Set(d).add(s));
  };

  const run = async () => {
    setRunning(true);
    setError(null);
    setResult(null);
    setDone(new Set());
    try {
      if (!signedIn) {
        const accounts = info ? { accounts: info.accounts, password: info.password } : await api.demoAccounts();
        const demo = accounts?.accounts.find((a) => a.role === 'DOCTOR');
        if (!demo || !accounts) throw new Error('Sign in first: this server has no public demo account to use.');
        await api.login(demo.username, accounts.password);
        router.refresh();
      }
      const patients = await api.patients();
      const p = patients.find((x) => (x.active_medication_count ?? 0) >= 2) ?? patients[0];
      if (!p) throw new Error('There is no patient to screen yet.');
      await light('browser', 350);
      setActive('api');
      const t0 = performance.now();
      const pending = api.analyze(p.patient_id, 3, 'System page: request trace');
      const a = await pending;
      const roundTrip = Math.round(performance.now() - t0);
      const tm = a.timings;
      await light('api', 300);
      await light('postgres', tm ? Math.min(900, Math.max(250, tm.postgresMs * 6)) : 450);
      await light('neo4j', tm ? Math.min(1200, Math.max(250, tm.neo4jMs * 6)) : 450);
      await light('response', 300);
      setActive(null);
      setResult({ roundTrip, assessment: a, patient: p.full_name });
    } catch (e) {
      setError((e as Error).message || 'The trace failed.');
      setActive(null);
    } finally {
      setRunning(false);
    }
  };

  const tm = result?.assessment.timings;
  const server = tm?.totalMs;
  const other = tm ? Math.max(0, tm.totalMs - tm.postgresMs - tm.neo4jMs) : null;
  const net = result && server != null ? Math.max(0, result.roundTrip - server) : null;
  const max = Math.max(1, result?.roundTrip ?? 1);

  return (
    <section className="panel trace" aria-labelledby="trace-h" data-tour="trace">
      <div className="trace-head">
        <h2 id="trace-h" className="h-sm">Trace a real request</h2>
        <button type="button" className="btn btn-primary btn-sm" onClick={run} disabled={running} data-testid="trace-run">
          <Play size={13} /> {running ? 'Tracing' : signedIn ? 'Trace a request' : 'Sign in as the demo doctor and trace'}
        </button>
      </div>
      <ol className="trace-stages" aria-label="Request stages">
        {STAGES.map((s, i) => (
          <li key={s.id} className={`${active === s.id ? 'is-active' : ''}${done.has(s.id) ? ' is-done' : ''}`}>
            <span className="trace-node">{s.label}</span>
            {i < STAGES.length - 1 && <span className="trace-arrow" aria-hidden="true" />}
          </li>
        ))}
      </ol>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {result && (
        <div className="trace-result" data-testid="trace-result">
          <p className="small">Screened <strong>{result.patient}</strong>: {result.assessment.summary.direct_interaction_count} documented, {result.assessment.summary.multi_hop_candidate_count} candidate pathways.</p>
          <ul className="trace-bars">
            <li><span>Round trip measured in your browser</span><span className="tabular">{result.roundTrip} ms</span><i style={{ width: '100%' }} /></li>
            {tm ? (
              <>
                {net != null && <li><span>Network and frontend</span><span className="tabular">{net} ms</span><i style={{ width: `${(net / max) * 100}%` }} /></li>}
                <li><span>PostgreSQL</span><span className="tabular">{tm.postgresMs} ms</span><i style={{ width: `${(tm.postgresMs / max) * 100}%` }} /></li>
                <li><span>Neo4j</span><span className="tabular">{tm.neo4jMs} ms</span><i style={{ width: `${(tm.neo4jMs / max) * 100}%` }} /></li>
                {other != null && <li><span>API work in between</span><span className="tabular">{other} ms</span><i style={{ width: `${(other / max) * 100}%` }} /></li>}
              </>
            ) : (
              <li className="muted"><span>This server does not report per-stage timings yet, so only the round trip above is measured. The animation is an illustration.</span></li>
            )}
          </ul>
        </div>
      )}
    </section>
  );
}
