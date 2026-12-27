'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import CommandPalette from '@/components/ui/CommandPalette';
import BrandMark from '@/components/Brand';
import { api, type SessionUser } from '@/lib/ui/api';
import { dotFor, useSystemStatus } from '@/lib/ui/use-status';
import { startTour } from '@/lib/ui/tour';


export default function Navbar({ session }: { session: SessionUser | null }) {
  const pathname = usePathname();
  const router = useRouter();
  // The signed-in user comes from the server layout (it reads the session cookie), so there is no extra request.
  const user = session;
  const loading = false;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const { status } = useSystemStatus();

  // eslint-disable-next-line react-hooks/set-state-in-effect -- close the menu when the route changes
  useEffect(() => setMenuOpen(false), [pathname]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      router.push('/login');
      router.refresh();
    }
  };

  const is = (p: string) => pathname === p || pathname.startsWith(`${p}/`);
  const links = [
    { href: user ? '/dashboard' : '/login', label: 'Product', active: is('/dashboard') || is('/patients') || is('/alerts') || is('/login') },
    { href: '/explore', label: 'Explore graph', active: is('/explore') },
    { href: '/learn', label: 'How it works', active: is('/learn') || is('/dbms-studio') || is('/guides') },
    { href: '/system', label: 'System', active: is('/system') || is('/architecture') || is('/status') },
    ...(user?.role === 'ADMIN' ? [{ href: '/admin', label: 'Admin', active: is('/admin') }] : []),
  ];

  const overall = status?.overall;
  const kind = dotFor(overall);
  const label = !status ? 'Checking' : overall === 'operational' ? 'All systems operational' : overall === 'degraded' ? 'Degraded' : 'Down';
  const services = status?.services ?? [];
  const tip = status
    ? services.map((s) => `${s.name}: ${s.state}${s.latencyMs != null ? ` (${s.latencyMs} ms)` : ''}`).join('\n')
    : 'Reading /api/system/status';

  return (
    <header className="navbar">
      <div className="app-container">
        <div className="navbar-inner">
          <Link href="/" className="brand" aria-label="RxGraph home">
            <BrandMark />
            <span>RxGraph</span>
          </Link>

          <nav className="navbar-nav" aria-label="Primary">
            {links.map((l) => (
              <Link key={l.label} href={l.href} aria-current={l.active ? 'page' : undefined} className={`nav-link${l.active ? ' active' : ''}`}>
                {l.label}
              </Link>
            ))}
          </nav>

          <div className="navbar-right">
            <button type="button" className="btn btn-ghost btn-sm guide-btn" data-testid="guide-btn" onClick={() => startTour(!!user)} aria-label="Start the guided tour">Guide</button>
            <Link href="/status" className="status-chip" data-tour="status-chip" title={tip} data-testid="status-chip" aria-label={`System status: ${label}. Open the status page.`}>
              <span className={`sdot sdot-${kind}`} aria-hidden="true" />
              <span className="status-chip-text">{label}</span>
            </Link>

            {!loading && user && (
              <button type="button" className="palette-trigger" onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }))} aria-label="Open command palette">
                <span>Jump to</span>
                <kbd>Ctrl K</kbd>
              </button>
            )}

            {!loading && user && (
              <span className="user-chip">
                <span className="user-name">{user.username}</span>
                <span className={`badge ${user.role === 'ADMIN' ? 'badge-admin' : 'badge-doctor'}`}>{user.role === 'ADMIN' ? 'Admin' : 'Doctor'}</span>
              </span>
            )}
            {!loading && !user && pathname !== '/login' && (
              <Link href="/login" className="btn btn-primary btn-sm">Sign in</Link>
            )}

            <div ref={menuRef} className="menu-wrap">
              <button type="button" className={`icon-btn${menuOpen ? ' open' : ''}`} aria-label="Menu" aria-expanded={menuOpen} aria-haspopup="menu" onClick={() => setMenuOpen((o) => !o)}>
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
              </button>
              {menuOpen && (
                <div className="menu-panel" role="menu">
                  <div className="menu-heading mobile-only">Go to</div>
                  {links.map((l) => (
                    <Link key={l.label} href={l.href} role="menuitem" className="menu-item mobile-only">{l.label}</Link>
                  ))}
                  {user && <Link href="/alerts" role="menuitem" className="menu-item mobile-only">Alerts</Link>}
                  <div className="menu-heading">Learn</div>
                  <Link href="/learn" role="menuitem" className="menu-item">How it works</Link>
                  {user && <Link href="/dbms-studio" role="menuitem" className="menu-item">DBMS Studio (runnable demos)</Link>}
                  <Link href="/guides" role="menuitem" className="menu-item">Viva demo guides</Link>
                  <div className="menu-heading">Engineering</div>
                  <Link href="/system" role="menuitem" className="menu-item">Live architecture and evidence</Link>
                  <Link href="/status" role="menuitem" className="menu-item">System status</Link>
                  <a href="https://github.com/Saatwik-V/drug-interaction-risk-discovery" target="_blank" rel="noreferrer noopener" role="menuitem" className="menu-item">Source on GitHub</a>
                  {user && (
                    <>
                      <div className="menu-divider" />
                      {user.role === 'DOCTOR' && <Link href="/alerts" role="menuitem" className="menu-item">Alerts and assessment history</Link>}
                      <button type="button" role="menuitem" className="menu-item menu-danger" onClick={logout}>Sign out</button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      {user && <CommandPalette role={user.role} />}
    </header>
  );
}
