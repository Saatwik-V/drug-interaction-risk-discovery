/**
 * The demonstration interaction graph, as shown on the landing page.
 *
 * This is NOT invented data. It is a hand-copied mirror of the 10 :Drug nodes and
 * 9 :INTERACTS_WITH edges that database/neo4j/02_import.cypher loads into Neo4j.
 * tests/unit-ts/demo-graph.test.ts parses that Cypher file and fails if this
 * constant ever drifts from it. Severities come from the same file (DDInter /
 * MecDDI categories); the app does not make any severity up.
 */

export type DemoSeverity = 'Major' | 'Moderate';

export interface DemoNode {
  id: string;
  /** Normalised layout position (0..1) used only to draw the picture. */
  x: number;
  y: number;
}

export interface DemoEdge {
  a: string;
  b: string;
  severity: DemoSeverity;
}

export const DEMO_NODES: DemoNode[] = [
  { id: 'warfarin', x: 0.3, y: 0.46 },
  { id: 'aspirin', x: 0.13, y: 0.27 },
  { id: 'ibuprofen', x: 0.12, y: 0.66 },
  { id: 'amiodarone', x: 0.52, y: 0.34 },
  { id: 'simvastatin', x: 0.75, y: 0.5 },
  { id: 'clarithromycin', x: 0.88, y: 0.26 },
  { id: 'metoprolol', x: 0.52, y: 0.72 },
  { id: 'lisinopril', x: 0.3, y: 0.1 },
  { id: 'fluoxetine', x: 0.72, y: 0.86 },
  { id: 'tramadol', x: 0.9, y: 0.7 },
];

export const DEMO_EDGES: DemoEdge[] = [
  { a: 'warfarin', b: 'aspirin', severity: 'Major' },
  { a: 'warfarin', b: 'ibuprofen', severity: 'Major' },
  { a: 'warfarin', b: 'amiodarone', severity: 'Major' },
  { a: 'amiodarone', b: 'simvastatin', severity: 'Major' },
  { a: 'simvastatin', b: 'clarithromycin', severity: 'Major' },
  { a: 'amiodarone', b: 'metoprolol', severity: 'Moderate' },
  { a: 'aspirin', b: 'lisinopril', severity: 'Moderate' },
  { a: 'fluoxetine', b: 'tramadol', severity: 'Major' },
  { a: 'metoprolol', b: 'fluoxetine', severity: 'Moderate' },
];

/**
 * Paths the hero animation walks. warfarin and simvastatin have NO direct edge in
 * the graph: the 2-hop chain is the "hidden" interaction the product exists to find.
 */
export const DEMO_PATHS: string[][] = [
  ['warfarin', 'amiodarone', 'simvastatin'],
  ['warfarin', 'amiodarone', 'simvastatin', 'clarithromycin'],
];
