'use client';

import React, { useState } from 'react';

function sqlFor(depth: number): string {
  const joins = Array.from({ length: depth }, (_, i) => `JOIN ddi_pairs e${i + 1} ON e${i + 1}.drug_a_id = ${i === 0 ? 'start.drug_id' : `e${i}.drug_b_id`}`).join('\n');
  const recursive = `WITH RECURSIVE walk(path, last, depth) AS (\n  SELECT ARRAY[drug_id], drug_id, 0 FROM drugs WHERE drug_id = ANY(:rx)\n  UNION ALL\n  SELECT w.path || p.drug_b_id, p.drug_b_id, w.depth + 1\n  FROM walk w JOIN ddi_pairs p ON p.drug_a_id = w.last\n  WHERE w.depth < ${depth} AND NOT p.drug_b_id = ANY(w.path)\n)\nSELECT * FROM walk WHERE last = ANY(:rx) AND depth >= ${Math.min(2, depth)};`;
  return depth === 1 ? `SELECT a.drug_a_id, a.drug_b_id\nFROM ddi_pairs a\nWHERE a.drug_a_id = ANY(:rx) AND a.drug_b_id = ANY(:rx);` : `${recursive}\n-- ${depth} hops also needs both directions of the pair table\n-- and a cycle guard (NOT ... = ANY(w.path)).`;
}
const cypherFor = (depth: number) =>
  `MATCH path = (a:Drug)-[:INTERACTS_WITH*1..${depth}]-(b:Drug)\nWHERE a.drug_id IN $rx AND b.drug_id IN $rx AND a.drug_id < b.drug_id\nRETURN path;`;

/** Same question in both engines: the SQL grows with the depth you ask for; the Cypher only changes a number. */
export default function TwoEngines() {
  const [depth, setDepth] = useState(3);
  const sql = sqlFor(depth);
  return (
    <section className="two app-container" aria-labelledby="two-h">
      <div className="two-intro">
        <h2 id="two-h">Why two databases</h2>
        <p>PostgreSQL keeps the records. Neo4j follows the chains.</p>
        <label className="depth">
          <span>Ask for chains up to <strong className="tabular">{depth}</strong> {depth === 1 ? 'hop' : 'hops'}</span>
          <input type="range" min={1} max={3} value={depth} onChange={(e) => setDepth(Number(e.target.value))} aria-label="Hops to search" />
        </label>
        <table className="table cmp">
          <thead><tr><th /><th>PostgreSQL</th><th>Neo4j</th></tr></thead>
          <tbody>
            <tr><th scope="row">Best at</th><td>Transactions, constraints, audit</td><td>Variable-depth traversal</td></tr>
            <tr><th scope="row">Query for {depth} {depth === 1 ? 'hop' : 'hops'}</th><td>{sql.split('\n').length} lines{depth > 1 ? ', recursive' : ''}</td><td>{cypherFor(depth).split('\n').length} lines</td></tr>
            <tr><th scope="row">Going one hop deeper</th><td>Edit the recursion and the guards</td><td>Change one number</td></tr>
          </tbody>
        </table>
        <p className="small muted">Line counts only. Not a speed benchmark.</p>
      </div>
      <div className="two-code">
        <div>
          <h3 className="h-sm">SQL (PostgreSQL)</h3>
          <div className="code-block"><code>{sql}</code></div>
        </div>
        <div>
          <h3 className="h-sm">Cypher (Neo4j)</h3>
          <div className="code-block code-cypher"><code>{cypherFor(depth)}</code></div>
        </div>
      </div>
    </section>
  );
}
