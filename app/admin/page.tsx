'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import ForbiddenPanel from '@/components/ui/ForbiddenPanel';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import RestrictedAction from '@/components/admin/RestrictedAction';
import { useToast } from '@/components/ui/Toast';
import { api, type AlertRow, type SessionUser } from '@/lib/ui/api';
import { useDemoInfo } from '@/lib/ui/use-demo';
import { errorMessage } from '@/lib/ui/error-message';

const PROTECTED_USERNAMES = ['admin', 'dr_sharma'];

interface UserAccount {
  userId: number;
  username: string;
  fullName: string;
  role: 'DOCTOR' | 'ADMIN';
  isActive: boolean;
  createdAt: string;
}
interface EngineRole {
  rolname: string;
  rolcanlogin: boolean;
  rolsuper: boolean;
  rolinherit: boolean;
  member_of: string[];
}
interface Restricted {
  title: string;
  summary: string;
  sql: string;
}
type Tab = 'accounts' | 'roles' | 'audit' | 'studio';

const STUDIO: Array<{ tab: string; title: string; line: string }> = [
  { tab: 'constraints', title: 'RESTRICT and CASCADE', line: 'Try to delete a drug that is in use, then delete a patient and watch the children go.' },
  { tab: 'triggers', title: 'Triggers', line: 'Run an insert that the database itself rewrites and logs.' },
  { tab: 'procedures', title: 'Stored procedure', line: 'Screen a patient with one CALL, inside one transaction.' },
  { tab: 'queries', title: 'Advanced SQL', line: 'Window functions, CTEs and set operations on the real schema.' },
  { tab: 'ddl', title: 'Schema and normal forms', line: 'Every table, key and constraint read live from the catalog.' },
  { tab: 'roles', title: 'Roles and privileges', line: 'Prove the doctor login cannot read the password table.' },
  { tab: 'graph', title: 'Dual verification', line: 'The same answer from PostgreSQL and from Neo4j.' },
];

export default function AdminConsolePage() {
  const { addToast } = useToast();
  const { info } = useDemoInfo();
  const [me, setMe] = useState<SessionUser | null>(null);
  const [tab, setTab] = useState<Tab>('accounts');

  const [users, setUsers] = useState<UserAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'DOCTOR' | 'ADMIN'>('DOCTOR');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [pendingDelete, setPendingDelete] = useState<UserAccount | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [restricted, setRestricted] = useState<Restricted | null>(null);
  const [lastDcl, setLastDcl] = useState<string[] | null>(null);

  const [engineRoles, setEngineRoles] = useState<EngineRole[] | null>(null);
  const [rolesError, setRolesError] = useState<string | null>(null);
  const [boundary, setBoundary] = useState<{ errorCode?: string; errorMessage?: string; attemptedQuery?: string } | null>(null);
  const [alerts, setAlerts] = useState<AlertRow[] | null>(null);
  const [alertsError, setAlertsError] = useState<string | null>(null);

  const demoAdmin = useMemo(
    () => !!me && me.role === 'ADMIN' && !!info?.accounts.some((a) => a.role === 'ADMIN' && a.username === me.username),
    [me, info]
  );

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/users');
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      if (!res.ok) throw new Error('The account list could not be loaded.');
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'The account list could not be read.');
      setUsers(data.data || []);
    } catch (err) {
      setError(errorMessage(err) || 'The account list could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    api.me().then(setMe).catch(() => undefined);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount
    loadUsers();
  }, [loadUsers]);

  // load the other tabs lazily
  useEffect(() => {
    if (tab === 'roles' && !engineRoles && !rolesError) {
      fetch('/api/dbms/roles')
        .then(async (r) => {
          const d = await r.json();
          if (!r.ok || !d.success) throw new Error(d.error || 'The role catalog could not be read.');
          setEngineRoles(d.tier2PostgresEngineRoles ?? []);
        })
        .catch((e) => setRolesError(errorMessage(e) || "The role catalog could not be read."));
    }
    if (tab === 'audit' && !alerts && !alertsError) {
      api.alerts().then(setAlerts).catch((e) => setAlertsError(errorMessage(e) || "The assessments could not be loaded."));
    }
  }, [tab, engineRoles, rolesError, alerts, alertsError]);

  const uname = username.trim().toLowerCase() || 'dr_new';
  const dbRole = role === 'ADMIN' ? 'role_admin' : 'role_doctor';
  const createSql = `INSERT INTO user_accounts (username, full_name, password_hash, role)\nVALUES ('${uname}', '${fullName.trim() || 'Full name'}', <bcrypt hash>, '${role}');\nCREATE USER ${uname} WITH PASSWORD '***';\nGRANT ${dbRole} TO ${uname};`;

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setLastDcl(null);
    if (demoAdmin) {
      setRestricted({ title: 'Create account', summary: `Creating ${uname} writes a profile row and a real PostgreSQL login, then grants it ${dbRole}.`, sql: createSql });
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), fullName: fullName.trim(), password, role }),
      });
      const data = await res.json();
      if (data.code === 'DEMO_RESTRICTED') {
        setRestricted({ title: 'Create account', summary: data.error || 'The demo does not create accounts.', sql: createSql });
        return;
      }
      if (!res.ok || !data.success) {
        setFormError(data.error || 'The account was not created.');
        return;
      }
      addToast({ type: 'success', title: `Created ${data.data.username}`, message: `Role: ${data.data.role}` });
      setLastDcl(data.dclExecuted ?? null);
      setUsername('');
      setFullName('');
      setPassword('');
      setRole('DOCTOR');
      loadUsers();
    } catch {
      setFormError('The server could not be reached. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const askDelete = (u: UserAccount) => {
    setDeleteError(null);
    if (demoAdmin) {
      setRestricted({ title: `Remove ${u.username}`, summary: `Removing ${u.username} drops the PostgreSQL login and deletes the profile row.`, sql: `DROP USER ${u.username};\nDELETE FROM user_accounts WHERE username = '${u.username}';` });
      return;
    }
    setPendingDelete(u);
  };
  const doDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/admin/users?username=${encodeURIComponent(pendingDelete.username)}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.code === 'DEMO_RESTRICTED') {
        setRestricted({ title: `Remove ${pendingDelete.username}`, summary: data.error || 'The demo does not remove accounts.', sql: `DROP USER ${pendingDelete.username};` });
        setPendingDelete(null);
        return;
      }
      if (!res.ok || !data.success) {
        setDeleteError(data.error || 'The account was not removed.');
        return;
      }
      addToast({ type: 'success', title: `Removed ${pendingDelete.username}` });
      setPendingDelete(null);
      loadUsers();
    } catch {
      setDeleteError('The server could not be reached. Try again.');
    } finally {
      setDeleting(false);
    }
  };

  const testBoundary = async () => {
    setBoundary(null);
    try {
      const res = await fetch('/api/dbms/roles', { method: 'POST' });
      const d = await res.json();
      setBoundary(d);
    } catch {
      setBoundary({ errorMessage: 'The test could not run. Try again.' });
    }
  };

  if (forbidden) {
    return (
      <div className="app-container">
        <ForbiddenPanel requiredRole="ADMIN" message="User and role management is restricted to the ADMIN role." />
      </div>
    );
  }

  const doctors = users.filter((u) => u.role === 'DOCTOR').length;
  const admins = users.length - doctors;

  return (
    <div className="app-container page admin">
      <header className="page-head">
        <div>
          <h1>Administration</h1>
          <p className="muted">Accounts, roles and grants, audit trail and the database studio.</p>
        </div>
        {demoAdmin && (
          <span className="badge badge-admin" data-testid="demo-admin-badge" title="Changes are previewed as SQL and not run">Read-only demo admin</span>
        )}
      </header>

      {demoAdmin && (
        <div className="alert alert-info" role="note">
          You are the demo admin. Reading works everywhere. Changes show the SQL they would run instead of running it.
        </div>
      )}

      <div className="tabs" role="tablist" aria-label="Administration sections">
        {([['accounts', 'Accounts'], ['roles', 'Roles and grants'], ['audit', 'Audit and alerts'], ['studio', 'Database studio']] as Array<[Tab, string]>).map(([k, label]) => (
          <button key={k} type="button" role="tab" id={`tab-${k}`} aria-selected={tab === k} aria-controls={`panel-${k}`} className={`tab${tab === k ? ' on' : ''}`} data-testid={`admin-tab-${k}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {restricted && <RestrictedAction title={restricted.title} summary={restricted.summary} sql={restricted.sql} onClose={() => setRestricted(null)} />}

      {tab === 'accounts' && (
        <div role="tabpanel" id="panel-accounts" aria-labelledby="tab-accounts" className="admin-grid">
          <section className="panel">
            <div className="kpis kpis-inline" aria-label="Account totals">
              <div className="kpi"><span className="kpi-label">Accounts</span><span className="kpi-value">{loading ? '...' : users.length}</span></div>
              <div className="kpi"><span className="kpi-label">Doctors</span><span className="kpi-value">{loading ? '...' : doctors}</span></div>
              <div className="kpi"><span className="kpi-label">Admins</span><span className="kpi-value">{loading ? '...' : admins}</span></div>
            </div>
            {error && <div className="alert alert-error" role="alert">{error} <button type="button" className="btn btn-ghost btn-sm" onClick={loadUsers}>Try again</button></div>}
            {loading ? (
              <div role="status" aria-label="Loading accounts">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 40, marginBottom: 8 }} />)}</div>
            ) : (
              <div className="table-responsive">
                <table className="table" data-testid="users-table">
                  <thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Status</th><th>Created</th><th><span className="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.userId}>
                        <td className="mono"><strong>{u.username}</strong></td>
                        <td>{u.fullName}</td>
                        <td><span className={`badge ${u.role === 'ADMIN' ? 'badge-admin' : 'badge-doctor'}`}>{u.role === 'ADMIN' ? 'Admin' : 'Doctor'}</span></td>
                        <td>{u.isActive ? <span className="badge badge-safe">Active</span> : <span className="badge">Disabled</span>}</td>
                        <td className="muted small">{new Date(u.createdAt).toLocaleDateString()}</td>
                        <td>
                          {PROTECTED_USERNAMES.includes(u.username) ? (
                            <span className="muted small" title="Seeded accounts are referenced by prescriptions and assessments, so the foreign keys protect them.">Protected by foreign keys</span>
                          ) : (
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => askDelete(u)}>Remove</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {lastDcl && (
              <div className="verify" data-testid="dcl-executed">
                <strong>Statements that ran</strong>
                <div className="code-block"><code>{lastDcl.join('\n')}</code></div>
              </div>
            )}
          </section>

          <section className="panel">
            <h2 className="h-sm">Create an account</h2>
            <p className="muted small">Adds a profile row and a real PostgreSQL login.</p>
            {formError && <div className="alert alert-error" role="alert">{formError}</div>}
            <form onSubmit={submitCreate} data-testid="create-user-form">
              <div className="form-group">
                <label className="form-label" htmlFor="new-username">Username</label>
                <input id="new-username" className="form-input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="dr_mehta" required autoComplete="off" />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="new-fullname">Full name</label>
                <input id="new-fullname" className="form-input" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Dr. Priya Mehta" required />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="new-role">Role</label>
                <select id="new-role" className="form-select" value={role} onChange={(e) => setRole(e.target.value as 'DOCTOR' | 'ADMIN')}>
                  <option value="DOCTOR">Doctor: screens patients</option>
                  <option value="ADMIN">Admin: manages accounts</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="new-password">Initial password</label>
                <input id="new-password" type="password" className="form-input" value={password} onChange={(e) => setPassword(e.target.value)} minLength={6} required={!demoAdmin} autoComplete="new-password" placeholder="At least 6 characters" />
              </div>
              <button type="submit" className="btn btn-primary" disabled={submitting} data-testid="create-user-submit" style={{ width: '100%' }}>
                {submitting ? 'Creating' : demoAdmin ? 'Show the SQL this would run' : 'Create account'}
              </button>
            </form>
          </section>
        </div>
      )}

      {tab === 'roles' && (
        <div role="tabpanel" id="panel-roles" aria-labelledby="tab-roles" className="admin-stack">
          <section className="panel">
            <h2 className="h-sm">Roles in the PostgreSQL engine</h2>
            <p className="muted small">Read live from <code>pg_roles</code>. The app connects as one of two least-privilege roles.</p>
            {rolesError && <div className="alert alert-error" role="alert">{rolesError}</div>}
            {!engineRoles && !rolesError && <div className="skeleton" style={{ height: 120 }} role="status" aria-label="Loading roles" />}
            {engineRoles && (
              <div className="table-responsive">
                <table className="table" data-testid="engine-roles">
                  <thead><tr><th>Role</th><th>Can log in</th><th>Superuser</th><th>Member of</th></tr></thead>
                  <tbody>
                    {engineRoles.map((r) => (
                      <tr key={r.rolname}>
                        <td className="mono"><strong>{r.rolname}</strong></td>
                        <td>{r.rolcanlogin ? 'yes' : 'no'}</td>
                        <td>{r.rolsuper ? 'yes' : 'no'}</td>
                        <td className="mono small">{r.member_of?.length ? r.member_of.join(', ') : 'none'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="panel">
            <h2 className="h-sm">Prove the boundary</h2>
            <p className="muted small">Connects as the doctor login and tries to read the password table. PostgreSQL must refuse.</p>
            <button type="button" className="btn btn-secondary" onClick={testBoundary} data-testid="boundary-test">Run the test</button>
            {boundary && (
              <div className={`alert ${boundary.errorCode === '42501' ? 'alert-success' : 'alert-error'}`} role="status" data-testid="boundary-result">
                {boundary.errorCode === '42501' ? 'Refused by PostgreSQL (42501, permission denied), as designed.' : boundary.errorMessage || 'Unexpected result.'}
                {boundary.attemptedQuery && <div className="code-block"><code>{boundary.attemptedQuery}</code></div>}
              </div>
            )}
          </section>
          <section className="panel">
            <h2 className="h-sm">Change a grant</h2>
            <p className="muted small">Grants are statements, not buttons. See what each change would run.</p>
            <div className="row-actions">
              <button type="button" className="btn btn-secondary btn-sm" data-testid="preview-grant"
                onClick={() => setRestricted({ title: 'Grant a role', summary: 'Gives a login the doctor permissions: read drugs, write patients and prescriptions.', sql: 'GRANT role_doctor TO dr_new;' })}>
                Grant doctor access
              </button>
              <button type="button" className="btn btn-secondary btn-sm" data-testid="preview-revoke"
                onClick={() => setRestricted({ title: 'Revoke a role', summary: 'Takes the doctor permissions away. The login keeps existing but can read nothing.', sql: 'REVOKE role_doctor FROM dr_new;' })}>
                Revoke doctor access
              </button>
            </div>
          </section>
        </div>
      )}

      {tab === 'audit' && (
        <div role="tabpanel" id="panel-audit" aria-labelledby="tab-audit" className="admin-stack">
          <section className="panel">
            <h2 className="h-sm">Recent risk assessments</h2>
            <p className="muted small">Every screening is saved with who ran it, how deep it searched and what it found.</p>
            {alertsError && <div className="alert alert-error" role="alert">{alertsError}</div>}
            {!alerts && !alertsError && <div className="skeleton" style={{ height: 160 }} role="status" aria-label="Loading assessments" />}
            {alerts && alerts.length === 0 && <div className="empty"><strong>Nothing logged yet</strong>Open a patient and run a screening.</div>}
            {alerts && alerts.length > 0 && (
              <div className="table-responsive">
                <table className="table" data-testid="audit-table">
                  <thead><tr><th>When</th><th>Patient</th><th>Run by</th><th>Depth</th><th>Direct</th><th>Hidden</th></tr></thead>
                  <tbody>
                    {alerts.slice(0, 25).map((a) => (
                      <tr key={a.assessment_id}>
                        <td className="muted small">{new Date(a.created_at).toLocaleString()}</td>
                        <td><Link href={`/patients/${a.patient_id}`}>{a.patient_name}</Link></td>
                        <td className="mono small">{a.performed_by}</td>
                        <td className="tabular">{a.max_hop_depth} hops</td>
                        <td className="tabular">{a.direct_interaction_count}</td>
                        <td className="tabular">{a.multi_hop_candidate_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="small"><Link href="/alerts">Open the full alert view</Link></p>
          </section>
        </div>
      )}

      {tab === 'studio' && (
        <div role="tabpanel" id="panel-studio" aria-labelledby="tab-studio" className="admin-stack">
          <p className="muted">Runnable demos of what the database does on its own. Each opens in the studio.</p>
          <ul className="studio-tiles">
            {STUDIO.map((s) => (
              <li key={s.tab}>
                <Link href={`/dbms-studio#${s.tab}`} className="studio-tile no-underline" data-testid={`studio-${s.tab}`}>
                  <strong>{s.title}</strong>
                  <span>{s.line}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ConfirmDialog
        isOpen={!!pendingDelete}
        title="Remove account"
        message={pendingDelete ? `This drops the PostgreSQL login and deletes the profile for '${pendingDelete.username}'. It cannot be undone.${deleteError ? ` ${deleteError}` : ''}` : ''}
        confirmText="Remove account"
        destructive
        loading={deleting}
        onConfirm={doDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
