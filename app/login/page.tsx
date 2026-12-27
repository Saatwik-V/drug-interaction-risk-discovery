'use client';

import React, { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import DemoChooser from '@/components/auth/DemoChooser';
import { api } from '@/lib/ui/api';
import { useDemoInfo } from '@/lib/ui/use-demo';
import { safeRedirectPath } from '@/lib/validation/safe-redirect';
import type { DemoAccount } from '@/lib/contracts/v2';

function LoginContent() {
  const router = useRouter();
  const params = useSearchParams();
  const rawFrom = params.get('from');
  const { info, loaded } = useDemoInfo();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [entering, setEntering] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const go = (role: 'DOCTOR' | 'ADMIN') => {
    router.push(rawFrom ? safeRedirectPath(rawFrom) : role === 'ADMIN' ? '/admin' : '/dashboard');
    router.refresh();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const r = await api.login(username, password);
      go(r.user?.role ?? 'DOCTOR');
    } catch (err) {
      setError((err as Error).message || 'Authentication failed. Check the username and password.');
    } finally {
      setBusy(false);
    }
  };

  const enter = async (a: DemoAccount) => {
    if (!info) return;
    setError(null);
    setEntering(a.username);
    try {
      await api.login(a.username, info.password);
      go(a.role);
    } catch (err) {
      setError(`${(err as Error).message || 'Sign-in failed.'} The demo accounts may not be seeded on this server yet.`);
      setEntering(null);
    }
  };

  const fillDemo = () => {
    const first = info?.accounts.find((a) => a.role === 'DOCTOR') ?? info?.accounts[0];
    if (!first || !info) return;
    setUsername(first.username);
    setPassword(info.password);
    setError(null);
  };

  const hasDemo = !!info;

  return (
    <div className="app-container page login">
      <div className="login-grid">
        <section aria-labelledby="login-h" className="login-left">
          <h1 id="login-h">{hasDemo ? 'Choose who to sign in as' : 'Sign in'}</h1>
          {hasDemo ? (
            <>
              <p className="login-lede">One click. Synthetic patients, public password.</p>
              <div data-testid="demo-box">
                <DemoChooser accounts={info!.accounts} busy={entering} onEnter={enter} />
                <dl className="cred">
                  <dt>Shared password</dt>
                  <dd className="mono" data-testid="demo-password">{info!.password}</dd>
                  <dt>Usernames</dt>
                  <dd className="mono">{info!.accounts.map((a) => a.username).join(', ')}</dd>
                </dl>
                <p className="small muted">Prefer to type it yourself?{' '}
                  <button type="button" className="link-btn" onClick={fillDemo} data-testid="demo-fill">Fill in the demo login</button>
                </p>
                {info!.restrictions.length > 0 && (
                  <div className="restrict" data-testid="demo-restrictions">
                    <h2 className="h-sm">Demo limits</h2>
                    <ul>{info!.restrictions.map((r) => <li key={r}>{r}</li>)}</ul>
                  </div>
                )}
              </div>
            </>
          ) : (
            <p className="login-lede">
              {loaded ? <>Use the clinician or admin account created by <code className="mono">npm run db:seed-users</code>.</> : 'Checking whether this is the public demo.'}
            </p>
          )}
        </section>

        <section className="login-right" aria-label="Sign in with a username">
          <form onSubmit={submit} className="panel login-card">
            <h2 className="h-sm">Sign in with a username</h2>
            {error && <div className="alert alert-error" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
            <div className="form-group">
              <label className="form-label" htmlFor="username">Username</label>
              <input id="username" className="form-input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder={hasDemo ? info!.accounts[0].username : 'dr_sharma or admin'} required autoComplete="username" />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="password">Password</label>
              <input id="password" type="password" className="form-input" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your password" required autoComplete="current-password" />
            </div>
            <button type="submit" className="btn btn-primary btn-lg" style={{ width: '100%' }} disabled={busy}>
              {busy ? 'Signing in' : 'Sign in'}
            </button>
            <p className="small muted" style={{ marginTop: 12 }}>
              Passwords are checked against salted bcrypt hashes. The session lives in an HttpOnly cookie and repeated failures are throttled.
            </p>
          </form>
        </section>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="app-container page"><div className="skeleton" style={{ height: 320 }} /></div>}>
      <LoginContent />
    </Suspense>
  );
}
