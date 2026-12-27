import {
  getPatientById,
  getActivePrescriptions,
  getDirectInteractionsForDrugs,
  persistAssessmentWithFindings,
  countAssessmentsForPatient,
  FindingToInsert,
  Patient,
  PrescriptionWithDrug,
  DirectInteractionResult,
} from '../postgres/patient-service';
import { worstSeverity, pathSeverity } from './severity';
import {
  findCandidateMultiHopPathways,
  CandidatePathway,
} from '../neo4j/graph-service';
import { demoSettings, demoLimitMessage } from '../demo/demo-mode';

export interface RiskAssessmentResponse {
  assessment_id: number | null;
  patient: Patient;
  active_prescriptions: PrescriptionWithDrug[];
  summary: {
    total_active_medications: number;
    direct_interaction_count: number;
    multi_hop_candidate_count: number;
    max_severity_found: string;
    max_hop_depth_searched: number;
  };
  /**
   * 'ok'          graph was searched
   * 'skipped'     depth 1 requested, or fewer than 2 drugs (graph not needed)
   * 'unavailable' Neo4j failed: "0 candidate pathways" then means "unknown", not "none"
   */
  graph_status: 'ok' | 'skipped' | 'unavailable';
  /** Set when something about this run needs a sentence for the user (for example the public demo's save limit). */
  notice?: string;
  direct_findings: DirectInteractionResult[];
  multi_hop_candidates: CandidatePathway[];
  scientific_disclaimer: string;
}

export class PatientNotFoundError extends Error {
  constructor(patientId: number) {
    super(`Patient with ID ${patientId} not found.`);
    this.name = 'PatientNotFoundError';
  }
}

/** Highest severity across direct findings and every edge of every candidate path. */
export function determineMaxSeverity(
  directFindings: Pick<DirectInteractionResult, 'severity_level'>[],
  multiHopCandidates: Pick<CandidatePathway, 'edge_severities'>[]
): string {
  return worstSeverity([
    ...directFindings.map((d) => d.severity_level),
    ...multiHopCandidates.flatMap((c) => c.edge_severities),
  ]);
}

export async function orchestrateRiskAssessment(
  patientId: number,
  doctorUsername = 'dr_sharma',
  notes = 'Automated polypharmacy multi-hop risk assessment',
  maxHopDepth = 3
): Promise<RiskAssessmentResponse> {
  // Clamp to the same domain enforced by the DB CHECK constraint
  // (risk_assessments.max_hop_depth BETWEEN 1 AND 3) so the UI's slider and
  // the persisted row can never disagree.
  const requestedMaxHopDepth = [1, 2, 3].includes(maxHopDepth) ? maxHopDepth : 3;

  // 1. Validate patient existence
  const patient = await getPatientById(patientId);
  if (!patient) {
    throw new PatientNotFoundError(patientId);
  }

  // 2. Fetch active prescriptions
  const activePrescriptions = await getActivePrescriptions(patientId);
  const drugIds = Array.from(new Set(activePrescriptions.map((p) => p.drug_id)));

  // If patient has 0 or 1 active medication, no interactions are possible
  if (drugIds.length < 2) {
    return {
      assessment_id: null,
      patient,
      active_prescriptions: activePrescriptions,
      summary: {
        total_active_medications: drugIds.length,
        direct_interaction_count: 0,
        multi_hop_candidate_count: 0,
        max_severity_found: 'None',
        max_hop_depth_searched: requestedMaxHopDepth,
      },
      graph_status: 'skipped',
      direct_findings: [],
      multi_hop_candidates: [],
      scientific_disclaimer:
        'Patient has fewer than 2 active medications. No pairwise interactions or multi-hop pathways are possible.',
    };
  }

  // 3. Query PostgreSQL for documented direct interactions (hop 1 — always run)
  const directFindings = await getDirectInteractionsForDrugs(drugIds);

  // 4. Query Neo4j for candidate multi-hop pathways, strictly bounded to what
  // the caller actually requested:
  //   maxHopDepth = 1 -> direct findings only, Neo4j is not queried at all.
  //   maxHopDepth = 2 -> 2-hop bridges only.
  //   maxHopDepth = 3 -> 2-hop and 3-hop bridges.
  let multiHopCandidates: CandidatePathway[] = [];
  let graphStatus: 'ok' | 'skipped' | 'unavailable' = 'skipped';
  if (requestedMaxHopDepth >= 2) {
    try {
      multiHopCandidates = await findCandidateMultiHopPathways(drugIds, 2, requestedMaxHopDepth);
      graphStatus = 'ok';
    } catch (neoErr) {
      // Direct findings are still valid, so we continue, but we say so loudly:
      // the caller must not read "0 candidates" as "no multi-hop risk".
      console.error('Neo4j multi-hop exploration failed:', (neoErr as Error).message);
      graphStatus = 'unavailable';
    }
  }

  // 5. Prepare findings to persist in PostgreSQL
  const findingsToInsert: FindingToInsert[] = [];

  // Direct findings (Hop 1)
  for (const df of directFindings) {
    findingsToInsert.push({
      drug_a_id: df.drug_a_id,
      drug_b_id: df.drug_b_id,
      hop_count: 1,
      traversal_path: `${df.drug_a_name} <-> ${df.drug_b_name}`,
      severity_level: df.severity_level,
      mechanism_category: df.mechanism_categories,
      evidence_sources: df.evidence_sources,
      finding_type: 'DOCUMENTED_DIRECT',
    });
  }

  // Multi-hop candidates (Hop 2 and 3)
  for (const mhc of multiHopCandidates) {
    findingsToInsert.push({
      drug_a_id: mhc.drug_a_id,
      drug_b_id: mhc.drug_b_id,
      hop_count: mhc.hop_count,
      traversal_path: mhc.nodes.join(' -> '),
      severity_level: pathSeverity(mhc.edge_severities),
      mechanism_category: Array.from(new Set(mhc.edge_mechanisms.flat())).slice(0, 3).join('; '),
      evidence_sources: mhc.edge_sources.join('; '),
      finding_type: 'CANDIDATE_PATHWAY',
    });
  }

  // 6. Persist assessment session and findings in PostgreSQL.
  // Public demo: once a patient has the maximum number of saved assessments the analysis still
  // runs and is shown, it is just not saved. Refusing it would break the demo for the next
  // visitor on the seeded patients, which is the main thing they come to look at.
  const demo = demoSettings();
  let notice: string | undefined;
  let assessmentId: number | null = null;
  if (demo && (await countAssessmentsForPatient(patientId)) >= demo.maxAssessmentsPerPatient) {
    notice = `${demoLimitMessage('assessments', demo)} This result is shown but was not saved.`;
  } else {
    assessmentId = await persistAssessmentWithFindings(
      patientId,
      doctorUsername,
      drugIds.length,
      requestedMaxHopDepth,
      notes,
      findingsToInsert
    );
  }

  const maxSeverity = determineMaxSeverity(directFindings, multiHopCandidates);

  return {
    assessment_id: assessmentId,
    patient,
    active_prescriptions: activePrescriptions,
    summary: {
      total_active_medications: drugIds.length,
      direct_interaction_count: directFindings.length,
      multi_hop_candidate_count: multiHopCandidates.length,
      max_severity_found: maxSeverity,
      max_hop_depth_searched: requestedMaxHopDepth,
    },
    graph_status: graphStatus,
    ...(notice ? { notice } : {}),
    direct_findings: directFindings,
    multi_hop_candidates: multiHopCandidates,
    scientific_disclaimer:
      graphStatus === 'unavailable'
        ? 'The graph database was unavailable, so multi-hop pathways could NOT be searched. Only direct, documented interactions are shown; this is not a statement that no multi-hop risk exists.'
        : 'Candidate pathways returned by graph traversal represent mechanistic polypharmacy hypotheses for clinical review and do not constitute proof of clinical adverse interaction.',
  };
}
