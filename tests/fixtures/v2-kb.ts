/**
 * TEST FIXTURE ONLY. Never imported by app code, never shipped.
 *
 * A small knowledge base shaped like the v2 API, used to drive the UI before the data service exists
 * and to make browser tests deterministic. The interactions are well-known, documented drug pairs
 * (the first nine are the ones in database/neo4j/02_import.cypher); the rest are widely documented
 * examples. It is a stand-in for the API, not a source of clinical truth.
 */
import type { CenterSummary, DemoAccountsResponse, GraphEdge, GraphNode, HopSummary, NeighborhoodResponse, Severity, SeverityFilterValue, SystemStatusResponse } from '../../lib/contracts/v2';

export interface KbDrug { id: number; name: string; cls: string }
export interface KbInteraction { a: string; b: string; sev: Severity; mech: string; src: string }
export interface KbEnzymeLink { drug: string; enzyme: string; type: 'SUBSTRATE_OF' | 'INHIBITS' | 'INDUCES' }

const D = (id: number, name: string, cls: string): KbDrug => ({ id, name, cls });
export const DRUGS: KbDrug[] = [
  D(1, 'warfarin', 'Anticoagulant'), D(2, 'aspirin', 'Antiplatelet'), D(3, 'ibuprofen', 'NSAID'), D(4, 'amiodarone', 'Antiarrhythmic'),
  D(5, 'simvastatin', 'Statin'), D(6, 'clarithromycin', 'Macrolide antibiotic'), D(7, 'metoprolol', 'Beta blocker'), D(8, 'lisinopril', 'ACE inhibitor'),
  D(9, 'fluoxetine', 'SSRI'), D(10, 'tramadol', 'Opioid analgesic'), D(11, 'atorvastatin', 'Statin'), D(12, 'digoxin', 'Cardiac glycoside'),
  D(13, 'diltiazem', 'Calcium channel blocker'), D(14, 'amlodipine', 'Calcium channel blocker'), D(15, 'clopidogrel', 'Antiplatelet'), D(16, 'omeprazole', 'Proton pump inhibitor'),
  D(17, 'fluconazole', 'Azole antifungal'), D(18, 'ciprofloxacin', 'Fluoroquinolone'), D(19, 'sertraline', 'SSRI'), D(20, 'spironolactone', 'Diuretic'),
  D(21, 'furosemide', 'Diuretic'), D(22, 'metformin', 'Antidiabetic'), D(23, 'rivaroxaban', 'Anticoagulant'), D(24, 'carvedilol', 'Beta blocker'),
  D(25, 'verapamil', 'Calcium channel blocker'), D(26, 'ondansetron', 'Antiemetic'), D(27, 'tizanidine', 'Muscle relaxant'), D(28, 'ketoconazole', 'Azole antifungal'),
  D(29, 'rifampicin', 'Antibiotic'), D(30, 'citalopram', 'SSRI'), D(31, 'losartan', 'ARB'), D(32, 'apixaban', 'Anticoagulant'),
];
const I = (a: string, b: string, sev: Severity, mech: string, src = 'DDInter'): KbInteraction => ({ a, b, sev, mech, src });
export const INTERACTIONS: KbInteraction[] = [
  I('warfarin', 'aspirin', 'Major', 'Pharmacodynamic: additive bleeding risk'),
  I('warfarin', 'ibuprofen', 'Major', 'Pharmacodynamic: additive bleeding risk'),
  I('warfarin', 'amiodarone', 'Major', 'Pharmacokinetic: amiodarone inhibits warfarin metabolism', 'DDInter+MecDDI'),
  I('amiodarone', 'simvastatin', 'Major', 'Pharmacokinetic: raised simvastatin exposure', 'DDInter+MecDDI'),
  I('simvastatin', 'clarithromycin', 'Major', 'Pharmacokinetic: CYP3A4 inhibition raises simvastatin exposure', 'DDInter+MecDDI'),
  I('amiodarone', 'metoprolol', 'Moderate', 'Pharmacodynamic: additive bradycardia'),
  I('aspirin', 'lisinopril', 'Moderate', 'Pharmacodynamic: reduced antihypertensive effect'),
  I('fluoxetine', 'tramadol', 'Major', 'Pharmacodynamic: serotonin syndrome risk', 'DDInter+MecDDI'),
  I('metoprolol', 'fluoxetine', 'Moderate', 'Pharmacokinetic: CYP2D6 inhibition raises metoprolol levels'),
  I('amiodarone', 'digoxin', 'Major', 'Pharmacokinetic: raised digoxin levels'),
  I('clarithromycin', 'digoxin', 'Moderate', 'Pharmacokinetic: raised digoxin levels'),
  I('clarithromycin', 'atorvastatin', 'Moderate', 'Pharmacokinetic: CYP3A4 inhibition raises atorvastatin exposure'),
  I('diltiazem', 'simvastatin', 'Major', 'Pharmacokinetic: CYP3A4 inhibition raises simvastatin exposure'),
  I('amlodipine', 'simvastatin', 'Moderate', 'Pharmacokinetic: raised simvastatin exposure'),
  I('omeprazole', 'clopidogrel', 'Major', 'Pharmacokinetic: CYP2C19 inhibition lowers active metabolite'),
  I('fluconazole', 'warfarin', 'Major', 'Pharmacokinetic: CYP2C9 inhibition raises warfarin effect'),
  I('ciprofloxacin', 'warfarin', 'Moderate', 'Raised INR reported'),
  I('ciprofloxacin', 'tizanidine', 'Major', 'Pharmacokinetic: CYP1A2 inhibition raises tizanidine exposure'),
  I('sertraline', 'tramadol', 'Major', 'Pharmacodynamic: serotonin syndrome risk'),
  I('sertraline', 'warfarin', 'Moderate', 'Pharmacodynamic: increased bleeding risk'),
  I('spironolactone', 'lisinopril', 'Moderate', 'Pharmacodynamic: hyperkalaemia'),
  I('rivaroxaban', 'clarithromycin', 'Moderate', 'Pharmacokinetic: raised rivaroxaban exposure'),
  I('apixaban', 'diltiazem', 'Moderate', 'Pharmacokinetic: raised apixaban exposure'),
  I('ketoconazole', 'simvastatin', 'Major', 'Pharmacokinetic: CYP3A4 inhibition raises simvastatin exposure'),
  I('rifampicin', 'warfarin', 'Major', 'Pharmacokinetic: induction lowers warfarin effect'),
  I('verapamil', 'metoprolol', 'Major', 'Pharmacodynamic: bradycardia and heart block'),
  I('verapamil', 'digoxin', 'Moderate', 'Pharmacokinetic: raised digoxin levels'),
  I('citalopram', 'ondansetron', 'Moderate', 'Pharmacodynamic: additive QT prolongation'),
  I('amiodarone', 'ondansetron', 'Moderate', 'Pharmacodynamic: additive QT prolongation'),
  I('fluoxetine', 'warfarin', 'Moderate', 'Pharmacodynamic: increased bleeding risk'),
  I('aspirin', 'clopidogrel', 'Moderate', 'Pharmacodynamic: additive bleeding risk'),
  I('furosemide', 'digoxin', 'Moderate', 'Hypokalaemia raises digoxin toxicity'),
  I('losartan', 'spironolactone', 'Moderate', 'Pharmacodynamic: hyperkalaemia'),
  I('carvedilol', 'amiodarone', 'Moderate', 'Pharmacodynamic: additive bradycardia'),
];
const L = (drug: string, enzyme: string, type: KbEnzymeLink['type']): KbEnzymeLink => ({ drug, enzyme, type });
export const ENZYME_LINKS: KbEnzymeLink[] = [
  L('simvastatin', 'CYP3A4', 'SUBSTRATE_OF'), L('atorvastatin', 'CYP3A4', 'SUBSTRATE_OF'), L('amlodipine', 'CYP3A4', 'SUBSTRATE_OF'), L('rivaroxaban', 'CYP3A4', 'SUBSTRATE_OF'),
  L('apixaban', 'CYP3A4', 'SUBSTRATE_OF'), L('tizanidine', 'CYP1A2', 'SUBSTRATE_OF'), L('clarithromycin', 'CYP3A4', 'INHIBITS'), L('diltiazem', 'CYP3A4', 'INHIBITS'),
  L('ketoconazole', 'CYP3A4', 'INHIBITS'), L('verapamil', 'CYP3A4', 'INHIBITS'), L('amiodarone', 'CYP3A4', 'INHIBITS'), L('amiodarone', 'CYP2C9', 'INHIBITS'),
  L('warfarin', 'CYP2C9', 'SUBSTRATE_OF'), L('fluconazole', 'CYP2C9', 'INHIBITS'), L('fluoxetine', 'CYP2D6', 'INHIBITS'), L('metoprolol', 'CYP2D6', 'SUBSTRATE_OF'),
  L('tramadol', 'CYP2D6', 'SUBSTRATE_OF'), L('carvedilol', 'CYP2D6', 'SUBSTRATE_OF'), L('omeprazole', 'CYP2C19', 'INHIBITS'), L('clopidogrel', 'CYP2C19', 'SUBSTRATE_OF'),
  L('citalopram', 'CYP2C19', 'SUBSTRATE_OF'), L('sertraline', 'CYP2D6', 'INHIBITS'), L('rifampicin', 'CYP3A4', 'INDUCES'), L('ciprofloxacin', 'CYP1A2', 'INHIBITS'),
];

const byName = new Map(DRUGS.map((d) => [d.name, d]));
const byId = new Map(DRUGS.map((d) => [d.id, d]));
export const drugByName = (n: string) => byName.get(n)!;
export const drugById = (id: number) => byId.get(id);

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const interactionMap = new Map(INTERACTIONS.map((i) => [pairKey(i.a, i.b), i]));
const adjacency = new Map<string, string[]>();
for (const i of INTERACTIONS) {
  (adjacency.get(i.a) ?? adjacency.set(i.a, []).get(i.a)!).push(i.b);
  (adjacency.get(i.b) ?? adjacency.set(i.b, []).get(i.b)!).push(i.a);
}

/** The same shape the risk assessment route answers with, computed from the knowledge base. */
export function assessDrugs(names: string[], maxHop = 3) {
  const set = [...new Set(names)];
  const ids = new Map(set.map((n) => [n, byName.get(n)!.id]));
  const direct = [];
  for (let i = 0; i < set.length; i++) {
    for (let j = i + 1; j < set.length; j++) {
      const it = interactionMap.get(pairKey(set[i], set[j]));
      if (it) {
        const [a, b] = ids.get(it.a)! < ids.get(it.b)! ? [it.a, it.b] : [it.b, it.a];
        direct.push({ pair_id: direct.length + 1, drug_a_id: ids.get(a)!, drug_a_name: a, drug_b_id: ids.get(b)!, drug_b_name: b, severity_level: it.sev, mechanism_categories: it.mech, evidence_sources: it.src });
      }
    }
  }
  const paths: Array<Record<string, unknown>> = [];
  const hypotheses: Array<Record<string, unknown>> = [];
  if (maxHop >= 2) {
    const walk = (path: string[]) => {
      const last = path[path.length - 1];
      if (path.length - 1 >= 2 && set.includes(last) && ids.get(path[0])! < ids.get(last)!) {
        const edges = path.slice(0, -1).map((n, k) => interactionMap.get(pairKey(n, path[k + 1]))!);
        paths.push({
          drug_a_id: ids.get(path[0]), drug_a_name: path[0], drug_b_id: ids.get(last), drug_b_name: last, hop_count: path.length - 1, nodes: [...path],
          node_ids: path.map((n) => byName.get(n)!.id), edge_severities: edges.map((e) => e.sev), edge_mechanisms: edges.map((e) => [e.mech]), edge_sources: edges.map((e) => e.src),
          bridge_drugs: path.slice(1, -1), finding_type: 'CANDIDATE_PATHWAY',
        });
      }
      if (path.length - 1 >= maxHop) return;
      for (const nx of adjacency.get(last) ?? []) if (!path.includes(nx)) walk([...path, nx]);
    };
    for (const s of set) walk([s]);
    // hypotheses: an inhibitor and a substrate of the same enzyme with no documented pair
    for (let i = 0; i < set.length; i++) {
      for (let j = i + 1; j < set.length; j++) {
        if (interactionMap.has(pairKey(set[i], set[j]))) continue;
        for (const x of ENZYME_LINKS.filter((l) => l.drug === set[i])) {
          const y = ENZYME_LINKS.find((l) => l.drug === set[j] && l.enzyme === x.enzyme);
          if (!y) continue;
          const pair = [x.type, y.type].sort().join('+');
          if (pair !== 'INHIBITS+SUBSTRATE_OF') continue;
          const perp = x.type === 'INHIBITS' ? set[i] : set[j];
          const victim = perp === set[i] ? set[j] : set[i];
          hypotheses.push({
            pathway_id: `hyp:${ids.get(perp)}>${ids.get(victim)}:${x.enzyme}`, documented: false, finding_type: 'HYPOTHESIS', edgeType: 'INHIBITS',
            perpetrator_id: ids.get(perp), perpetrator_name: perp, victim_id: ids.get(victim), victim_name: victim,
            via: { id: `enzyme:${x.enzyme}`, name: x.enzyme, kind: 'enzyme' }, strength: 'strong', victim_is_prodrug: false,
            nodes: [perp, victim], node_ids: [ids.get(perp), ids.get(victim)],
            explanation: `${perp} inhibits ${x.enzyme}, which clears ${victim}. No documented pair exists, so this is a hypothesis for a clinician to review.`,
          });
        }
      }
    }
  }
  paths.sort((p, q) => (p.hop_count as number) - (q.hop_count as number));
  return { direct, paths, hypotheses };
}

const SEV_RANK: Record<string, number> = { Major: 0, Moderate: 1, Minor: 2 };

/**
 * A stand-in for GET /api/graph/neighborhood with the same shape and rules as the real one, on the small fixture
 * graph: severity filter (default Major and Moderate), ranked hop 1 with a per-drug budget, hop caps, hopSummary
 * and centerSummary. Searched-drug pairs are always kept. Not a model of the real data volumes.
 */
export function neighborhood(drugIds: number[], hops: number, limit = 300, opts: { severities?: string[]; perCenter?: number } = {}): NeighborhoodResponse {
  const wanted = new Set(opts.severities ?? ['Major', 'Moderate']);
  const perCenter = opts.perCenter ?? 12;
  const centres = drugIds.map((id) => byId.get(id)).filter(Boolean).map((d) => d!.name);
  const centreSet = new Set(centres);
  const passes = (sev: string) => wanted.has(sev);
  const ranked = (name: string) => INTERACTIONS
    .filter((i) => (i.a === name || i.b === name) && passes(i.sev))
    .map((i) => ({ other: i.a === name ? i.b : i.a, sev: i.sev }))
    .sort((x, y) => SEV_RANK[x.sev] - SEV_RANK[y.sev] || x.other.localeCompare(y.other));
  const hopOf = new Map<string, number>(centres.map((n) => [n, 0]));
  const hopSummary: HopSummary[] = [];
  const centerSummary: CenterSummary[] = [];
  let parents = [...centres];
  for (let h = 1; h <= hops; h++) {
    const perParent = h === 1 ? perCenter : h === 2 ? 3 : 2;
    const added: string[] = [];
    for (const p of parents) {
      for (const c of ranked(p).filter((c) => !hopOf.has(c.other)).slice(0, perParent)) {
        if (!hopOf.has(c.other)) { hopOf.set(c.other, h); added.push(c.other); }
      }
    }
    const available = h === 1 ? centres.reduce((n, c) => n + INTERACTIONS.filter((i) => (i.a === c || i.b === c) && passes(i.sev) && !centreSet.has(i.a === c ? i.b : i.a)).length, 0) : null;
    hopSummary.push({ hop: h, shown: added.length, available, perParent });
    parents = added;
  }
  for (const c of centres) {
    const all = INTERACTIONS.filter((i) => (i.a === c || i.b === c) && !centreSet.has(i.a === c ? i.b : i.a));
    const by = { Major: 0, Moderate: 0, Minor: 0, Unrated: 0 } as Record<SeverityFilterValue, number>;
    for (const i of all) by[i.sev] += 1;
    centerSummary.push({ id: `drug:${byName.get(c)!.id}`, label: c, shown: ranked(c).filter((x) => hopOf.get(x.other) === 1).length, available: all.filter((i) => passes(i.sev)).length, bySeverity: by });
  }
  const nodes: GraphNode[] = [];
  for (const [n, h] of hopOf) {
    const d = byName.get(n)!;
    nodes.push({ id: `drug:${d.id}`, kind: 'drug', label: n, therapeuticClass: d.cls, hop: h });
  }
  const have = new Set(hopOf.keys());
  const edges: GraphEdge[] = [];
  for (const i of INTERACTIONS) {
    const between = centreSet.has(i.a) && centreSet.has(i.b);
    if (have.has(i.a) && have.has(i.b) && (between || passes(i.sev))) {
      edges.push({ id: `e:${pairKey(i.a, i.b)}`, source: `drug:${byName.get(i.a)!.id}`, target: `drug:${byName.get(i.b)!.id}`, type: 'INTERACTS_WITH', documented: true, severity: i.sev, mechanisms: [i.mech], evidence: i.src, ...(between ? { betweenCenters: true } : {}) });
    }
  }
  const enzymeHop = new Map<string, number>();
  for (const l of ENZYME_LINKS) {
    if (!centreSet.has(l.drug)) continue;
    enzymeHop.set(l.enzyme, 1);
    edges.push({ id: `e:${l.drug}:${l.type}:${l.enzyme}`, source: `drug:${byName.get(l.drug)!.id}`, target: `enzyme:${l.enzyme}`, type: l.type, documented: true, evidence: 'Enzyme annotation' });
  }
  for (const [enz, h] of enzymeHop) nodes.push({ id: `enzyme:${enz}`, kind: 'enzyme', label: enz, hop: h });
  const truncated = edges.length > limit || hopSummary[0].shown < (hopSummary[0].available ?? 0);
  return {
    centers: centres.map((n) => `drug:${byName.get(n)!.id}`), hops, nodes, edges: edges.slice(0, limit), truncated,
    severities: (['Major', 'Moderate', 'Minor', 'Unrated'] as const).filter((s) => wanted.has(s)), perCenter, nodeCeiling: 80, ceilingReached: false, hopSummary, centerSummary,
  };
}

/* ---------- people ---------- */
const FIRST = ['Eleanor', 'Robert', 'Maya', 'Arjun', 'Grace', 'Tomas', 'Priya', 'Henry', 'Lucia', 'Omar', 'Hannah', 'Dev', 'Ingrid', 'Samuel', 'Nadia', 'Felix', 'Rosa', 'Kenji', 'Amara', 'Louis', 'Zoe', 'Mateo', 'Leila', 'Victor', 'Anika', 'Jonas', 'Mira', 'Caleb', 'Sofia', 'Rahul', 'Edith', 'Noah', 'Tara', 'Isaac', 'Bianca', 'Ravi'];
const LAST = ['Vance', 'Okafor', 'Lindqvist', 'Menon', 'Abbott', 'Ferreira', 'Raman', 'Caldwell', 'Moreno', 'Haddad', 'Fischer', 'Kapoor', 'Nilsen', 'Brooks', 'Qureshi', 'Moreau', 'Alvarez', 'Tanaka', 'Mensah', 'Dubois', 'Hart', 'Silva', 'Rahimi', 'Petrov', 'Iyer', 'Berg', 'Das', 'Morgan', 'Costa', 'Nair', 'Whitlock', 'Cohen', 'Bose', 'Adler', 'Greco', 'Shah'];
const REGIMENS: string[][] = [
  ['warfarin', 'amiodarone', 'simvastatin', 'metoprolol', 'aspirin'],
  ['warfarin', 'amiodarone', 'simvastatin', 'aspirin', 'lisinopril', 'furosemide'],
  ['simvastatin', 'clarithromycin', 'digoxin', 'amiodarone', 'metoprolol'],
  ['fluoxetine', 'tramadol', 'metoprolol', 'ibuprofen'],
  ['sertraline', 'tramadol', 'warfarin', 'omeprazole', 'clopidogrel', 'aspirin'],
  ['atorvastatin', 'diltiazem', 'clarithromycin', 'amlodipine', 'lisinopril', 'metformin'],
  ['spironolactone', 'lisinopril', 'losartan', 'furosemide', 'digoxin', 'carvedilol'],
  ['ciprofloxacin', 'warfarin', 'tizanidine', 'omeprazole', 'sertraline'],
  ['rivaroxaban', 'diltiazem', 'clarithromycin', 'atorvastatin', 'metoprolol', 'ondansetron'],
  ['simvastatin', 'ketoconazole', 'amlodipine', 'verapamil', 'metoprolol', 'digoxin', 'aspirin'],
  ['warfarin', 'fluconazole', 'rifampicin', 'amiodarone', 'simvastatin', 'ibuprofen', 'omeprazole', 'metformin'],
  ['citalopram', 'ondansetron', 'amiodarone', 'carvedilol', 'apixaban', 'diltiazem', 'atorvastatin', 'furosemide', 'lisinopril'],
];
REGIMENS.push(
  ['metformin', 'lisinopril', 'amlodipine', 'omeprazole'],
  ['metformin', 'losartan', 'atorvastatin', 'omeprazole', 'amlodipine'],
  ['lisinopril', 'amlodipine', 'metformin', 'furosemide', 'omeprazole'],
  ['sertraline', 'omeprazole', 'metformin', 'amlodipine'],
  ['aspirin', 'metoprolol', 'lisinopril', 'atorvastatin'],
  ['ibuprofen', 'omeprazole', 'metformin', 'losartan'],
);
const CONDITIONS = ['Atrial fibrillation', 'Heart failure', 'Post-MI care', 'Hypertension with CKD', 'Chronic pain and depression', 'Type 2 diabetes with CAD', 'Ventricular arrhythmia', 'Peripheral artery disease'];

export interface FxPatient { patient_id: number; mrn: string; full_name: string; date_of_birth: string; gender: string; is_synthetic: boolean; primary_condition: string; drugs: string[] }
export function buildPatients(): FxPatient[] {
  return Array.from({ length: 36 }, (_, i) => {
    const regimen = REGIMENS[i % REGIMENS.length];
    const take = 4 + ((i * 5) % Math.min(6, regimen.length - 3));
    return {
      patient_id: i + 1,
      mrn: `MRN-${String(100200 + i * 7).padStart(6, '0')}`,
      full_name: `${FIRST[i]} ${LAST[(i * 7) % LAST.length]}`,
      date_of_birth: `${1938 + ((i * 11) % 40)}-${String(1 + ((i * 5) % 12)).padStart(2, '0')}-${String(1 + ((i * 7) % 27)).padStart(2, '0')}`,
      gender: i % 3 === 0 ? 'Female' : i % 3 === 1 ? 'Male' : 'Other',
      is_synthetic: true,
      primary_condition: CONDITIONS[i % CONDITIONS.length],
      drugs: regimen.slice(0, Math.max(4, Math.min(regimen.length, take))),
    };
  });
}

export function demoAccounts(password: string): DemoAccountsResponse {
  return {
    accounts: [
      { username: 'dr_sharma', role: 'DOCTOR', displayName: 'Dr. Anita Sharma', title: 'Cardiology, Ward 3', blurb: 'Warfarin, amiodarone and statin regimens: the classic hidden chain.', patientCount: 9 },
      { username: 'dr_okafor', role: 'DOCTOR', displayName: 'Dr. Chidi Okafor', title: 'Geriatrics', blurb: 'Eight or nine medicines per patient, the heaviest polypharmacy.', patientCount: 9 },
      { username: 'dr_lindqvist', role: 'DOCTOR', displayName: 'Dr. Maja Lindqvist', title: 'Psychiatry and pain', blurb: 'Serotonergic drugs and CYP2D6 hypotheses.', patientCount: 9 },
      { username: 'dr_menon', role: 'DOCTOR', displayName: 'Dr. Rohan Menon', title: 'Nephrology', blurb: 'Potassium, diuretics and digoxin.', patientCount: 9 },
      { username: 'admin', role: 'ADMIN', displayName: 'Demo administrator', title: 'Platform administration', blurb: 'Users, roles, grants, audit and the database studio, read-only.' },
    ],
    password,
    restrictions: [
      'The demo admin can look but not change users or grants.',
      'Patients and prescriptions are synthetic and capped per patient.',
      'Everything resets when the owner reseeds the databases.',
    ],
  };
}

export function statusFixture(over: Partial<SystemStatusResponse> = {}): SystemStatusResponse & { ci?: unknown } {
  return {
    overall: 'operational',
    checkedAt: new Date().toISOString(),
    app: { commit: '128ff5d4c1e0', branch: 'main', region: 'iad1', environment: 'production', demoMode: true },
    services: [
      { name: 'Application (Vercel)', state: 'healthy', latencyMs: 38, detail: { runtime: 'Node 22' } },
      { name: 'PostgreSQL (Neon)', state: 'healthy', latencyMs: 41, detail: { drugs: 32, patients: 36, prescriptions: 190 } },
      { name: 'Neo4j (Aura)', state: 'healthy', latencyMs: 96, detail: { drugNodes: 32, interactionEdges: 34, enzymes: 8 } },
    ],
    ...over,
  };
}
