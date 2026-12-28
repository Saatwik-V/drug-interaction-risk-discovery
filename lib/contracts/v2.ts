/**
 * RxGraph v2: API contract shared by the data/backend work and the UI work.
 *
 * Rules
 * - Changes to existing endpoints are ADDITIVE only (new optional fields, never renamed or removed).
 * - New endpoints below are the only ones the v2 UI may depend on besides the existing routes.
 * - Every new endpoint answers with the existing `respond.ts` envelope used by the other routes.
 * - A field marked optional may be absent against an older seed; the UI must degrade gracefully.
 */

export type Severity = 'Major' | 'Moderate' | 'Minor';

/** GET /api/demo/accounts (public, only when DEMO_MODE is on; otherwise 404).
 *  All demo accounts share the one public demo password (DEMO_DOCTOR_PASSWORD); it is shown on the login page. */
export interface DemoAccount {
  username: string;
  role: 'DOCTOR' | 'ADMIN';
  displayName: string;
  title: string; // e.g. "Cardiology, Ward 3"
  blurb: string; // one plain sentence on what this login shows off
  patientCount?: number; // doctors only
}
export interface DemoAccountsResponse {
  accounts: DemoAccount[];
  password: string; // the public shared demo password
  restrictions: string[]; // plain-language limits of the demo, shown in the UI
}

/** GET /api/drugs?q=<text>&limit=<=25 (login required). Prefix and substring match, case-insensitive. */
export interface DrugSummary {
  id: number;
  name: string;
  therapeuticClass: string | null;
  interactionCount?: number; // documented interactions in the graph
}
export interface DrugSearchResponse {
  drugs: DrugSummary[];
}

/** GET /api/graph/neighborhood?drugs=<id,id,...>&hops=1..3&limit=<=300 (login required).
 *  Free exploration: the neighbourhood of one or more drugs, bounded. `truncated` is true when `limit` cut it. */
export type NodeKind = 'drug' | 'enzyme' | 'transporter' | 'effect';
export interface GraphNode {
  id: string; // stable, e.g. "drug:12" or "enzyme:CYP3A4"
  kind: NodeKind;
  label: string;
  therapeuticClass?: string | null;
  hop: number; // 0 = a requested centre
}
export type EdgeType = 'INTERACTS_WITH' | 'INHIBITS' | 'INDUCES' | 'SUBSTRATE_OF' | 'PROLONGS_QT';
export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  type: EdgeType;
  documented: boolean; // false = inferred from a shared enzyme or transporter (a hypothesis, never shown as a documented fact)
  severity?: Severity; // INTERACTS_WITH only
  mechanisms?: string[];
  evidence?: string; // short source label
  // Additive (v2 data work). All optional.
  note?: string; // one plain sentence on why the pair interacts (INTERACTS_WITH only)
  pairId?: number; // INTERACTS_WITH only
  strength?: 'strong' | 'moderate' | 'weak'; // INHIBITS / INDUCES on an enzyme
  contribution?: 'major' | 'minor'; // SUBSTRATE_OF
  prodrug?: boolean; // SUBSTRATE_OF: the drug needs this enzyme to become active
  viaEnzyme?: string; // documented:false edges only: the enzyme, transporter or effect they share
}
export interface NeighborhoodResponse {
  centers: string[];
  hops: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
  truncated: boolean;
}

/** Additive fields on the existing patient risk assessment pathways (all optional).
 *  `documented: false` marks a hypothesis found through a shared enzyme; the UI must label it as such. */
export interface PathwayStepExtras {
  documented?: boolean;
  viaEnzyme?: string; // e.g. "CYP3A4"
  viaEffect?: string; // e.g. "QT prolongation" (hypotheses through a shared clinical effect)
  edgeType?: EdgeType;
}

/** A documented multi-hop chain in `multi_hop_candidates` carries these additive fields (always documented: true,
 *  every drug on the chain is on the patient's active list, every edge is a documented Major or Moderate pair). */
export interface DocumentedChainExtras extends PathwayStepExtras {
  pathway_id: string; // stable, e.g. "doc:1>4>5"
  documented: true;
  edgeType: 'INTERACTS_WITH';
  edge_notes: Array<string | null>; // one sentence per edge, parallel to edge_severities
}

/** One mechanism-based hypothesis, returned in `enzyme_hypotheses` on the risk assessment, NEVER in
 *  `multi_hop_candidates`, never counted as documented, never saved as a finding. */
export interface HypothesisFinding extends PathwayStepExtras {
  pathway_id: string; // stable, e.g. "hyp:4>31:CYP2C9"
  documented: false;
  finding_type: 'HYPOTHESIS';
  edgeType: 'INHIBITS' | 'INDUCES' | 'PROLONGS_QT';
  perpetrator_id: number;
  perpetrator_name: string;
  victim_id: number;
  victim_name: string;
  via: { id: string; name: string; kind: 'enzyme' | 'transporter' | 'effect' };
  strength: string | null;
  victim_is_prodrug: boolean;
  nodes: string[]; // [perpetrator, victim]
  node_ids: number[];
  explanation: string; // plain language, says it is a hypothesis and that no documented pair exists
}

/** Real server-side timings of one risk assessment (milliseconds). Also sent as a Server-Timing header. */
export interface RiskTimings {
  postgresMs: number;
  neo4jMs: number;
  totalMs: number;
}

/** DELETE /api/prescriptions/[id]  (doctor who owns the patient only). Adding stays POST /api/prescriptions (existing). */

/** GET /api/system/status (PUBLIC, no login, no secrets). Powers the /status page: "is it really deployed?" */
export type ServiceState = 'healthy' | 'degraded' | 'down' | 'unconfigured';
export interface ServiceStatus {
  name: string; // "Application (Vercel)", "PostgreSQL (Neon)", "Neo4j (Aura)"
  state: ServiceState;
  latencyMs?: number;
  detail?: Record<string, string | number>; // counts only, e.g. { drugs: 84, patients: 36 }
  note?: string; // plain-language explanation when not healthy
  location?: string; // additive: provider and region, never a host or id, e.g. "Neon, Singapore (ap-southeast-1)"
}
/** Latest completed run of the CI workflow on main (GitHub public API; 'unknown' whenever it cannot be read). */
export interface CiInfo {
  state: 'passing' | 'failing' | 'unknown';
  url?: string;
  at?: string; // ISO
}
export interface SystemStatusResponse {
  overall: 'operational' | 'degraded' | 'down';
  checkedAt: string; // ISO
  app: {
    commit?: string;
    branch?: string;
    region?: string;
    environment?: string;
    demoMode: boolean;
    // additive
    builtAt?: string; // ISO, baked in at build time
    repoUrl?: string;
    commitUrl?: string;
    regionLabel?: string; // e.g. "Singapore" for region "sin1"
  };
  services: ServiceStatus[];
  ci?: CiInfo;
}

/** GET /api/system/quality (PUBLIC): the test and data numbers recorded by the last `npm run quality:record`.
 *  Static facts about the repository at a point in time, not a live test run. */
export interface QualitySuite {
  id: string; // "unit", "integration", ...
  label: string;
  command: string; // e.g. "npm run test:unit"
  status: 'pass' | 'fail';
  passed?: number;
  failed?: number;
  total?: number;
}
export interface QualityResponse {
  recordedAt: string; // ISO
  note: string; // says honestly that these are recorded numbers
  dataset: { drugs: number; pairs: number; targets: number; roleEdges: number; patients: number; prescriptions: number; doctors: number };
  suites: QualitySuite[];
}
