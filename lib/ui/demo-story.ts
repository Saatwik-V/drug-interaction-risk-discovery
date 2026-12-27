/**
 * The landing-page story, computed from the real demo graph in lib/demo/demo-graph.ts (the 10 drugs and 9
 * interactions loaded by database/neo4j/02_import.cypher). It builds an assessment-shaped object for a
 * three-drug regimen so the hero can use the same model code as the patient page.
 */
import { DEMO_EDGES } from '@/lib/demo/demo-graph';
import type { Assessment, CandidatePathway, DirectFinding } from '@/lib/ui/api';

export const STORY_REGIMEN = ['warfarin', 'simvastatin', 'aspirin'];

const mech: Record<string, string> = {
  'warfarin|amiodarone': 'Pharmacokinetic: amiodarone inhibits warfarin metabolism',
  'amiodarone|simvastatin': 'Pharmacokinetic: raised simvastatin exposure',
  'aspirin|warfarin': 'Pharmacodynamic: additive bleeding risk',
};
const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function storyAssessment(): Assessment {
  const ids = new Map(Array.from(new Set(DEMO_EDGES.flatMap((e) => [e.a, e.b]))).sort().map((n, i) => [n, i + 1]));
  const adj = new Map<string, Array<{ to: string; sev: string }>>();
  for (const e of DEMO_EDGES) {
    (adj.get(e.a) ?? adj.set(e.a, []).get(e.a)!).push({ to: e.b, sev: e.severity });
    (adj.get(e.b) ?? adj.set(e.b, []).get(e.b)!).push({ to: e.a, sev: e.severity });
  }
  const sevOf = (a: string, b: string) => DEMO_EDGES.find((e) => key(e.a, e.b) === key(a, b))!.severity;
  const direct: DirectFinding[] = [];
  for (let i = 0; i < STORY_REGIMEN.length; i++) {
    for (let j = i + 1; j < STORY_REGIMEN.length; j++) {
      const a = STORY_REGIMEN[i];
      const b = STORY_REGIMEN[j];
      const hit = DEMO_EDGES.find((e) => key(e.a, e.b) === key(a, b));
      if (hit) direct.push({ drug_a_id: ids.get(a)!, drug_a_name: a, drug_b_id: ids.get(b)!, drug_b_name: b, severity_level: hit.severity, mechanism_categories: mech[key(a, b)] ?? null, evidence_sources: 'DDInter' });
    }
  }
  const paths: CandidatePathway[] = [];
  const walk = (path: string[]) => {
    const last = path[path.length - 1];
    if (path.length - 1 >= 2 && STORY_REGIMEN.includes(last) && path[0] < last) {
      const sev = path.slice(0, -1).map((n, k) => sevOf(n, path[k + 1]));
      paths.push({
        drug_a_id: ids.get(path[0])!, drug_a_name: path[0], drug_b_id: ids.get(last)!, drug_b_name: last, hop_count: path.length - 1, nodes: [...path],
        edge_severities: sev, edge_mechanisms: path.slice(0, -1).map((n, k) => (mech[key(n, path[k + 1])] ? [mech[key(n, path[k + 1])]] : [])),
        edge_sources: sev.map(() => 'DDInter'), bridge_drugs: path.slice(1, -1),
      });
    }
    if (path.length - 1 >= 3) return;
    for (const { to } of adj.get(last) ?? []) if (!path.includes(to)) walk([...path, to]);
  };
  STORY_REGIMEN.forEach((s) => walk([s]));
  paths.sort((a, b) => a.hop_count - b.hop_count);
  return {
    assessment_id: null,
    patient: { patient_id: 0, mrn: '', full_name: 'Example regimen', date_of_birth: '', gender: '', is_synthetic: true },
    active_prescriptions: STORY_REGIMEN.map((n, i) => ({ prescription_id: i, drug_id: ids.get(n)!, canonical_name: n, therapeutic_class: null, dosage: '', frequency: '', status: 'ACTIVE', start_date: '', end_date: null, prescribed_by: '' })),
    summary: { total_active_medications: 3, direct_interaction_count: direct.length, multi_hop_candidate_count: paths.length, max_severity_found: 'Major', max_hop_depth_searched: 3 },
    graph_status: 'ok',
    direct_findings: direct,
    multi_hop_candidates: paths,
    scientific_disclaimer: '',
  };
}
