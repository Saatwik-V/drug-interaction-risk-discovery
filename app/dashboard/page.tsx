'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Plus, Search, Trash2 } from 'lucide-react';
import AddPatientModal from '@/components/modals/AddPatientModal';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { SeverityGlyph } from '@/components/ui/SeverityPill';
import Tile from '@/components/ui/Tile';
import SegmentedTabs from '@/components/ui/SegmentedTabs';
import ControlGroup from '@/components/ui/ControlGroup';
import { useToast } from '@/components/ui/Toast';
import { api, ApiFailure, type AlertRow, type Patient, type PatientRisk, type SessionUser } from '@/lib/ui/api';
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
type Filter = 'all' | 'major' | 'hidden' | 'unscreened' | 'top-moderate' | 'top-minor' | 'top-none';

function Dashboard() {
  const { addToast } = useToast();
  const router = useRouter();
  const listRef = useRef<HTMLDivElement>(null);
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
  // Patients nobody has screened yet are screened once, in the background, so no card is left empty on a first visit.
  const [waiting, setWaiting] = useState<Set<number>>(new Set());
  const [autoTotal, setAutoTotal] = useState(0);
  const [autoStopped, setAutoStopped] = useState(false);
  const autoStarted = useRef(false);
  // The saved screenings as they were when background screening began: the list keeps this order until it finishes,
  // so a card never moves from under the pointer.
  const [heldAlerts, setHeldAlerts] = useState<AlertRow[] | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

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

  useEffect(() => {
    if (autoStarted.current || alerts === null || !user || user.role !== 'DOCTOR' || allPatients.length === 0) return;
    autoStarted.current = true;
    const have = new Set(alerts.map((a) => a.patient_id));
    const mine = allPatients.filter((p) => p.primary_doctor === user.username);
    const todo = [...mine, ...allPatients.filter((p) => p.primary_doctor !== user.username)].filter((p) => !p.risk && !have.has(p.patient_id));
    if (todo.length === 0) return;
    /* eslint-disable react-hooks/set-state-in-effect -- starts the one-time background screening once the panel and saved screenings are known */
    setAutoTotal(todo.length);
    setHeldAlerts(alerts);
    setWaiting(new Set(todo.map((p) => p.patient_id)));
    /* eslint-enable react-hooks/set-state-in-effect */
    void (async () => {
      let done = 0;
      for (const p of todo) {
        if (!alive.current) return;
        try {
          await api.analyze(p.patient_id, 3, 'Screened automatically when the dashboard first loaded');
        } catch (e) {
          // A saved-screenings cap is not a reason to stop; anything else (the graph database is down, the session ended) is.
          if (!(e instanceof ApiFailure && e.status === 409)) {
            if (alive.current) setAutoStopped(true);
            break;
          }
        }
        done++;
        if (!alive.current) return;
        setWaiting((w) => {
          const n = new Set(w);
          n.delete(p.patient_id);
          return n;
        });
        if (done % 2 === 0) api.alerts().then((rows) => alive.current && setAlerts(rows)).catch(() => undefined);
      }
      const rows = await api.alerts().catch(() => null);
      if (alive.current) {
        if (rows) setAlerts(rows);
        setWaiting(new Set());
      }
    })();
  }, [alerts, user, allPatients]);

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

  // Released only by the visitor: the button under the overview, or any change of sort, filter or search.
  const holding = heldAlerts !== null;
  const orderOf = useMemo(() => {
    if (!holding) return riskOf;
    const held = riskFromAlerts(heldAlerts).byPatient;
    return (p: Patient): PatientRisk | undefined => p.risk ?? held.get(p.patient_id);
  }, [holding, heldAlerts, riskOf]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let list = patients.filter((p) => !needle || p.full_name.toLowerCase().includes(needle) || p.mrn.toLowerCase().includes(needle) || (p.primary_condition ?? '').toLowerCase().includes(needle));
    if (filter !== 'all') {
      list = list.filter((p) => {
        const r = riskOf(p);
        if (filter === 'unscreened') return !r;
        if (filter === 'major') return !!r && r.major > 0;
        if (filter === 'top-moderate') return r?.maxSeverity === 'Moderate';
        if (filter === 'top-minor') return r?.maxSeverity === 'Minor';
        if (filter === 'top-none') return !!r && r.major + r.moderate + r.minor === 0;
        return !!r && r.hidden > 0;
      });
    }
    const score = (p: Patient) => {
      const r = orderOf(p);
      return r ? severityRank(r.maxSeverity) * 1000 + r.major * 20 + r.moderate * 4 + r.hidden : -1;
    };
    return [...list].sort((a, b) => {
      if (sort === 'name') return a.full_name.localeCompare(b.full_name);
      if (sort === 'meds') return (b.active_medication_count ?? 0) - (a.active_medication_count ?? 0);
      if (sort === 'hidden') return (orderOf(b)?.hidden ?? -1) - (orderOf(a)?.hidden ?? -1);
      return score(b) - score(a);
    });
  }, [patients, q, filter, sort, riskOf, orderOf]);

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

  /** The patient with the most chains: where to start. */
  const focus = useMemo(() => {
    let best: Patient | null = null;
    for (const p of patients) if ((riskOf(p)?.hidden ?? 0) > (best ? riskOf(best)!.hidden : 0)) best = p;
    return best;
  }, [patients, riskOf]);

  /** A bento tile narrows the list and takes the reader to it. */
  const show = (f: Filter, order: SortKey = 'risk') => {
    setHeldAlerts(null);
    setFilter(f);
    setSort(order);
    setQ('');
    listRef.current?.scrollIntoView({ block: 'start' });
  };

  const exploreDrug = async (name: string) => {
    try {
      const hit = (await api.searchDrugs(name, 8)).drugs.find((d) => d.name.toLowerCase() === name.toLowerCase());
      router.push(hit ? `/explore?drug=${hit.id}` : '/explore');
    } catch (e) {
      addToast({ type: 'error', title: 'Could not open the graph', message: errorMessage(e) });
    }
  };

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
            {loading ? 'Loading the panel.' : `${patients.length} synthetic ${patients.length === 1 ? 'patient' : 'patients'}, ${screened} screened.${holding ? '' : ' Highest risk first.'}`}
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setAddOpen(true)}><Plus size={15} /> Add synthetic patient</button>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <strong>The patient list could not be loaded.</strong> {error}{' '}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setLoading(true); load(); }}>Try again</button>
        </div>
      )}

      {!error && (
        <section className="dash-grid" aria-label="Panel overview">
          <Tile as="div" tone="gold" className="dg-focus" data-testid="dash-focus">
            <h2 className="h-sm">Start here</h2>
            {alerts === null || (!focus && waiting.size > 0) ? (
              <div className="skeleton" style={{ height: 90, marginTop: 12 }} />
            ) : focus ? (
              <>
                <p className="dg-name"><Link href={`/patients/${focus.patient_id}`} className="no-underline">{focus.full_name}</Link></p>
                <p className="muted">{focus.primary_condition}</p>
                <p className="dg-count">
                  <strong className="tabular">{riskOf(focus)!.hidden}</strong> chains through other drugs, more than anyone else in this list
                </p>
                <Link href={`/patients/${focus.patient_id}`} className="btn btn-primary no-underline">Open findings</Link>
              </>
            ) : (
              <p className="muted" style={{ marginTop: 8 }}>No saved screening has a chain yet. Open any patient to screen them.</p>
            )}
          </Tile>

          <button type="button" className="tile dg-hidden" onClick={() => show('hidden', 'hidden')} disabled={alerts === null}>
            <span className="h-sm">Hidden pathways</span>
            <strong className="tabular">{alerts === null ? '\u2026' : hiddenTotal}</strong>
            <span className="muted small">
              {alerts === null ? 'Counting' : screened === patients.length ? `across ${patients.length} patients` : `across the ${screened} screened of ${patients.length} patients`}
              {summary.longest > 1 ? `, the longest through ${summary.longest - 1} other ${summary.longest - 1 === 1 ? 'drug' : 'drugs'}` : ''}
            </span>
            <span className="dg-go">List these patients</span>
          </button>

          <Tile className="dg-dist">
            <h2 className="h-sm">Highest severity per patient</h2>
            {alerts === null ? <div className="skeleton" style={{ height: 26, marginTop: 14 }} /> : (
              <>
                <div className="dist" role="img" aria-label={`Of ${patients.length} patients: ${dist.Major} Major, ${dist.Moderate} Moderate, ${dist.Minor} Minor, ${dist.None} none found, ${dist.Unscreened} not screened`}>
                  {(['Major', 'Moderate', 'Minor', 'None', 'Unscreened'] as const).map((k) => dist[k] > 0 && (
                    <span key={k} className={`dist-seg dist-${k.toLowerCase()}`} style={{ flexGrow: dist[k] }} title={`${k}: ${dist[k]}`} />
                  ))}
                </div>
                <ul className="dg-keys">
                  {([['Major', 'major', dist.Major], ['Moderate', 'top-moderate', dist.Moderate], ['Minor', 'top-minor', dist.Minor], ['None found', 'top-none', dist.None], ['Not screened', 'unscreened', dist.Unscreened]] as const).map(([label, f, n]) => (
                    <li key={label}>
                      <button type="button" className="dg-key" disabled={n === 0} aria-pressed={filter === f} onClick={() => show(f)}>
                        {(label === 'Major' || label === 'Moderate' || label === 'Minor') && <SeverityGlyph severity={label} size={9} />}
                        {label} <span className="tabular">{n}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Tile>

          <Tile className="dg-drugs">
            <h2 className="h-sm">Drugs in the most Major findings</h2>
            {alerts === null ? <div className="skeleton" style={{ height: 80, marginTop: 12 }} /> : summary.drugCounts.length === 0 ? (
              <p className="small muted" style={{ marginTop: 8 }}>No Major findings in the saved screenings.</p>
            ) : (
              <ul className="bars">
                {summary.drugCounts.slice(0, 5).map(([d, n]) => (
                  <li key={d}>
                    <button type="button" className="dg-drug" onClick={() => exploreDrug(d)} aria-label={`Explore ${d} in the graph, ${n} Major findings`}>
                      <span className="bars-label">{d}</span><span className="bars-track"><span className="bars-fill" style={{ width: `${(n / maxDrug) * 100}%` }} /></span><span className="tabular bars-n">{n}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Tile>
          <div className="dash-src small muted">
            {waiting.size === 0 && holding ? (
              <p role="status">
                Every patient is screened.{' '}
                <button type="button" className="dg-resort" onClick={() => setHeldAlerts(null)}>Sort the list by risk</button>
              </p>
            ) : waiting.size === 0 ? (
              <p>From the latest saved screening of each patient, not from a new run.</p>
            ) : autoStopped ? (
              <p role="status">Some patients could not be screened just now. Open a patient to screen them.</p>
            ) : (
              <p role="status" data-testid="auto-screen">
                Screening each patient for the first time: {autoTotal - waiting.size} of {autoTotal} done. The list stays put while this runs.
              </p>
            )}
          </div>
        </section>
      )}

      <div ref={listRef} style={{ scrollMarginTop: 70 }} />
      <Tile className="dash-tools" aria-label="Find patients">
        {hasPanels && (
          <ControlGroup label="Panel">
            <SegmentedTabs
              label="Which patients"
              value={effectiveScope}
              onChange={setScope}
              options={[
                { value: 'mine', label: `My panel (${panelMine.length})`, testId: 'scope-mine' },
                { value: 'all', label: `All patients (${allPatients.length})`, testId: 'scope-all' },
              ]}
            />
          </ControlGroup>
        )}
        <ControlGroup label="Search" className="search-group">
          <div className="search">
            <Search size={15} aria-hidden="true" />
            <input type="search" placeholder="Name, MRN or condition" value={q} onChange={(e) => { setHeldAlerts(null); setQ(e.target.value); }} aria-label="Search patients" />
          </div>
        </ControlGroup>
        <ControlGroup label="Filter">
          <SegmentedTabs
            label="Filter patients"
            value={filter}
            onChange={(f) => { setHeldAlerts(null); setFilter(f); }}
            options={[
              { value: 'all', label: 'All' },
              { value: 'major', label: 'Has Major' },
              { value: 'hidden', label: 'Has hidden pathway' },
              { value: 'unscreened', label: 'Not screened' },
              ...(filter.startsWith('top-') ? [{ value: filter, label: `Highest: ${filter === 'top-none' ? 'none' : filter.slice(4)}` }] : []),
            ]}
          />
        </ControlGroup>
        <ControlGroup label="Sort by">
          <select className="form-select" value={sort} onChange={(e) => { setHeldAlerts(null); setSort(e.target.value as SortKey); }} aria-label="Sort by">
            <option value="risk">Highest risk</option>
            <option value="hidden">Most hidden pathways</option>
            <option value="meds">Most medicines</option>
            <option value="name">Name</option>
          </select>
        </ControlGroup>
      </Tile>

      {loading || alerts === null ? (
        <div role="status" aria-label="Loading patients" className="pgrid">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton" style={{ height: 170 }} />)}</div>
      ) : rows.length === 0 ? (
        <Tile className="empty">
          <strong>{patients.length === 0 ? 'No patients yet' : 'No patient matches'}</strong>
          {patients.length === 0 ? 'Add a synthetic patient to start screening.' : 'Clear the search or change the filter.'}
        </Tile>
      ) : (
        <ul className="pgrid" aria-label="Patients">
          {rows.map((p, rowIx) => {
            const r = riskOf(p);
            return (
              <li key={p.patient_id} className="tile pcard" data-tilt data-testid="patient-row" data-tour={rowIx === 0 ? 'patient-row' : undefined}>
                <div className="pcard-top">
                  <div>
                    <Link href={`/patients/${p.patient_id}`} className="pcard-name no-underline">{p.full_name}</Link>
                    <p className="pcard-sub">{p.primary_condition || 'No condition recorded'} <span className="mono">{p.mrn}</span></p>
                  </div>
                  <div className="pcard-meds"><strong className="tabular">{p.active_medication_count ?? 0}</strong>medicines</div>
                </div>
                <div className="pcard-risk">
                  {r ? (
                    <>
                      {r.major > 0 && <span className="rc rc-major"><SeverityGlyph severity="Major" size={9} />{r.major} Major</span>}
                      {r.moderate > 0 && <span className="rc rc-moderate"><SeverityGlyph severity="Moderate" size={9} />{r.moderate} Moderate</span>}
                      {r.minor > 0 && <span className="rc rc-minor"><SeverityGlyph severity="Minor" size={9} />{r.minor} Minor</span>}
                      {r.major + r.moderate + r.minor === 0 && <span className="muted small">None found</span>}
                    </>
                  ) : (
                    <span className="muted small">{waiting.has(p.patient_id) && !autoStopped ? 'Screening now' : 'Not screened yet'}</span>
                  )}
                </div>
                <div className="pcard-foot">
                  <span>
                    {r ? (r.hidden > 0 ? <><strong className="tabular">{r.hidden}</strong> hidden {r.hidden === 1 ? 'pathway' : 'pathways'}, longest {r.longestHop} hops</> : 'No hidden pathways') : waiting.has(p.patient_id) && !autoStopped ? 'Screening now' : 'Not screened'}
                  </span>
                  <span className="pcard-actions">
                    <button type="button" className="btn btn-ghost btn-sm pcard-del" aria-label={`Delete ${p.full_name}`} onClick={() => setPendingDelete({ id: p.patient_id, name: p.full_name })}><Trash2 size={14} /></button>
                    <span className="pcard-open" aria-hidden="true">Open</span>
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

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
