'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Plus, Search, Trash2 } from 'lucide-react';
import AddPatientModal from '@/components/modals/AddPatientModal';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { SeverityGlyph } from '@/components/ui/SeverityPill';
import { useToast } from '@/components/ui/Toast';
import { api, type AlertRow, type Patient, type PatientRisk, type SessionUser } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';
import { normalizeSeverity, severityRank } from '@/lib/ui/graph/severity';

export const dynamic = 'force-dynamic';

function ForbiddenRedirectToast() {
  const sp = useSearchParams();
  const router = useRouter();
  const { addToast } = useToast();
  useEffect(() => {
    if (sp.get('forbidden') === 'admin') {
      addToast({ type: 'error', title: 'The admin console needs a different role', message: 'That section is limited to the ADMIN role. You are signed in as a doctor.' });
      router.replace('/dashboard');
    }
  }, [sp, addToast, router]);
  return null;
}

/** Summary of the latest saved screening per patient (from /api/alerts). Patients never screened have no entry. */
function riskFromAlerts(rows: AlertRow[]): { byPatient: Map<number, PatientRisk>; drugCounts: Array<[string, number]>; longest: number } {
  const latest = new Map<number, AlertRow>();
  for (const r of rows) {
    const old = latest.get(r.patient_id);
    if (!old || r.created_at > old.created_at) latest.set(r.patient_id, r);
  }
  const byPatient = new Map<number, PatientRisk>();
  const drugs = new Map<string, number>();
  let longest = 0;
  for (const [pid, row] of latest) {
    const risk: PatientRisk = { major: 0, moderate: 0, minor: 0, direct: 0, hidden: 0, longestHop: 0, maxSeverity: 'None' };
    for (const f of row.findings) {
      const sev = normalizeSeverity(f.severity_level);
      if (sev === 'Major') risk.major++;
      else if (sev === 'Moderate') risk.moderate++;
      else if (sev === 'Minor') risk.minor++;
      if (severityRank(sev) > severityRank(risk.maxSeverity)) risk.maxSeverity = sev;
      if (f.hop_count === 1) risk.direct++;
      else {
        risk.hidden++;
        risk.longestHop = Math.max(risk.longestHop, f.hop_count);
      }
      if (sev === 'Major') {
        for (const n of new Set(f.traversal_path.split(/\s*(?:<->|->)\s*/).map((s) => s.trim()).filter(Boolean))) drugs.set(n, (drugs.get(n) ?? 0) + 1);
      }
    }
    longest = Math.max(longest, risk.longestHop);
    byPatient.set(pid, risk);
  }
  return { byPatient, drugCounts: [...drugs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6), longest };
}

type SortKey = 'name' | 'meds' | 'risk' | 'hidden';
type Filter = 'all' | 'major' | 'hidden' | 'unscreened';

function Dashboard() {
  const { addToast } = useToast();
  const [allPatients, setPatients] = useState<Patient[]>([]);
  const [scope, setScope] = useState<'mine' | 'all' | null>(null);
  const [alerts, setAlerts] = useState<AlertRow[] | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('risk');
  const [filter, setFilter] = useState<Filter>('all');
  const [addOpen, setAddOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ id: number; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [p, me] = await Promise.all([api.patients(), api.me().catch(() => null)]);
      setPatients(p);
      setUser(me);
    } catch (e) {
      setError(errorMessage(e) || 'The patient list could not be loaded.');
    } finally {
      setLoading(false);
    }
    api.alerts().then(setAlerts).catch(() => setAlerts([]));
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load once on mount
    load();
  }, [load]);

  // A doctor sees their own panel first; the whole practice is one click away.
  const panelMine = useMemo(() => (user?.role === 'DOCTOR' ? allPatients.filter((p) => p.primary_doctor === user.username) : []), [allPatients, user]);
  const hasPanels = panelMine.length > 0 && panelMine.length < allPatients.length;
  const effectiveScope = hasPanels ? scope ?? 'mine' : 'all';
  const patients = effectiveScope === 'mine' ? panelMine : allPatients;
  const summary = useMemo(() => {
    const ids = new Set(patients.map((p) => p.patient_id));
    return riskFromAlerts((alerts ?? []).filter((a) => ids.has(a.patient_id)));
  }, [alerts, patients]);
  const riskOf = useCallback((p: Patient): PatientRisk | undefined => p.risk ?? summary.byPatient.get(p.patient_id), [summary]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let list = patients.filter((p) => !needle || p.full_name.toLowerCase().includes(needle) || p.mrn.toLowerCase().includes(needle) || (p.primary_condition ?? '').toLowerCase().includes(needle));
    if (filter !== 'all') {
      list = list.filter((p) => {
        const r = riskOf(p);
        if (filter === 'unscreened') return !r;
        if (filter === 'major') return !!r && r.major > 0;
        return !!r && r.hidden > 0;
      });
    }
    const score = (p: Patient) => {
      const r = riskOf(p);
      return r ? severityRank(r.maxSeverity) * 1000 + r.major * 20 + r.moderate * 4 + r.hidden : -1;
    };
    return [...list].sort((a, b) => {
      if (sort === 'name') return a.full_name.localeCompare(b.full_name);
      if (sort === 'meds') return (b.active_medication_count ?? 0) - (a.active_medication_count ?? 0);
      if (sort === 'hidden') return (riskOf(b)?.hidden ?? -1) - (riskOf(a)?.hidden ?? -1);
      return score(b) - score(a);
    });
  }, [patients, q, filter, sort, riskOf]);

  const screened = patients.filter((p) => riskOf(p)).length;
  const dist = useMemo(() => {
    const d = { Major: 0, Moderate: 0, Minor: 0, None: 0, Unscreened: 0 };
    for (const p of patients) {
      const r = riskOf(p);
      if (!r) d.Unscreened++;
      else if (r.maxSeverity === 'Major') d.Major++;
      else if (r.maxSeverity === 'Moderate') d.Moderate++;
      else if (r.maxSeverity === 'Minor') d.Minor++;
      else d.None++;
    }
    return d;
  }, [patients, riskOf]);
  const hiddenTotal = patients.reduce((s, p) => s + (riskOf(p)?.hidden ?? 0), 0);
  const maxDrug = summary.drugCounts[0]?.[1] ?? 1;

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/patients/${pendingDelete.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Deletion failed.');
      addToast({ type: 'success', title: 'Patient deleted (CASCADE)', message: data.message });
      setPatients((l) => l.filter((p) => p.patient_id !== pendingDelete.id));
    } catch (e) {
      addToast({ type: 'error', title: 'Deletion failed', message: errorMessage(e) });
    } finally {
      setDeleting(false);
      setPendingDelete(null);
    }
  };

  return (
    <div className="app-container page">
      <Suspense fallback={null}><ForbiddenRedirectToast /></Suspense>
      <div className="page-head">
        <div>
          <h1>Patients</h1>
          <p>
            {user ? `Signed in as ${user.fullName || user.username}. ` : ''}
            {loading ? 'Loading the panel.' : `${patients.length} synthetic ${patients.length === 1 ? 'patient' : 'patients'}, ${screened} screened.`}
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setAddOpen(true)}><Plus size={15} /> Add Synthetic Patient</button>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <strong>The patient list could not be loaded.</strong> {error}{' '}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setLoading(true); load(); }}>Try again</button>
        </div>
      )}

      {!error && (
        <section className="overview" aria-label="Panel overview">
          <div className="ov-block">
            <h2 className="h-sm">Highest severity per patient</h2>
            {alerts === null ? <div className="skeleton" style={{ height: 26 }} /> : (
              <>
                <div className="dist" role="img" aria-label={`Of ${patients.length} patients: ${dist.Major} Major, ${dist.Moderate} Moderate, ${dist.Minor} Minor, ${dist.None} none found, ${dist.Unscreened} not screened`}>
                  {(['Major', 'Moderate', 'Minor', 'None', 'Unscreened'] as const).map((k) => dist[k] > 0 && (
                    <span key={k} className={`dist-seg dist-${k.toLowerCase()}`} style={{ flexGrow: dist[k] }} title={`${k}: ${dist[k]}`} />
                  ))}
                </div>
                <ul className="dist-key">
                  <li><SeverityGlyph severity="Major" size={9} /> Major {dist.Major}</li>
                  <li><SeverityGlyph severity="Moderate" size={9} /> Moderate {dist.Moderate}</li>
                  <li><SeverityGlyph severity="Minor" size={9} /> Minor {dist.Minor}</li>
                  <li>None found {dist.None}</li>
                  <li>Not screened {dist.Unscreened}</li>
                </ul>
              </>
            )}
          </div>
          <div className="ov-block">
            <h2 className="h-sm">Hidden pathways</h2>
            <p className="ov-big tabular">{alerts === null ? '...' : hiddenTotal}</p>
            <p className="small muted">
              {alerts === null ? '' : `candidate pathways across the panel that a pairwise lookup cannot see${summary.longest ? `. The longest is ${summary.longest} hops.` : '.'}`}
            </p>
          </div>
          <div className="ov-block">
            <h2 className="h-sm">Drugs in the most Major findings</h2>
            {alerts === null ? <div className="skeleton" style={{ height: 80 }} /> : summary.drugCounts.length === 0 ? (
              <p className="small muted">No Major findings in the saved screenings.</p>
            ) : (
              <ul className="bars">
                {summary.drugCounts.map(([d, n]) => (
                  <li key={d}><span className="bars-label">{d}</span><span className="bars-track"><span className="bars-fill" style={{ width: `${(n / maxDrug) * 100}%` }} /></span><span className="tabular bars-n">{n}</span></li>
                ))}
              </ul>
            )}
          </div>
          <p className="ov-src small muted">Figures come from the latest saved screening of each patient (the assessment history), not from a new run.</p>
        </section>
      )}

      <div className="toolbar">
        {hasPanels && (
          <div className="seg" role="group" aria-label="Which patients">
            <button type="button" className={`seg-btn${effectiveScope === 'mine' ? ' on' : ''}`} aria-pressed={effectiveScope === 'mine'} onClick={() => setScope('mine')} data-testid="scope-mine">My panel ({panelMine.length})</button>
            <button type="button" className={`seg-btn${effectiveScope === 'all' ? ' on' : ''}`} aria-pressed={effectiveScope === 'all'} onClick={() => setScope('all')} data-testid="scope-all">All patients ({allPatients.length})</button>
          </div>
        )}
        <div className="search">
          <Search size={15} aria-hidden="true" />
          <input type="search" placeholder="Search by name, MRN or condition" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search patients" />
        </div>
        <div className="seg" role="group" aria-label="Filter patients">
          {([['all', 'All'], ['major', 'Has Major'], ['hidden', 'Has hidden pathway'], ['unscreened', 'Not screened']] as Array<[Filter, string]>).map(([k, label]) => (
            <button key={k} type="button" className={`seg-btn${filter === k ? ' on' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</button>
          ))}
        </div>
        <label className="sort">
          <span className="muted small">Sort by</span>
          <select className="form-select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
            <option value="risk">Highest risk</option>
            <option value="hidden">Most hidden pathways</option>
            <option value="meds">Most medicines</option>
            <option value="name">Name</option>
          </select>
        </label>
      </div>

      <div className="panel table-panel">
        {loading ? (
          <div role="status" aria-label="Loading patients">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton" style={{ height: 46, marginBottom: 8 }} />)}</div>
        ) : rows.length === 0 ? (
          <div className="empty">
            <strong>{patients.length === 0 ? 'No patients yet' : 'No patient matches'}</strong>
            {patients.length === 0 ? 'Add a synthetic patient to start screening.' : 'Clear the search or change the filter.'}
          </div>
        ) : (
          <div className="table-responsive">
            <table className="table patient-table">
              <thead>
                <tr><th>Patient</th><th>Medicines</th><th>Risk summary</th><th>Longest hidden pathway</th><th /></tr>
              </thead>
              <tbody>
                {rows.map((p, rowIx) => {
                  const r = riskOf(p);
                  return (
                    <tr key={p.patient_id} data-testid="patient-row" data-tour={rowIx === 0 ? 'patient-row' : undefined}>
                      <td>
                        <Link href={`/patients/${p.patient_id}`} className="pt-link no-underline"><strong>{p.full_name}</strong></Link>
                        <div className="muted small">{p.primary_condition || 'No condition recorded'}, <span className="mono">{p.mrn}</span></div>
                      </td>
                      <td className="tabular">{p.active_medication_count ?? 0}</td>
                      <td>
                        {r ? (
                          <span className="risk-chips">
                            {r.major > 0 && <span className="rc rc-major"><SeverityGlyph severity="Major" size={9} />{r.major} Major</span>}
                            {r.moderate > 0 && <span className="rc rc-moderate"><SeverityGlyph severity="Moderate" size={9} />{r.moderate} Moderate</span>}
                            {r.minor > 0 && <span className="rc rc-minor"><SeverityGlyph severity="Minor" size={9} />{r.minor} Minor</span>}
                            {r.major + r.moderate + r.minor === 0 && <span className="muted small">None found</span>}
                          </span>
                        ) : (
                          <span className="muted small">Not screened yet</span>
                        )}
                      </td>
                      <td>{r ? (r.hidden > 0 ? <span><strong className="tabular">{r.longestHop}</strong> hops <span className="muted small">({r.hidden} hidden)</span></span> : <span className="muted small">None</span>) : <span className="muted small">Not screened</span>}</td>
                      <td className="right">
                        <Link href={`/patients/${p.patient_id}`} className="btn btn-secondary btn-sm">Open</Link>{' '}
                        <button type="button" className="btn btn-ghost btn-sm" aria-label={`Delete ${p.full_name}`} onClick={() => setPendingDelete({ id: p.patient_id, name: p.full_name })}><Trash2 size={14} /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <AddPatientModal isOpen={addOpen} onClose={() => setAddOpen(false)} onSuccess={() => { setAddOpen(false); addToast({ type: 'success', title: 'Patient created', message: 'The synthetic patient was saved in PostgreSQL.' }); load(); }} />
      <ConfirmDialog
        isOpen={!!pendingDelete}
        title="Delete patient"
        message={pendingDelete ? `This permanently deletes "${pendingDelete.name}" and cascades to all their prescriptions and risk assessments in PostgreSQL. It cannot be undone.` : ''}
        confirmText="Delete patient"
        destructive
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}

export default function DashboardPage() {
  return <Dashboard />;
}
