'use client';

import React, { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import { errorMessage } from '@/lib/ui/error-message';
import Tile from '@/components/ui/Tile';
import Stat from '@/components/ui/Stat';
import SeverityPill from '@/components/ui/SeverityPill';

interface Finding {
  finding_id: number;
  drug_a_id: number;
  drug_b_id: number;
  hop_count: number;
  traversal_path: string | null;
  severity_level: string;
  mechanism_category: string | null;
  evidence_sources: string;
  finding_type: 'DOCUMENTED_DIRECT' | 'CANDIDATE_PATHWAY';
}

interface AlertAssessment {
  assessment_id: number;
  patient_id: number;
  mrn: string;
  patient_name: string;
  performed_by: string;
  max_hop_depth: number;
  total_active_medications: number;
  direct_interaction_count: number;
  multi_hop_candidate_count: number;
  assessment_notes: string | null;
  created_at: string;
  findings: Finding[];
}

/** One row in the list: the newest screening of a patient, plus how many earlier ones gave exactly the same result. */
interface ScreeningRow {
  latest: AlertAssessment;
  repeats: number;
}

const SEVERITY_RANK: Record<string, number> = { major: 0, moderate: 1, minor: 2 };
const rank = (s: string) => SEVERITY_RANK[(s ?? '').toLowerCase()] ?? 3;
const sevLabel = (s: string) => (['major', 'moderate', 'minor'].includes((s ?? '').toLowerCase()) ? s : 'Unrated');
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Opening a patient screens them again and saves the result, so the same patient can appear many times with an identical result.
 * Consecutive screenings of one patient that found the same thing are shown as one row with a count, newest first.
 */
function collapseRepeats(items: AlertAssessment[]): ScreeningRow[] {
  const rows: ScreeningRow[] = [];
  const lastByPatient = new Map<number, ScreeningRow>();
  for (const a of items) {
    const prev = lastByPatient.get(a.patient_id);
    const same =
      prev &&
      prev.latest.direct_interaction_count === a.direct_interaction_count &&
      prev.latest.multi_hop_candidate_count === a.multi_hop_candidate_count &&
      prev.latest.total_active_medications === a.total_active_medications &&
      prev.latest.findings.length === a.findings.length;
    if (prev && same) {
      prev.repeats += 1;
    } else {
      const row = { latest: a, repeats: 0 };
      rows.push(row);
      lastByPatient.set(a.patient_id, row);
    }
  }
  return rows;
}

export default function AlertsPage() {
  const [alerts, setAlerts] = useState<AlertAssessment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchFilter, setSearchFilter] = useState('');
  const [selectedAssessmentId, setSelectedAssessmentId] = useState<number | null>(null);

  useEffect(() => {
    let isMounted = true;
    async function loadAlerts() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/alerts');
        if (!res.ok) {
          throw new Error('The screening history could not be loaded.');
        }
        const data = await res.json();
        if (data.success && isMounted) {
          const list: AlertAssessment[] = data.data || [];
          setAlerts(list);
          if (list.length > 0) setSelectedAssessmentId(list[0].assessment_id);
        } else if (!data.success) {
          throw new Error(data.error || 'The screening history could not be loaded.');
        }
      } catch (err) {
        if (isMounted) setError(errorMessage(err) || 'The screening history could not be loaded.');
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    loadAlerts();

    return () => {
      isMounted = false;
    };
  }, []);

  const rows = useMemo(() => {
    const q = searchFilter.toLowerCase().trim();
    const kept = !q
      ? alerts
      : alerts.filter(
          (a) =>
            a.patient_name.toLowerCase().includes(q) ||
            a.mrn.toLowerCase().includes(q) ||
            a.performed_by.toLowerCase().includes(q) ||
            a.assessment_id.toString().includes(q),
        );
    return collapseRepeats(kept);
  }, [alerts, searchFilter]);

  const selected = useMemo(() => alerts.find((a) => a.assessment_id === selectedAssessmentId) || null, [alerts, selectedAssessmentId]);
  const selectedRow = useMemo(() => rows.find((r) => r.latest.assessment_id === selectedAssessmentId) ?? null, [rows, selectedAssessmentId]);

  const { direct, viaOne, viaTwo } = useMemo(() => {
    const bySeverity = (a: Finding, b: Finding) => rank(a.severity_level) - rank(b.severity_level);
    const f = selected?.findings ?? [];
    return {
      direct: f.filter((x) => x.finding_type === 'DOCUMENTED_DIRECT').sort(bySeverity),
      viaOne: f.filter((x) => x.finding_type !== 'DOCUMENTED_DIRECT' && x.hop_count <= 2).sort(bySeverity),
      viaTwo: f.filter((x) => x.finding_type !== 'DOCUMENTED_DIRECT' && x.hop_count >= 3).sort(bySeverity),
    };
  }, [selected]);

  const renderFinding = (f: Finding) => (
    <li key={f.finding_id} className="hist-finding">
      <div className="hist-finding-top">
        <span className="hist-path">{f.traversal_path ?? 'Direct pair'}</span>
        <SeverityPill severity={sevLabel(f.severity_level)} size="sm" />
      </div>
      <div className="small muted">
        {f.mechanism_category ? `${f.mechanism_category}. ` : ''}
        Source: {f.evidence_sources}
      </div>
    </li>
  );

  const group = (title: string, note: string, list: Finding[]) =>
    list.length === 0 ? null : (
      <section className="hist-group" key={title}>
        <h3 className="h-sm">
          {title} <span className="muted">{list.length}</span>
        </h3>
        <p className="small muted">{note}</p>
        <ul className="hist-list">{list.map(renderFinding)}</ul>
      </section>
    );

  return (
    <div className="app-container page">
      <div className="page-head">
        <div>
          <h1>Screening history</h1>
          <p>Each time a patient is screened, the result is saved here: what was found, by whom and when. Repeat screenings with the same result are grouped.</p>
        </div>
        <div className="hist-search">
          <input
            type="text"
            className="form-input"
            aria-label="Filter screenings"
            placeholder="Filter by patient, record number or doctor"
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
          />
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <strong>The screening history could not be loaded.</strong> {error}
        </div>
      )}

      {loading ? (
        <Tile className="empty-state">
          <div className="spinner" style={{ margin: '0 auto 16px', width: 32, height: 32 }} />
          <h3>Loading the screening history</h3>
        </Tile>
      ) : rows.length === 0 ? (
        <Tile className="empty-state">
          <h3>{searchFilter ? 'No screenings match that filter' : 'Nothing has been screened yet'}</h3>
          <p style={{ marginTop: 4 }}>
            {searchFilter ? `Nothing matched "${searchFilter}". Try a patient name or a record number.` : 'Open a patient to screen them. The result is saved here.'}
          </p>
          <div style={{ marginTop: 20 }}>
            <Link href="/dashboard" className="btn btn-primary">
              Go to patients
            </Link>
          </div>
        </Tile>
      ) : (
        <div className="split split-alerts">
          <Tile as="section" aria-label="Screenings">
            <h2 className="h-sm" style={{ marginBottom: 12 }}>
              {plural(rows.length, 'screening', 'screenings')}
            </h2>
            <div className="hist-rows">
              {rows.map(({ latest, repeats }) => {
                const isSelected = latest.assessment_id === selectedAssessmentId;
                return (
                  <button
                    type="button"
                    key={latest.assessment_id}
                    className={`hist-row${isSelected ? ' is-on' : ''}`}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedAssessmentId(latest.assessment_id)}
                  >
                    <span className="hist-row-name">{latest.patient_name}</span>
                    <span className="small muted">
                      {latest.performed_by}, {new Date(latest.created_at).toLocaleString()}
                    </span>
                    <span className="hist-row-chips">
                      <span className="hist-chip">{plural(latest.direct_interaction_count, 'direct pair', 'direct pairs')}</span>
                      <span className="hist-chip">{latest.multi_hop_candidate_count} through other drugs</span>
                      {repeats > 0 && <span className="hist-chip hist-chip-quiet">+{repeats} earlier, same result</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          </Tile>

          {selected ? (
            <Tile as="section" aria-label="Screening result">
              <div className="hist-detail-head">
                <div>
                  <h2>{selected.patient_name}</h2>
                  <p className="small muted">
                    Record {selected.mrn}. Screened by {selected.performed_by} on {new Date(selected.created_at).toLocaleString()}
                    {selectedRow && selectedRow.repeats > 0 ? `, and ${plural(selectedRow.repeats, 'time', 'times')} before with the same result` : ''}.
                  </p>
                </div>
                <Link href={`/patients/${selected.patient_id}`} className="btn btn-primary btn-sm">
                  Open patient
                </Link>
              </div>

              {selected.assessment_notes && <p className="hist-note small">{selected.assessment_notes}</p>}

              <div className="hist-stats">
                <Stat value={selected.total_active_medications} label="medicines" />
                <Stat value={selected.direct_interaction_count} label="direct pairs" tone="major" />
                <Stat value={selected.multi_hop_candidate_count} label="through other drugs" tone="steel" />
              </div>

              {selected.findings.length === 0 ? (
                <p className="muted">No interactions were found for this patient.</p>
              ) : (
                <>
                  {group('Direct pairs', 'Two of the patient’s medicines with a documented interaction. Most severe first.', direct)}
                  {group('Through 1 other drug', 'Two medicines linked through a third drug. These are leads to review, not proven interactions.', viaOne)}
                  {group('Through 2 other drugs', 'A longer chain. Also a lead to review, not a proven interaction.', viaTwo)}
                </>
              )}
            </Tile>
          ) : (
            <Tile className="empty-state">
              <p>Pick a screening on the left to see what it found.</p>
            </Tile>
          )}
        </div>
      )}
    </div>
  );
}
