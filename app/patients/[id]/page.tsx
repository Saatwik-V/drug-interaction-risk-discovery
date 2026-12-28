'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { ArrowLeft, Pencil, X } from 'lucide-react';
import AddMedication from '@/components/patient/AddMedication';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import SeverityPill from '@/components/ui/SeverityPill';
import { useToast } from '@/components/ui/Toast';
import { api, ApiFailure, type Assessment, type Patient, type Prescription, type SessionUser } from '@/lib/ui/api';
import { buildPatientModel, describeChange, diffModels, type AssessmentDiff } from '@/lib/ui/graph/model';
import type { GraphModel } from '@/lib/ui/graph/types';
import { errorMessage } from '@/lib/ui/error-message';
import { TOUR_ACTION, type TourActionDetail } from '@/lib/ui/tour';

// The canvas engine and d3-force are only loaded on this page and the explorer, never on the landing page.
const HopGraph = dynamic(() => import('@/components/graph/HopGraph'), {
  ssr: false,
  loading: () => <div className="hopg-skeleton" aria-busy="true">Preparing the graph view</div>,
});

interface Banner {
  tone: 'new' | 'clear' | 'none';
  text: string;
  diff: AssessmentDiff;
}

function age(dob: string): number | null {
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  return Math.floor((Date.now() - d.getTime()) / (365.25 * 24 * 3600 * 1000));
}

export default function PatientPage() {
  const params = useParams();
  const patientId = params?.id as string;
  const { addToast } = useToast();

  const [patient, setPatient] = useState<Patient | null>(null);
  const [rx, setRx] = useState<Prescription[]>([]);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [model, setModel] = useState<GraphModel | null>(null);
  const prevModel = useRef<GraphModel | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [pulse, setPulse] = useState<{ ids: string[]; token: number }>({ ids: [], token: 0 });

  const [loading, setLoading] = useState(true);
  const [screening, setScreening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [screenError, setScreenError] = useState<string | null>(null);
  const [role, setRole] = useState<SessionUser['role'] | null>(null);
  const [notes, setNotes] = useState('');
  const [removing, setRemoving] = useState<Prescription | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [hardDelete, setHardDelete] = useState<Prescription | null>(null);
  const [hardBusy, setHardBusy] = useState(false);
  const [editingRx, setEditingRx] = useState<number | null>(null);
  const [dose, setDose] = useState('');
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ fullName: '', gender: '', dateOfBirth: '', primaryCondition: '' });
  const [saving, setSaving] = useState(false);

  const loadPatient = useCallback(async () => {
    const r = await api.patient(patientId);
    setPatient(r.patient);
    setRx(r.active_prescriptions ?? []);
    return r;
  }, [patientId]);

  const screen = useCallback(
    async (opts?: { action?: { kind: 'add' | 'remove'; drug: string }; note?: string }) => {
      setScreening(true);
      setScreenError(null);
      try {
        const a = await api.analyze(patientId, 3, opts?.note || notes.trim() || undefined);
        const next = buildPatientModel(a);
        const before = prevModel.current;
        prevModel.current = next;
        setAssessment(a);
        setModel(next);
        if (opts?.action && before) {
          const diff = diffModels(before, next);
          const text = describeChange(opts.action.kind, opts.action.drug, diff);
          setBanner({ tone: diff.added.length ? 'new' : diff.removed.length ? 'clear' : 'none', text, diff });
          setPulse((p) => ({ ids: diff.addedEdgeIds, token: p.token + 1 }));
        } else if (!opts?.action) {
          setBanner(null);
        }
        return a;
      } catch (e) {
        setScreenError(errorMessage(e) || 'The screening did not run. Try again.');
        throw e;
      } finally {
        setScreening(false);
      }
    },
    [patientId, notes]
  );

  // Initial load: the patient and their medicines, then one screening so the graph is there on arrival.
  useEffect(() => {
    let live = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        await loadPatient();
        if (!live) return;
        setLoading(false);
        await screen({ note: 'Screened when the patient page was opened' }).catch(() => undefined);
      } catch (e) {
        if (!live) return;
        setError(e instanceof ApiFailure && e.status === 404 ? `Patient #${patientId} was not found.` : errorMessage(e) || 'The patient record could not be loaded.');
        setLoading(false);
      }
    })();
    api.me().then((u) => live && setRole(u.role)).catch(() => undefined);
    return () => {
      live = false;
    };
    // screen() is intentionally not a dependency: this runs once per patient id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  const onAdd = async (drug: { id: number; name: string }, dosage: string, frequency: string) => {
    await api.addPrescription({ patientId: Number(patientId), drugId: drug.id, dosage, frequency });
    await loadPatient();
    await screen({ action: { kind: 'add', drug: drug.name } });
  };

  // The guided tour asks this page to add a medicine so the visitor can watch the graph change.
  const rxRef = useRef(rx);
  useEffect(() => {
    rxRef.current = rx;
  }, [rx]);
  const onAddRef = useRef(onAdd);
  useEffect(() => {
    onAddRef.current = onAdd;
  });
  useEffect(() => {
    const handler = async (ev: Event) => {
      const d = (ev as CustomEvent<TourActionDetail>).detail;
      if (!d || d.action !== 'add-medicine') return;
      try {
        for (const name of d.candidates) {
          const found = await api.searchDrugs(name, 5);
          const hit = found.drugs.find((x) => x.name.toLowerCase() === name.toLowerCase());
          if (!hit || rxRef.current.some((r) => r.drug_id === hit.id)) continue;
          await onAddRef.current(hit, '10 mg', 'Once daily');
          d.done({ ok: true, drug: hit.name });
          return;
        }
        d.done({ ok: false, message: 'No suitable medicine to add.' });
      } catch (e) {
        d.done({ ok: false, message: errorMessage(e) });
      }
    };
    window.addEventListener(TOUR_ACTION, handler);
    return () => window.removeEventListener(TOUR_ACTION, handler);
  }, []);

  const confirmRemove = async () => {
    if (!removing) return;
    setRemoveBusy(true);
    setRemoveError(null);
    const name = removing.canonical_name;
    try {
      try {
        await api.removePrescription(removing.prescription_id);
      } catch (e) {
        // An older server has no DELETE /api/prescriptions/[id]: fall back to discontinuing (keeps history).
        if (e instanceof ApiFailure && (e.status === 404 || e.status === 405) && /not found|405|status/i.test(e.message)) await api.discontinue(removing.prescription_id);
        else throw e;
      }
      setRemoving(null);
      await loadPatient();
      await screen({ action: { kind: 'remove', drug: name } });
    } catch (e) {
      setRemoveError(e instanceof ApiFailure && e.status === 403 ? 'Only the doctor who owns this patient can remove a medicine.' : errorMessage(e) || 'The medicine was not removed.');
    } finally {
      setRemoveBusy(false);
    }
  };

  const confirmHardDelete = async () => {
    if (!hardDelete) return;
    setHardBusy(true);
    try {
      const res = await fetch(`/api/prescriptions?prescription_id=${hardDelete.prescription_id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Delete failed.');
      addToast({ type: 'info', title: 'Prescription deleted', message: data.message });
      const name = hardDelete.canonical_name;
      setHardDelete(null);
      await loadPatient();
      await screen({ action: { kind: 'remove', drug: name } });
    } catch (e) {
      addToast({ type: 'error', title: 'Delete failed', message: errorMessage(e) });
    } finally {
      setHardBusy(false);
      setHardDelete(null);
    }
  };

  const saveDose = async (id: number) => {
    if (!dose.trim()) return;
    try {
      await api.updateDosage(id, dose.trim());
      addToast({ type: 'success', title: 'Dosage updated', message: 'The prescription row was updated in PostgreSQL.' });
      setEditingRx(null);
      await loadPatient();
    } catch (e) {
      addToast({ type: 'error', title: 'Update failed', message: errorMessage(e) });
    }
  };

  const saveDemographics = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/patients/${patientId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Update failed.');
      addToast({ type: 'success', title: 'Patient updated', message: data.message });
      setEditing(false);
      await loadPatient();
    } catch (e) {
      addToast({ type: 'error', title: 'Update failed', message: errorMessage(e) });
    } finally {
      setSaving(false);
    }
  };

  const disabledIds = useMemo(() => new Set(rx.map((r) => r.drug_id)), [rx]);

  if (loading) {
    return (
      <div className="app-container page">
        <div className="skeleton" style={{ height: 34, width: 280, marginBottom: 14 }} />
        <div className="skeleton" style={{ height: 520 }} />
      </div>
    );
  }
  if (error || !patient) {
    return (
      <div className="app-container page">
        <div className="alert alert-error" role="alert">
          <strong>This patient could not be opened.</strong> {error}
        </div>
        <p style={{ marginTop: 14 }}><Link href="/dashboard" className="btn btn-secondary btn-sm"><ArrowLeft size={14} /> Back to patients</Link></p>
      </div>
    );
  }

  const a = age(patient.date_of_birth);
  const sum = assessment?.summary;

  return (
    <div className="app-container page pt-page">
      <p className="crumb"><Link href="/dashboard"><ArrowLeft size={13} /> Patients</Link></p>

      <header className="pt-head">
        <div>
          <h1 className="pt-name">{patient.full_name}</h1>
          <p className="pt-meta">
            <span>MRN <span className="mono">{patient.mrn}</span></span>
            {a != null && <span>{a} years, {patient.gender.toLowerCase()}</span>}
            <span>{patient.primary_condition || 'No primary condition recorded'}</span>
            <span className="badge badge-synthetic">Synthetic patient</span>
          </p>
        </div>
        <div className="pt-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setForm({ fullName: patient.full_name, gender: patient.gender, dateOfBirth: patient.date_of_birth, primaryCondition: patient.primary_condition || '' });
              setEditing((v) => !v);
            }}
          >
            <Pencil size={13} /> Edit patient
          </button>
        </div>
      </header>

      {editing && (
        <div className="panel edit-panel">
          <div className="edit-grid">
            <div><label className="form-label" htmlFor="e-name">Full name</label><input id="e-name" className="form-input" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} /></div>
            <div><label className="form-label" htmlFor="e-gender">Gender</label>
              <select id="e-gender" className="form-select" value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}><option>Male</option><option>Female</option><option>Other</option></select></div>
            <div><label className="form-label" htmlFor="e-dob">Date of birth</label><input id="e-dob" type="date" className="form-input" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} /></div>
            <div><label className="form-label" htmlFor="e-cond">Primary condition</label><input id="e-cond" className="form-input" value={form.primaryCondition} onChange={(e) => setForm({ ...form, primaryCondition: e.target.value })} /></div>
          </div>
          <div className="row-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={saveDemographics} disabled={saving}>{saving ? 'Saving' : 'Save changes'}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      )}

      {/* medicines rail */}
      <section className="rail" aria-label="Active medicines">
        <h2 className="sr-only">Active medicines</h2>
        <ul className="chips">
          {rx.map((r) => (
            <li key={r.prescription_id} className="drug-chip" data-testid="drug-chip">
              <span className="drug-chip-name">{r.canonical_name}</span>
              <span className="drug-chip-dose">{r.dosage}</span>
              <button type="button" className="drug-chip-x" aria-label={`Remove ${r.canonical_name}`} onClick={() => { setRemoveError(null); setRemoving(r); }}>
                <X size={13} />
              </button>
            </li>
          ))}
          {rx.length === 0 && <li className="muted">No active medicines. Add one below to start screening.</li>}
        </ul>
      </section>

      {/* what changed */}
      {banner && (
        <div className={`diff-banner diff-${banner.tone}`} role="status" data-testid="diff-banner" data-tour="diff">
          <div>
            <strong>{banner.text}</strong>
            {banner.diff.added.length > 0 && (
              <ul className="diff-list">
                {banner.diff.added.slice(0, 4).map((f) => (
                  <li key={f.key}>
                    <SeverityPill severity={f.severity === 'Unknown' ? 'Unrated' : f.severity} size="sm" />
                    <span>{f.title.replace(/ to /g, ' \u2192 ')}{f.kind === 'hypothesis' ? ` (hypothesis through ${f.viaEnzyme ?? 'an enzyme'})` : ''}</span>
                  </li>
                ))}
                {banner.diff.added.length > 4 && <li className="muted">and {banner.diff.added.length - 4} more in the findings list</li>}
              </ul>
            )}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBanner(null)} aria-label="Dismiss this message">Dismiss</button>
        </div>
      )}

      {screenError && (
        <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>
          <strong>The screening did not run.</strong> {screenError}{' '}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => screen().catch(() => undefined)}>Try again</button>
        </div>
      )}
      {assessment?.notice && <div className="alert alert-info" role="status" style={{ marginBottom: 14 }}>{assessment.notice}</div>}

      {/* the graph */}
      {model && assessment ? (
        <div className={`stage-wrap${screening ? ' busy' : ''}`}>
          <HopGraph
            model={model}
            patientName={patient.full_name}
            drugIds={rx.map((r) => r.drug_id)}
            maxHopSearched={assessment.summary.max_hop_depth_searched}
            graphStatus={assessment.graph_status}
            pulseEdgeIds={pulse.ids}
            pulseToken={pulse.token}
            timings={assessment.timings}
          />
          {screening && <div className="stage-busy" role="status">Re-screening in PostgreSQL and Neo4j</div>}
        </div>
      ) : (
        <div className="hopg-skeleton" role="status" aria-busy="true">
          {screening ? 'Searching PostgreSQL for documented pairs, then Neo4j for hidden chains' : 'No screening yet'}
        </div>
      )}

      {sum && (
        <div className="kpis" aria-label="Screening summary">
          <div className="kpi"><span className="kpi-label">Highest severity</span><span className="kpi-value">{sum.max_severity_found === 'None' ? <span className="kpi-none">None found</span> : <SeverityPill severity={sum.max_severity_found} />}</span></div>
          <div className="kpi"><span className="kpi-label">Documented (PostgreSQL)</span><span className="kpi-value tabular">{sum.direct_interaction_count}</span></div>
          <div className="kpi"><span className="kpi-label">Candidate pathways (Neo4j)</span><span className="kpi-value tabular">{sum.multi_hop_candidate_count}</span></div>
          <div className="kpi"><span className="kpi-label">Saved as</span><span className="kpi-value tabular">{assessment?.assessment_id ? `#${assessment.assessment_id}` : 'not saved'}</span></div>
          {assessment?.timings && (
            <div className="kpi"><span className="kpi-label">Time spent</span><span className="kpi-value tabular">{assessment.timings.totalMs} ms</span></div>
          )}
        </div>
      )}

      <section className="split-row">
        <div className="panel" data-tour="add-med">
          <h2 className="h-sm">Add or change a medicine</h2>
          <p className="muted small">Adding a medicine saves a prescription in PostgreSQL, then screens again and shows what changed.</p>
          <AddMedication disabledIds={disabledIds} onAdd={onAdd} />
          <div className="rerun">
            <input className="form-input" placeholder="Note for the audit log (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Note for the audit log" maxLength={200} />
            <button type="button" className="btn btn-secondary" onClick={() => screen().catch(() => undefined)} disabled={screening || rx.length < 2}>
              {screening ? 'Searching PostgreSQL and Neo4j' : 'Run risk discovery'}
            </button>
          </div>
          {rx.length < 2 && <p className="muted small" style={{ marginTop: 8 }}>A screening needs at least two active medicines.</p>}
        </div>

        <div className="panel">
          <h2 className="h-sm">Prescriptions ({rx.length})</h2>
          <div className="table-responsive">
            <table className="table">
              <thead>
                <tr><th>Medicine</th><th>Class</th><th>Dosage</th><th>Frequency</th><th className="right">Actions</th></tr>
              </thead>
              <tbody>
                {rx.map((r) => (
                  <tr key={r.prescription_id}>
                    <td><strong>{r.canonical_name}</strong><div className="muted small">#{r.prescription_id}, {r.prescribed_by}</div></td>
                    <td className="muted">{r.therapeutic_class || 'None'}</td>
                    <td>
                      {editingRx === r.prescription_id ? (
                        <span className="inline-edit">
                          <input className="form-input" value={dose} onChange={(e) => setDose(e.target.value)} aria-label={`Dosage for ${r.canonical_name}`} autoFocus />
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => saveDose(r.prescription_id)}>Save</button>
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingRx(null)}>Cancel</button>
                        </span>
                      ) : (
                        <button type="button" className="link-btn" onClick={() => { setEditingRx(r.prescription_id); setDose(r.dosage); }} aria-label={`Edit dosage of ${r.canonical_name}`}>
                          {r.dosage} <Pencil size={11} aria-hidden="true" />
                        </button>
                      )}
                    </td>
                    <td className="muted">{r.frequency}</td>
                    <td className="right">
                      {role === 'ADMIN' && <button type="button" className="btn btn-danger btn-sm" onClick={() => setHardDelete(r)}>Delete row</button>}
                    </td>
                  </tr>
                ))}
                {rx.length === 0 && <tr><td colSpan={5} className="muted">No active prescriptions.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {assessment && <p className="disclaimer">{assessment.scientific_disclaimer}</p>}

      <ConfirmDialog
        isOpen={!!removing}
        title={`Remove ${removing?.canonical_name ?? 'medicine'}?`}
        message={`${removing?.canonical_name ?? 'This medicine'} will no longer count as an active medicine for ${patient.full_name}. The patient is screened again and the graph shows which pathways disappear.${removeError ? ` ${removeError}` : ''}`}
        confirmText="Remove medicine"
        destructive
        loading={removeBusy}
        onConfirm={confirmRemove}
        onCancel={() => setRemoving(null)}
      />
      <ConfirmDialog
        isOpen={!!hardDelete}
        title="Permanently delete prescription row"
        message={hardDelete ? `This runs a hard DELETE on "${hardDelete.canonical_name}": the row is gone from PostgreSQL, unlike removing a medicine which can keep history. Type DELETE to confirm.` : ''}
        confirmText="Delete permanently"
        confirmKeyword="DELETE"
        destructive
        loading={hardBusy}
        onConfirm={confirmHardDelete}
        onCancel={() => setHardDelete(null)}
      />
    </div>
  );
}
