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
  edgeType?: EdgeType;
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
}
export interface SystemStatusResponse {
  overall: 'operational' | 'degraded' | 'down';
  checkedAt: string; // ISO
  app: { commit?: string; branch?: string; region?: string; environment?: string; demoMode: boolean };
  services: ServiceStatus[];
}
