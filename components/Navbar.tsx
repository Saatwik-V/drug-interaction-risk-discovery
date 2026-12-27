'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import StatusDot from '@/components/ui/StatusDot';
import CommandPalette from '@/components/ui/CommandPalette';

interface UserProfile {
  userId: number;
  username: string;
  fullName: string;
  role: 'DOCTOR' | 'ADMIN';
}

interface ServiceHealth {
  status: string;
  latencyMs?: number;
}
interface SystemHealth {
  status: 'operational' | 'degraded';
  services: { postgres: ServiceHealth; neo4j: ServiceHealth };
}

const PUBLIC_PATHS = ['/', '/login'];

export default function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const isPublic = PUBLIC_PATHS.includes(pathname);

  useEffect(() => {
    if (isPublic) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- existing fetch-on-mount/reset pattern kept as is for the Next 16 upgrade; see docs/04-design-decisions.md (follow-up: move to a data-fetching hook)
      setLoading(false);
      setUser(null);
      return;
    }
    let mounted = true;
    (async () => {
      try {
        const [userRes, healthRes] = await Promise.all([fetch('/api/auth/me'), fetch('/api/system/health')]);
        if (userRes.ok && mounted) {
          const data = await userRes.json();
          if (data.success) setUser(data.user);
        }
        if (healthRes.ok && mounted) setHealth(await healthRes.json());
      } catch {
        if (mounted) setUser(null);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [pathname, isPublic]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- existing fetch-on-mount/reset pattern kept as is for the Next 16 upgrade; see docs/04-design-decisions.md (follow-up: move to a data-fetching hook)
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

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
      router.push('/login');
      router.refresh();
    }
  };

  const links = [
    { href: '/dashboard', label: 'Patients', active: pathname === '/dashboard' || pathname.startsWith('/patients') },
    { href: '/alerts', label: 'Alerts', active: pathname === '/alerts' },
    { href: '/dbms-studio', label: 'DBMS Studio', active: pathname === '/dbms-studio', studio: true },
  ];

  const pgOk = health?.services.postgres.status === 'healthy';
  const neoOk = health?.services.neo4j.status === 'healthy';

  return (
    <header className="navbar">
      <div className="app-container">
        <div className="navbar-inner">
          <Link href={isPublic ? '/' : '/dashboard'} className="navbar-brand" aria-label="RxGraph home">
            <span className="brand-icon" aria-hidden="true">Rx</span>
            <span className="brand-text">
              <span className="brand-name">RxGraph</span>
              <span className="brand-sub">Risk Discovery</span>
            </span>
          </Link>

          {isPublic ? (
            <div className="navbar-right">
              {pathname === '/' && (
                <Link href="/login" className="btn btn-primary btn-sm">
                  Sign in
                </Link>
              )}
            </div>
          ) : (
            <>
              <nav className="navbar-nav" aria-label="Primary">
                {links.map((l) => (
                  <Link
                    key={l.href}
                    href={l.href}
                    aria-current={l.active ? 'page' : undefined}
                    className={`nav-link${l.active ? ' active' : ''}${l.studio ? ' nav-link-studio' : ''}`}
                  >
                    {l.label}
                  </Link>
                ))}
              </nav>

              <div className="navbar-right">
                {health && (
                  <div className="health-strip" role="status" aria-label="Database status">
                    <StatusDot
                      status={pgOk ? 'healthy' : 'down'}
                      label="PG"
                      title={pgOk ? `PostgreSQL up${health.services.postgres.latencyMs != null ? ` (${health.services.postgres.latencyMs} ms)` : ''}` : 'PostgreSQL unreachable'}
                    />
                    <span className="health-sep">/</span>
                    <StatusDot
                      status={neoOk ? 'healthy' : 'down'}
                      label="NEO4J"
                      title={neoOk ? `Neo4j up${health.services.neo4j.latencyMs != null ? ` (${health.services.neo4j.latencyMs} ms)` : ''}` : 'Neo4j unreachable (a free instance may be paused or waking up)'}
                    />
                  </div>
                )}

                {!loading && user && (
                  <button
                    type="button"
                    className="palette-trigger"
                    onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }))}
                    aria-label="Open command palette"
                  >
                    <span>Jump to</span>
                    <kbd>Ctrl K</kbd>
                  </button>
                )}

                {loading ? (
                  <span className="spinner" style={{ width: 14, height: 14 }} aria-label="Loading" />
                ) : user ? (
                  <span className="user-chip">
                    <span className="user-name">{user.username}</span>
                    <span className={`badge ${user.role === 'ADMIN' ? 'badge-admin' : 'badge-doctor'}`} style={{ fontSize: '0.66rem', padding: '2px 7px' }}>
                      {user.role}
                    </span>
                  </span>
                ) : (
                  <Link href="/login" className="btn btn-primary btn-sm">
                    Sign in
                  </Link>
                )}

                <div ref={menuRef} className="menu-wrap">
                  <button
                    type="button"
                    className={`icon-btn${menuOpen ? ' open' : ''}`}
                    aria-label="Menu"
                    aria-expanded={menuOpen}
                    aria-haspopup="menu"
                    onClick={() => setMenuOpen((o) => !o)}
                  >
                    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                    </svg>
                  </button>
                  {menuOpen && (
                    <div className="menu-panel" role="menu">
                      <div className="menu-heading mobile-only">Screens</div>
                      {links.map((l) => (
                        <Link key={l.href} href={l.href} role="menuitem" className="menu-item mobile-only">
                          {l.label}
                        </Link>
                      ))}
                      <div className="menu-heading">Explain and learn</div>
                      <Link href="/architecture" role="menuitem" className="menu-item">Architecture trace</Link>
                      <Link href="/guides" role="menuitem" className="menu-item">Viva demo guides</Link>
                      {user?.role === 'ADMIN' && (
                        <Link href="/admin" role="menuitem" className="menu-item">Admin console</Link>
                      )}
                      <div className="menu-heading">External inspectors</div>
                      <a href="http://localhost:7474" target="_blank" rel="noreferrer" role="menuitem" className="menu-item">
                        Neo4j Browser (:7474) <span aria-hidden="true">&#8599;</span>
                      </a>
                      {user && (
                        <>
                          <div className="menu-divider" />
                          <button type="button" role="menuitem" className="menu-item menu-danger" onClick={handleLogout}>
                            Sign out
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      {!isPublic && user && <CommandPalette role={user.role} />}
    </header>
  );
}
