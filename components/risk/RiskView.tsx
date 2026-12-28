'use client';

import React, { useMemo, useState } from 'react';
import { evidenceLabel } from '@/lib/ui/graph/severity';
import SeverityPill from '@/components/ui/SeverityPill';
import VerifyOnDisk from '@/components/ui/VerifyOnDisk';
import RiskGraph from '@/components/risk/RiskGraph';
import { explainPathway } from '@/lib/risk-analysis/explain';
import { findingId, FindingRef, worstOfPath } from '@/lib/risk-analysis/graph-layout';

export interface RiskDirect {
  drug_a_name: string;
  drug_b_name: string;
  severity_level: string;
  mechanism_categories: string | null;
  evidence_sources: string;
}
export interface RiskPathway {
  drug_a_name: string;
  drug_b_name: string;
  hop_count: number;
  nodes: string[];
  edge_severities: string[];
  edge_mechanisms: string[][];
  edge_sources: string[];
  bridge_drugs: string[];
}
export interface RiskAssessment {
  assessment_id: number | null;
  summary: {
    total_active_medications: number;
    direct_interaction_count: number;
    multi_hop_candidate_count: number;
    max_severity_found: string;
    max_hop_depth_searched: number;
  };
  graph_status?: 'ok' | 'skipped' | 'unavailable';
  notice?: string;
  direct_findings: RiskDirect[];
  multi_hop_candidates: RiskPathway[];
  scientific_disclaimer: string;
}

interface Props {
  prescribed: string[];
  assessment: RiskAssessment | null;
  maxHopDepth: number;
}

type HopFilter = 'all' | 1 | 2 | 3;

/**
 * The risk result of one screening: a graph, a filterable list of findings and a
 * panel that explains WHY the selected finding was flagged, in plain words and only
 * from data returned by the databases.
 */
export default function RiskView({ prescribed, assessment, maxHopDepth }: Props) {
  const [selected, setSelected] = useState<FindingRef | null>(null);
  const [hopFilter, setHopFilter] = useState<HopFilter>('all');

  const direct = useMemo(() => assessment?.direct_findings ?? [], [assessment]);
  const pathways = useMemo(() => assessment?.multi_hop_candidates ?? [], [assessment]);

  const visibleDirect = direct.map((d, index) => ({ d, index })).filter(() => hopFilter === 'all' || hopFilter === 1);
  const visiblePaths = pathways
    .map((p, index) => ({ p, index }))
    .filter(({ p }) => hopFilter === 'all' || p.hop_count === hopFilter);

  // Default to the first visible finding so the side panel is never empty after a run.
  const effective: FindingRef | null = useMemo(() => {
    if (selected) {
      const exists = selected.type === 'direct' ? !!direct[selected.index] : !!pathways[selected.index];
      if (exists) return selected;
    }
    if (direct.length) return { type: 'direct', index: 0 };
    if (pathways.length) return { type: 'path', index: 0 };
    return null;
  }, [selected, direct, pathways]);

  const hopCounts = useMemo(() => {
    const c: Record<number, number> = { 1: direct.length, 2: 0, 3: 0 };
    for (const p of pathways) c[p.hop_count] = (c[p.hop_count] ?? 0) + 1;
    return c;
  }, [direct, pathways]);

  return (
    <section className="risk-view" aria-label="Risk analysis result">
      {!assessment && (
        <div className="risk-empty">
          <h3>No screening run yet</h3>
          <p>
            Choose a traversal depth and press <strong>Run risk discovery</strong>. The graph below already shows the
            regimen; findings and pathways appear here after the run.
          </p>
        </div>
      )}

      {assessment && (
        <>
          <div className="risk-kpis">
            <div className="kpi">
              <span className="kpi-label">Highest severity</span>
              <span className="kpi-value">
                {assessment.summary.max_severity_found === 'None' ? (
                  <span className="kpi-none">None found</span>
                ) : (
                  <SeverityPill severity={assessment.summary.max_severity_found} />
                )}
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Documented (PostgreSQL)</span>
              <span className="kpi-value mono">{assessment.summary.direct_interaction_count}</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Candidate pathways (Neo4j)</span>
              <span className="kpi-value mono">{assessment.summary.multi_hop_candidate_count}</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Saved as</span>
              <span className="kpi-value mono">#{assessment.assessment_id ?? 'not saved'}</span>
            </div>
          </div>

          {assessment.graph_status === 'unavailable' && (
            <div className="risk-warning" role="alert">
              <strong>The graph database is waking up, try again in a minute.</strong> The pathway search did not run, so
              &ldquo;0 candidate pathways&rdquo; means <em>unknown</em>, not <em>none</em>. Documented interactions from
              PostgreSQL are still valid.
            </div>
          )}
          {assessment.notice && (
            <div className="risk-note" role="status">
              {assessment.notice}
            </div>
          )}
          {assessment.graph_status === 'skipped' && (
            <div className="risk-note">
              {maxHopDepth === 1
                ? 'Traversal depth was 1, so only documented pairs were checked and Neo4j was not queried.'
                : 'Fewer than two active medications, so there is nothing to traverse.'}
            </div>
          )}
        </>
      )}

      <div className="risk-grid">
        <div className="risk-graph-card">
          <div className="risk-graph-head">
            <h3>Interaction graph</h3>
            <div className="risk-legend" aria-hidden="true">
              <span><i className="lg-dot lg-presc" />prescribed</span>
              <span><i className="lg-dot lg-bridge" />bridge</span>
              <span><i className="lg-line lg-solid" />documented</span>
              <span><i className="lg-line lg-dash" />pathway step</span>
            </div>
          </div>
          <RiskGraph prescribed={prescribed} direct={direct} pathways={pathways} selected={effective} />
        </div>

        <aside className="risk-side" aria-live="polite">
          <WhyPanel assessment={assessment} sel={effective} />
        </aside>
      </div>

      {assessment && (direct.length > 0 || pathways.length > 0) && (
        <div className="risk-list-card">
          <div className="risk-list-head">
            <h3>Findings</h3>
            <div className="seg" role="group" aria-label="Filter by number of hops">
              {(['all', 1, 2, 3] as HopFilter[]).map((h) => (
                <button
                  key={h}
                  type="button"
                  className={`seg-btn${hopFilter === h ? ' on' : ''}`}
                  aria-pressed={hopFilter === h}
                  onClick={() => setHopFilter(h)}
                >
                  {h === 'all' ? 'All' : `${h} hop${h > 1 ? 's' : ''}`}
                  {h !== 'all' && <span className="seg-count">{hopCounts[h] ?? 0}</span>}
                </button>
              ))}
            </div>
          </div>
          <ul className="finding-list">
            {visibleDirect.map(({ d, index }) => {
              const ref: FindingRef = { type: 'direct', index };
              const on = effective && findingId(effective) === findingId(ref);
              return (
                <li key={`d${index}`}>
                  <button type="button" className={`finding${on ? ' on' : ''}`} onClick={() => setSelected(ref)} aria-pressed={!!on}>
                    <span className="finding-kind finding-kind-direct">1 hop &middot; documented</span>
                    <span className="finding-title mono">{d.drug_a_name} &harr; {d.drug_b_name}</span>
                    <SeverityPill severity={d.severity_level} size="sm" />
                  </button>
                </li>
              );
            })}
            {visiblePaths.map(({ p, index }) => {
              const ref: FindingRef = { type: 'path', index };
              const on = effective && findingId(effective) === findingId(ref);
              return (
                <li key={`p${index}`}>
                  <button type="button" className={`finding${on ? ' on' : ''}`} onClick={() => setSelected(ref)} aria-pressed={!!on}>
                    <span className="finding-kind finding-kind-path">{p.hop_count} hops &middot; candidate</span>
                    <span className="finding-title mono">{p.nodes.join(' \u2192 ')}</span>
                    <SeverityPill severity={worstOfPath(p)} size="sm" />
                  </button>
                </li>
              );
            })}
            {visibleDirect.length === 0 && visiblePaths.length === 0 && (
              <li className="finding-empty">No findings with this number of hops.</li>
            )}
          </ul>
        </div>
      )}

      {assessment && direct.length === 0 && pathways.length === 0 && assessment.graph_status !== 'unavailable' && (
        <div className="risk-empty">
          <h3>No interactions found</h3>
          <p>
            No documented pair and no pathway within {assessment.summary.max_hop_depth_searched} hop
            {assessment.summary.max_hop_depth_searched === 1 ? '' : 's'} was found for this regimen. That is a statement about this
            dataset, not a guarantee of safety.
          </p>
        </div>
      )}

      {assessment && (
        <p className="risk-disclaimer">{assessment.scientific_disclaimer}</p>
      )}
    </section>
  );
}

const esc = (v: string) => v.replace(/'/g, "''");

function WhyPanel({ assessment, sel }: { assessment: RiskAssessment | null; sel: FindingRef | null }) {
  if (!assessment || !sel) {
    return (
      <div className="why">
        <h3>Why is a pair flagged?</h3>
        <p className="why-muted">
          Run a screening, then pick a finding. This panel explains each link of the chain using only the severity,
          mechanism and source stored in the databases.
        </p>
      </div>
    );
  }

  if (sel.type === 'direct') {
    const d = assessment.direct_findings[sel.index];
    return (
      <div className="why">
        <span className="finding-kind finding-kind-direct">Documented interaction</span>
        <h3 className="mono why-title">{d.drug_a_name} &harr; {d.drug_b_name}</h3>
        <p>
          <strong>{d.drug_a_name}</strong> and <strong>{d.drug_b_name}</strong> have a documented{' '}
          <SeverityPill severity={d.severity_level} size="sm" /> interaction. This pair is stored in the PostgreSQL tables{' '}
          <code className="mono">ddi_pairs</code> and <code className="mono">ddi_severities</code>.
        </p>
        <dl className="why-dl">
          <dt>Recorded mechanism</dt>
          <dd>{d.mechanism_categories || 'No mechanism category recorded'}</dd>
          <dt>Evidence source</dt>
          <dd className="mono">{evidenceLabel(d.evidence_sources)}</dd>
        </dl>
        <VerifyOnDisk
          query={`SELECT p.pair_id, a.canonical_name AS drug_a, b.canonical_name AS drug_b, s.severity_level\nFROM ddi_pairs p\nJOIN drugs a ON a.drug_id = p.drug_a_id\nJOIN drugs b ON b.drug_id = p.drug_b_id\nLEFT JOIN ddi_severities s ON s.pair_id = p.pair_id\nWHERE (a.canonical_name = '${esc(d.drug_a_name)}' AND b.canonical_name = '${esc(d.drug_b_name)}')\n   OR (a.canonical_name = '${esc(d.drug_b_name)}' AND b.canonical_name = '${esc(d.drug_a_name)}');`}
          language="sql"
          expected="One row with the same severity shown here."
        />
      </div>
    );
  }

  const p = assessment.multi_hop_candidates[sel.index];
  const ex = explainPathway(p);
  const cypher = `MATCH path = (d1:Drug {canonical_name: "${p.drug_a_name}"})-[:INTERACTS_WITH*${p.hop_count}]-(d2:Drug {canonical_name: "${p.drug_b_name}"})\nRETURN [n IN nodes(path) | n.canonical_name] AS chain;`;
  return (
    <div className="why">
      <span className="finding-kind finding-kind-path">Candidate pathway &middot; hypothesis</span>
      <h3 className="mono why-title">{p.nodes.join(' \u2192 ')}</h3>
      <p>{ex.headline}</p>
      <ol className="why-steps">
        {ex.edges.map((e, i) => (
          <li key={i}>
            <div className="why-step-head">
              <span className="mono">{e.from} &harr; {e.to}</span>
              <SeverityPill severity={e.severity} size="sm" />
            </div>
            <div className="why-step-body">
              {e.mechanisms.length ? e.mechanisms.join('; ') : 'No mechanism category recorded'}
              <span className="why-src mono">{e.source}</span>
            </div>
          </li>
        ))}
      </ol>
      <div className="why-caveat">{ex.caveat}</div>
      <VerifyOnDisk
        query={cypher}
        language="cypher"
        expected={`A chain of ${p.hop_count + 1} drugs through ${p.bridge_drugs.join(', ')}: the same pathway shown here.`}
      />
    </div>
  );
}
