'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import CommandPalette from '@/components/ui/CommandPalette';
import BrandMark from '@/components/Brand';
import { api, type SessionUser } from '@/lib/ui/api';
import { dotFor, useSystemStatus } from '@/lib/ui/use-status';
import { startTour } from '@/lib/ui/tour';

interface NavLink {
  href: string;
  label: string;
  /** Path prefixes that light this item. */
  match: string[];
}

/** The top bar follows the work of whoever is signed in; everything else lives in the menu. */
function linksFor(user: SessionUser | null): NavLink[] {
  if (!user) {
    return [
      { href: '/learn', label: 'How it works', match: ['/learn'] },
      { href: '/system', label: 'Under the hood', match: ['/system', '/architecture', '/status'] },
    ];
  }
  const patients = { href: '/dashboard', label: 'Patients', match: ['/dashboard', '/patients'] };
  const lab = { href: '/dbms-studio', label: 'Database lab', match: ['/dbms-studio'] };
  if (user.role === 'ADMIN') return [{ href: '/admin', label: 'Console', match: ['/admin'] }, patients, lab];
  return [
    patients,
    { href: '/explore', label: 'Explore', match: ['/explore'] },
    { href: '/alerts', label: 'History', match: ['/alerts'] },
    lab,
  ];
}

export default function Navbar({ session: user }: { session: SessionUser | null }) {
  const pathname = usePathname();
  const router = useRouter();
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

  const links = linksFor(user);
  const active = (l: NavLink) => l.match.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  const overall = status?.overall;
  const label = !status ? 'Checking' : overall === 'operational' ? 'All systems operational' : overall === 'degraded' ? 'Degraded' : 'Down';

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
              <Link key={l.label} href={l.href} aria-current={active(l) ? 'page' : undefined} className={`nav-link${active(l) ? ' active' : ''}`}>
                {l.label}
              </Link>
            ))}
          </nav>

          <div className="navbar-right">
            <Link href="/status" className="status-dot-link" data-tour="status-chip" data-testid="status-chip" title={label} aria-label={`System status: ${label}. Open the status page.`}>
              <span className={`sdot sdot-${dotFor(overall)}`} aria-hidden="true" />
              <span className="sr-only">{label}</span>
            </Link>

            {!user && pathname !== '/login' && <Link href="/login" className="btn btn-primary btn-sm">Sign in</Link>}

            <div ref={menuRef} className="menu-wrap">
              <button type="button" className={`menu-button${menuOpen ? ' open' : ''}`} aria-label="Menu" aria-expanded={menuOpen} aria-haspopup="menu" onClick={() => setMenuOpen((o) => !o)}>
                {user && <span className="menu-who">{user.username}</span>}
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
              </button>
              {menuOpen && (
                <div className="menu-panel" role="menu">
                  {user && <div className="menu-heading">Signed in as {user.username} ({user.role === 'ADMIN' ? 'Admin' : 'Doctor'})</div>}
                  <div className="mobile-only">
                    {links.map((l) => (
                      <Link key={l.label} href={l.href} role="menuitem" className="menu-item">{l.label}</Link>
                    ))}
                    <div className="menu-divider" />
                  </div>
                  <button type="button" role="menuitem" className="menu-item" data-testid="guide-btn" onClick={() => { setMenuOpen(false); startTour(!!user); }}>
                    Take the guided tour
                  </button>
                  <Link href="/learn" role="menuitem" className="menu-item">How it works</Link>
                  <Link href="/system" role="menuitem" className="menu-item">Under the hood</Link>
                  <Link href="/status" role="menuitem" className="menu-item">System status</Link>
                  <Link href="/guides" role="menuitem" className="menu-item">Viva demo guides</Link>
                  <a href="https://github.com/Saatwik-V/drug-interaction-risk-discovery" target="_blank" rel="noreferrer noopener" role="menuitem" className="menu-item">Source on GitHub</a>
                  {user && (
                    <>
                      <div className="menu-divider" />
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
