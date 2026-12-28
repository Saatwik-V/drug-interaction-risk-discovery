/**
 * Typed browser-side API client for the v2 UI.
 *
 * Responses use the app's envelope ({ success, data, error, code }), but the v2 endpoints are
 * read defensively: if `data` is present it is the payload, otherwise the body itself is.
 * Every function throws ApiFailure with a plain-language message (never a raw exception text).
 */
import { severityQuery } from '@/lib/ui/graph/explore';
import type {
  DemoAccountsResponse,
  DrugSearchResponse,
  EdgeType,
  NeighborhoodResponse,
  SeverityFilterValue,
  QualityResponse,
  ServiceStatus,
  SystemStatusResponse,
} from '@/lib/contracts/v2';

export class ApiFailure extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiFailure';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers ?? {}) },
    });
  } catch {
    throw new ApiFailure('Could not reach the server. Check your connection and try again.', 0);
  }
  let body: Record<string, unknown> | null = null;
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    /* empty or non-JSON body */
  }
  if (!res.ok || (body && body.success === false)) {
    const message =
      (body && typeof body.error === 'string' && body.error) ||
      (res.status === 401 ? 'Your session has ended. Sign in again.' : `The server answered with status ${res.status}.`);
    throw new ApiFailure(message, res.status, body && typeof body.code === 'string' ? body.code : undefined);
  }
  if (body && 'data' in body && body.data !== undefined) return body.data as T;
  return body as T;
}

/* ---------- shapes of the existing routes ---------- */

export interface Patient {
  patient_id: number;
  mrn: string;
  full_name: string;
  date_of_birth: string;
  gender: string;
  is_synthetic: boolean;
  primary_condition?: string | null;
  /** Username of the doctor whose panel the patient is on (v2 data). */
  primary_doctor?: string | null;
  active_medication_count?: number;
  /** Optional per-patient risk summary; absent on old data (the UI then falls back to /api/alerts). */
  risk?: PatientRisk;
}
export interface PatientRisk {
  major: number;
  moderate: number;
  minor: number;
  direct: number;
  hidden: number;
  longestHop: number;
  maxSeverity: string;
}
export interface Prescription {
  prescription_id: number;
  patient_id?: number;
  drug_id: number;
  canonical_name: string;
  therapeutic_class: string | null;
  dosage: string;
  frequency: string;
  status: string;
  start_date: string;
  end_date: string | null;
  prescribed_by: string;
}
export interface PathwayExtras {
  documented?: boolean;
  viaEnzyme?: string;
  edgeType?: EdgeType;
}
export interface DirectFinding {
  pair_id?: number;
  drug_a_id: number;
  drug_a_name: string;
  drug_b_id: number;
  drug_b_name: string;
  severity_level: string;
  mechanism_categories: string | null;
  evidence_sources: string;
}
export interface CandidatePathway {
  drug_a_id: number;
  drug_a_name: string;
  drug_b_id: number;
  drug_b_name: string;
  hop_count: number;
  nodes: string[];
  node_ids?: number[];
  edge_severities: string[];
  edge_mechanisms: string[][];
  edge_sources: string[];
  bridge_drugs: string[];
  finding_type?: 'CANDIDATE_PATHWAY';
  /** Optional per-edge extras, index-aligned with edge_severities (see lib/contracts/v2.ts PathwayStepExtras). */
  steps?: PathwayExtras[];
}
/** One mechanism-based hypothesis (lib/contracts/v2.ts HypothesisFinding), kept apart from documented findings. */
export interface EnzymeHypothesis {
  pathway_id?: string;
  documented: false;
  edgeType: 'INHIBITS' | 'INDUCES' | 'PROLONGS_QT';
  perpetrator_id?: number;
  perpetrator_name: string;
  victim_id?: number;
  victim_name: string;
  via: { id: string; name: string; kind: 'enzyme' | 'transporter' | 'effect' };
  strength?: string | null;
  victim_is_prodrug?: boolean;
  explanation: string;
}
export interface AssessmentTimings {
  postgresMs: number;
  neo4jMs: number;
  totalMs: number;
}
export interface Assessment {
  assessment_id: number | null;
  patient: Patient;
  active_prescriptions: Prescription[];
  summary: {
    total_active_medications: number;
    direct_interaction_count: number;
    multi_hop_candidate_count: number;
    max_severity_found: string;
    max_hop_depth_searched: number;
  };
  graph_status?: 'ok' | 'skipped' | 'unavailable';
  notice?: string;
  direct_findings: DirectFinding[];
  multi_hop_candidates: CandidatePathway[];
  /** Hypotheses through a shared enzyme, transporter or effect. Never counted as documented. */
  enzyme_hypotheses?: EnzymeHypothesis[];
  scientific_disclaimer: string;
  timings?: AssessmentTimings;
}
export interface AlertRow {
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
  findings: Array<{
    finding_id: number;
    hop_count: number;
    traversal_path: string;
    severity_level: string | null;
    finding_type: string;
  }>;
}
export interface SessionUser {
  userId: number;
  username: string;
  fullName: string;
  role: 'DOCTOR' | 'ADMIN';
}

/* ---------- calls ---------- */

export const api = {
  me: () => request<{ user: SessionUser }>('/api/auth/me').then((r) => r.user),
  login: (username: string, password: string) =>
    request<{ user: SessionUser }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  logout: () => request<unknown>('/api/auth/logout', { method: 'POST' }),

  /** Public. Resolves null when the server is not in demo mode (404) or the endpoint does not exist yet. */
  demoAccounts: async (): Promise<DemoAccountsResponse | null> => {
    try {
      const r = await request<DemoAccountsResponse>('/api/demo/accounts');
      return r && Array.isArray(r.accounts) ? r : null;
    } catch {
      return null;
    }
  },
  /** Public, answers { demo, banner, account } on the existing endpoint. Used as the fallback for older servers. */
  demoInfo: () => request<{ demo: boolean }>('/api/demo/info').catch(() => ({ demo: false })),

  patients: () => request<Patient[]>('/api/patients'),
  patient: (id: number | string) =>
    request<{ patient: Patient; active_prescriptions: Prescription[] }>(`/api/patients/${id}`),
  analyze: (id: number | string, maxHopDepth = 3, notes?: string) =>
    request<Assessment>(`/api/patients/${id}/analyze-risk`, {
      method: 'POST',
      body: JSON.stringify({ maxHopDepth, notes }),
    }),
  alerts: () => request<AlertRow[]>('/api/alerts'),

  searchDrugs: (q: string, limit = 12, signal?: AbortSignal) =>
    request<DrugSearchResponse>(`/api/drugs?q=${encodeURIComponent(q)}&limit=${limit}`, { signal }),
  /** The budgeted neighbourhood (see docs/08-v2-data-and-api.md). `severities` default Major and Moderate; `perCenter` 12. */
  neighborhood: (drugIds: number[], hops: number, opts: { limit?: number; severities?: SeverityFilterValue[]; perCenter?: number } = {}, signal?: AbortSignal) =>
    request<NeighborhoodResponse>(
      `/api/graph/neighborhood?drugs=${drugIds.join(',')}&hops=${hops}&limit=${opts.limit ?? 150}` +
        (opts.severities ? `&severity=${severityQuery(opts.severities)}` : '') +
        (opts.perCenter ? `&perCenter=${opts.perCenter}` : ''),
      { signal }
    ),

  addPrescription: (input: { patientId: number; drugId: number; dosage: string; frequency: string }) =>
    request<Prescription>('/api/prescriptions', { method: 'POST', body: JSON.stringify(input) }),
  removePrescription: (id: number) => request<unknown>(`/api/prescriptions/${id}`, { method: 'DELETE' }),
  updateDosage: (prescriptionId: number, dosage: string) =>
    request<unknown>('/api/prescriptions', { method: 'PUT', body: JSON.stringify({ prescriptionId, dosage }) }),
  discontinue: (prescriptionId: number) =>
    request<unknown>('/api/prescriptions', { method: 'PUT', body: JSON.stringify({ prescriptionId, action: 'DISCONTINUE' }) }),

  quality: (signal?: AbortSignal) => request<QualityResponse>('/api/system/quality', { signal }),
  status: async (signal?: AbortSignal): Promise<SystemStatusResponse> => {
    try {
      return await request<SystemStatusResponse>('/api/system/status', { signal });
    } catch (e) {
      // A server from before the v2 data work has no /api/system/status: derive an honest, smaller answer from /api/system/health.
      if (!(e instanceof ApiFailure) || (e.status !== 404 && e.status !== 401)) throw e;
      return statusFromHealth(await request<HealthBody>('/api/system/health?deep=1', { signal }).catch(() => request<HealthBody>('/api/system/health', { signal })));
    }
  },
};

interface HealthBody {
  status?: string;
  services?: Record<string, { status?: string; latencyMs?: number; latency_ms?: number; detail?: Record<string, string | number> }>;
  timestamp?: string;
}

/** Maps the older /api/system/health answer onto the v2 status shape. Nothing is invented: unknown fields stay absent. */
export function statusFromHealth(h: HealthBody, hostname = typeof window === 'undefined' ? '' : window.location.hostname): SystemStatusResponse {
  const state = (v?: string): ServiceStatus['state'] => (v === 'healthy' ? 'healthy' : v === 'degraded' ? 'degraded' : v === 'down' ? 'down' : 'unconfigured');
  const entries = Object.entries(h.services ?? {}).filter(([k]) => k === 'postgres' || k === 'neo4j');
  const services: ServiceStatus[] = [
    { name: hostname.endsWith('.vercel.app') ? 'Application (Vercel)' : 'Application', state: 'healthy' },
    ...entries.map(([k, v]) => ({
      name: k === 'postgres' ? 'PostgreSQL' : 'Neo4j',
      state: state(v.status),
      latencyMs: v.latencyMs ?? v.latency_ms,
      detail: v.detail,
    })),
  ];
  const overall: SystemStatusResponse['overall'] = services.some((x) => x.state === 'down') ? 'down' : services.some((x) => x.state !== 'healthy') ? 'degraded' : 'operational';
  return { overall, checkedAt: h.timestamp ?? new Date().toISOString(), app: { demoMode: false }, services };
}
