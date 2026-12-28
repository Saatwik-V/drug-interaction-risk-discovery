/**
 * Playwright network mock for the v2 endpoints that do not exist on every server yet
 * (/api/demo/accounts, /api/drugs, /api/graph/neighborhood, /api/system/status, DELETE /api/prescriptions/:id)
 * plus patient, assessment and prescription routes, so browser tests are deterministic and need no Neo4j.
 * Pages and login still go to the real app (the proxy and the session cookie are real).
 * TEST SUPPORT ONLY: never imported by app code.
 */
import type { Page, Route } from '@playwright/test';
import { DRUGS, assessDrugs, buildPatients, demoAccounts, drugById, drugByName, neighborhood, statusFixture, type FxPatient } from '../fixtures/v2-kb';

export interface MockOptions {
  password?: string;
  demoAccounts?: boolean;
  status?: ReturnType<typeof statusFixture>;
  statusStatus?: number;
  /** Simulate the demo cap: a patient may not exceed this many medicines. */
  maxPerPatient?: number;
  /** Include the optional assessment timings. */
  timings?: boolean;
  /** Latency added to the assessment, in ms. */
  assessMs?: number;
}

export interface MockState {
  patients: FxPatient[];
  rx: Map<number, Array<{ id: number; drug: string; dosage: string }>>;
  requests: string[];
}

export async function installMockApi(page: Page, opts: MockOptions = {}): Promise<MockState> {
  const patients = buildPatients();
  const rx = new Map<number, Array<{ id: number; drug: string; dosage: string }>>();
  let rxId = 1000;
  for (const p of patients) rx.set(p.patient_id, p.drugs.map((d) => ({ id: ++rxId, drug: d, dosage: '10 mg' })));
  const state: MockState = { patients, rx, requests: [] };
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', headers: { 'cache-control': 'no-store' }, body: JSON.stringify(body) });

  const patientView = (id: number) => {
    const p = patients.find((x) => x.patient_id === id);
    if (!p) return null;
    return {
      patient: { patient_id: p.patient_id, mrn: p.mrn, full_name: p.full_name, date_of_birth: p.date_of_birth, gender: p.gender, is_synthetic: true, primary_condition: p.primary_condition },
      active_prescriptions: rx.get(id)!.map((r) => {
        const d = drugByName(r.drug);
        return { prescription_id: r.id, patient_id: id, drug_id: d.id, canonical_name: d.name, therapeutic_class: d.cls, dosage: r.dosage, frequency: 'Once daily', status: 'ACTIVE', start_date: '2026-11-02', end_date: null, prescribed_by: 'dr_sharma' };
      }),
    };
  };

  const assessment = (id: number, maxHop: number) => {
    const view = patientView(id)!;
    const names = rx.get(id)!.map((r) => r.drug);
    const { direct, paths, hypotheses } = assessDrugs(names, maxHop);
    const sevs = [...direct.map((d) => d.severity_level), ...paths.flatMap((p) => p.edge_severities as string[])];
    const worst = sevs.includes('Major') ? 'Major' : sevs.includes('Moderate') ? 'Moderate' : sevs.includes('Minor') ? 'Minor' : 'None';
    return {
      assessment_id: 5000 + id,
      patient: view.patient,
      active_prescriptions: view.active_prescriptions,
      summary: { total_active_medications: names.length, direct_interaction_count: direct.length, multi_hop_candidate_count: paths.length, max_severity_found: worst, max_hop_depth_searched: maxHop },
      graph_status: maxHop >= 2 ? 'ok' : 'skipped',
      direct_findings: direct,
      multi_hop_candidates: paths,
      enzyme_hypotheses: hypotheses,
      scientific_disclaimer: 'Candidate pathways returned by graph traversal represent mechanistic polypharmacy hypotheses for clinical review and do not constitute proof of clinical adverse interaction.',
      ...(opts.timings ? { timings: { postgresMs: 12, neo4jMs: 41, totalMs: 63 } } : {}),
    };
  };

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    state.requests.push(`${method} ${path}${url.search}`);

    if (path === '/api/demo/accounts') {
      return opts.demoAccounts === false ? json(route, { success: false, error: 'Not found' }, 404) : json(route, { success: true, data: demoAccounts(opts.password ?? 'demo-password') });
    }
    if (path === '/api/system/status') return json(route, opts.status ?? statusFixture(), opts.statusStatus ?? 200);
    if (path === '/api/drugs') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      const limit = Number(url.searchParams.get('limit') ?? 12);
      const drugs = DRUGS.filter((d) => d.name.includes(q)).slice(0, limit).map((d) => ({ id: d.id, name: d.name, therapeuticClass: d.cls, interactionCount: neighborhood([d.id], 1, 300, { severities: ['Major', 'Moderate', 'Minor', 'Unrated'], perCenter: 48 }).edges.filter((e) => e.type === 'INTERACTS_WITH').length }));
      return json(route, { success: true, data: { drugs } });
    }
    if (path === '/api/graph/neighborhood') {
      const ids = (url.searchParams.get('drugs') ?? '').split(',').map(Number).filter(Boolean);
      const sev = url.searchParams.get('severity');
      const names: Record<string, string> = { major: 'Major', moderate: 'Moderate', minor: 'Minor', unrated: 'Unrated' };
      return json(route, { success: true, data: neighborhood(ids, Number(url.searchParams.get('hops') ?? 1), Number(url.searchParams.get('limit') ?? 300), {
        severities: sev ? sev.split(',').map((t) => names[t]).filter(Boolean) : undefined,
        perCenter: url.searchParams.get('perCenter') ? Number(url.searchParams.get('perCenter')) : undefined,
      }) });
    }
    if (path === '/api/patients' && method === 'GET') {
      return json(route, { success: true, count: patients.length, data: patients.map((p) => ({ patient_id: p.patient_id, mrn: p.mrn, full_name: p.full_name, date_of_birth: p.date_of_birth, gender: p.gender, is_synthetic: true, primary_condition: p.primary_condition, active_medication_count: rx.get(p.patient_id)!.length })) });
    }
    const pm = path.match(/^\/api\/patients\/(\d+)$/);
    if (pm && method === 'GET') {
      const v = patientView(Number(pm[1]));
      return v ? json(route, { success: true, data: { ...v, active_medication_count: v.active_prescriptions.length } }) : json(route, { success: false, error: 'Patient not found.' }, 404);
    }
    const am = path.match(/^\/api\/patients\/(\d+)\/analyze-risk$/);
    if (am && method === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      if (opts.assessMs) await new Promise((r) => setTimeout(r, opts.assessMs));
      return json(route, { success: true, data: assessment(Number(am[1]), body.maxHopDepth ?? 3) });
    }
    if (path === '/api/alerts') {
      const data = patients.map((p) => {
        const a = assessment(p.patient_id, 3);
        return {
          assessment_id: a.assessment_id, patient_id: p.patient_id, mrn: p.mrn, patient_name: p.full_name, performed_by: 'dr_sharma', max_hop_depth: 3,
          total_active_medications: a.summary.total_active_medications, direct_interaction_count: a.summary.direct_interaction_count, multi_hop_candidate_count: a.summary.multi_hop_candidate_count,
          assessment_notes: 'Routine polypharmacy multi-hop evaluation', created_at: '2026-12-20 10:00:00',
          findings: [
            ...a.direct_findings.map((d, i) => ({ finding_id: i, hop_count: 1, traversal_path: `${d.drug_a_name} <-> ${d.drug_b_name}`, severity_level: d.severity_level, finding_type: 'DOCUMENTED_DIRECT' })),
            ...a.multi_hop_candidates.map((m, i) => ({ finding_id: 100 + i, hop_count: m.hop_count, traversal_path: (m.nodes as string[]).join(' -> '), severity_level: (m.edge_severities as string[]).includes('Major') ? 'Major' : (m.edge_severities as string[])[0], finding_type: 'CANDIDATE_PATHWAY' })),
          ],
        };
      });
      return json(route, { success: true, data, count: data.length });
    }
    if (path === '/api/prescriptions' && method === 'POST') {
      const b = JSON.parse(req.postData() || '{}');
      const list = rx.get(b.patientId);
      const d = drugById(b.drugId);
      if (!list || !d) return json(route, { success: false, error: 'That patient or drug does not exist.' }, 404);
      if (list.some((r) => r.drug === d.name)) return json(route, { success: false, error: 'This patient already has an active prescription for that drug. Discontinue the existing one first, or edit its dosage.' }, 409);
      if (opts.maxPerPatient && list.length >= opts.maxPerPatient) return json(route, { success: false, code: 'DEMO_LIMIT', error: `Demo limit reached: at most ${opts.maxPerPatient} prescriptions per patient.` }, 422);
      const row = { id: ++rxId, drug: d.name, dosage: b.dosage };
      list.push(row);
      return json(route, { success: true, data: { prescription_id: row.id }, message: 'Prescription recorded.' }, 201);
    }
    const dm = path.match(/^\/api\/prescriptions\/(\d+)$/);
    if (dm && method === 'DELETE') {
      for (const list of rx.values()) {
        const i = list.findIndex((r) => r.id === Number(dm[1]));
        if (i >= 0) { list.splice(i, 1); return json(route, { success: true, message: 'Removed.' }); }
      }
      return json(route, { success: false, error: 'Prescription not found.' }, 404);
    }
    if (path === '/api/admin/users' && method === 'POST') {
      const b = JSON.parse(req.postData() || '{}');
      const u = String(b.username ?? '').trim().toLowerCase();
      return json(route, {
        success: false,
        error: 'Disabled in the public demo: create a database user. A real administrator could do this; the demo administrator cannot.',
        code: 'DEMO_RESTRICTED',
        action: 'create a database user',
        explanation: 'The demo administrator login is shared by every visitor, so actions that change shared state for everyone are switched off.',
        wouldRun: [
          `INSERT INTO user_accounts (username, password_hash, full_name, role, is_active) VALUES ('${u}', '<bcrypt hash>', '${b.fullName ?? ''}', '${b.role ?? 'DOCTOR'}', TRUE);`,
          `CREATE USER ${u} WITH PASSWORD '***';`,
          `GRANT role_doctor TO ${u};`,
        ],
      }, 403);
    }
    return route.continue();
  });
  return state;
}
