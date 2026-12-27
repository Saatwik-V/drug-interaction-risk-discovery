'use client';

import React, { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import NetworkCanvas from '@/components/ui/NetworkCanvas';
import { safeRedirectPath } from '@/lib/validation/safe-redirect';

interface DemoInfo {
  username: string;
  password: string;
  limits: { maxPatients: number; maxPrescriptionsPerPatient: number };
}

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Only same-site relative paths are honoured (prevents open redirects).
  const from = safeRedirectPath(searchParams.get('from'));

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set only when the server runs in public demo mode (DEMO_MODE=true). The demo password is
  // public on purpose; the admin account is never part of this.
  const [demo, setDemo] = useState<DemoInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/demo/info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.demo && data.account) setDemo(data.account as DemoInfo);
      })
      .catch(() => {
        // No demo box if the endpoint cannot be reached; the normal form still works.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        setError(data.error || 'Authentication failed. Please verify credentials.');
        return;
      }

      // Successful login
      router.push(from);
      router.refresh();
    } catch {
      setError('Network or server error encountered during login. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Fills only the username. Passwords are never stored in the app or the repo.
  const handleQuickFill = (demoUser: string) => {
    setUsername(demoUser);
    setError(null);
  };

  const handleDemoFill = () => {
    if (!demo) return;
    setUsername(demo.username);
    setPassword(demo.password);
    setError(null);
  };

  return (
    <div className="login-shell">
      <aside className="login-aside" aria-hidden="true">
        <NetworkCanvas />
        <div className="login-aside-copy">
          <span className="eyebrow"><span className="eyebrow-dot" /> RxGraph</span>
          <h2>Two databases. One question: what is hiding between these drugs?</h2>
          <p>
            PostgreSQL answers &ldquo;which pairs are documented?&rdquo; Neo4j answers &ldquo;which chains connect them?&rdquo;
          </p>
        </div>
      </aside>

      <section className="login-panel">
        <div className="login-card">
          <h1>Sign in</h1>
          {demo ? (
            <p className="login-sub">This is a public demo. Sign in with the demo doctor account below.</p>
          ) : (
            <p className="login-sub">Use the clinician or admin account created by <code className="mono">npm run db:seed-users</code>.</p>
          )}

          {demo && (
            <section className="demo-box" aria-labelledby="demo-box-title" data-testid="demo-box">
              <div className="demo-box-title" id="demo-box-title">
                Try the demo
                <span className="badge badge-doctor" style={{ padding: '1px 6px', fontSize: '0.64rem' }}>Doctor</span>
              </div>
              <p>
                These credentials are public on purpose. The data is synthetic, the demo allows at most {demo.limits.maxPatients}{' '}
                patients and {demo.limits.maxPrescriptionsPerPatient} prescriptions per patient, and it is not medical advice.
              </p>
              <dl>
                <dt>Username</dt>
                <dd>{demo.username}</dd>
                <dt>Password</dt>
                <dd>{demo.password}</dd>
              </dl>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleDemoFill} data-testid="demo-fill">
                Fill in the demo login
              </button>
            </section>
          )}

          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate={false}>
            <div className="form-group">
              <label className="form-label" htmlFor="username">Username</label>
              <input
                id="username"
                type="text"
                className="form-input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={demo ? demo.username : 'dr_sharma or admin'}
                required
                autoComplete="username"
                autoFocus
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                className="form-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Your password"
                required
                autoComplete="current-password"
              />
            </div>

            <button type="submit" className="btn btn-primary btn-lg" style={{ width: '100%', marginTop: 6 }} disabled={loading}>
              {loading ? (
                <>
                  <span className="spinner" style={{ width: 16, height: 16 }} />
                  Signing in...
                </>
              ) : (
                'Sign in'
              )}
            </button>
          </form>

          {!demo && (
            <div className="login-roles">
              <span className="login-roles-label">Fill in a username</span>
              <div className="login-roles-row">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleQuickFill('dr_sharma')}>
                  <span className="badge badge-doctor" style={{ padding: '1px 6px', fontSize: '0.64rem' }}>Doctor</span> dr_sharma
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleQuickFill('admin')}>
                  <span className="badge badge-admin" style={{ padding: '1px 6px', fontSize: '0.64rem' }}>Admin</span> admin
                </button>
              </div>
            </div>
          )}

          <p className="login-security">
            Passwords are checked against salted bcrypt hashes. The session lives in an HttpOnly cookie, and repeated failures are throttled.
          </p>
        </div>
      </section>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="app-container" style={{ maxWidth: 480, marginTop: 40, textAlign: 'center' }}>
          <div className="card" style={{ padding: '36px 32px' }}>
            <div className="spinner" style={{ margin: '0 auto 16px', width: 28, height: 28 }} />
            <p>Loading authentication console...</p>
          </div>
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
