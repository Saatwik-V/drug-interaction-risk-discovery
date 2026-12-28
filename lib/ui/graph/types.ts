import type { EdgeType, NodeKind, Severity } from '@/lib/contracts/v2';

/** A node as the graph view sees it. Ids are stable across re-assessments ("drug:warfarin", "enzyme:CYP3A4"). */
export interface VNode {
  id: string;
  kind: NodeKind;
  label: string;
  therapeuticClass?: string | null;
  /** Hop at which the node first appears (0 = prescribed or centre). */
  hop: number;
  anchor: boolean;
  drugId?: number;
}

export interface VEdge {
  id: string;
  source: string;
  target: string;
  type: EdgeType;
  documented: boolean;
  severity?: Severity;
  mechanisms: string[];
  evidence?: string;
  /** Hop at which the edge first appears. */
  hop: number;
  viaEnzyme?: string;
  /** Explorer only: a documented pair between two of the searched drugs. Outlined and labelled on the canvas. */
  betweenCenters?: boolean;
}

export type FindingKind = 'direct' | 'pathway' | 'hypothesis';

/** One line in the findings list: a documented pair, a documented chain, or a hypothesis through an enzyme. */
export interface Finding {
  id: string;
  key: string;
  kind: FindingKind;
  hop: number;
  nodes: string[]; // node ids in walking order
  edges: string[]; // edge ids in walking order
  severity: Severity | 'Unknown';
  documented: boolean;
  viaEnzyme?: string;
  title: string;
  summary: string;
  endpoints: [string, string]; // labels
}

export interface GraphModel {
  nodes: VNode[];
  edges: VEdge[];
  findings: Finding[];
  anchors: string[];
  maxHop: number;
}

export interface ViewFilters {
  severities: Set<Severity>;
  showDocumented: boolean;
  showHypotheses: boolean;
  /** Documented pairs that DDInter gives no severity. Shown unless switched off. */
  showUnrated: boolean;
}

export type ViewMode = 'graph' | 'pairwise';

export type Selection = { type: 'node' | 'edge'; id: string } | null;
