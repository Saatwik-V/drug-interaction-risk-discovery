'use client';

import React from 'react';
import { useSystemStatus } from '@/lib/ui/use-status';

/** Numbers come from GET /api/system/status only. If it does not answer, we say so instead of showing figures. */
export default function LiveNumbers() {
  const { status, error, loading } = useSystemStatus();
  const pg = status?.services.find((s) => /postgres/i.test(s.name));
  const neo = status?.services.find((s) => /neo4j/i.test(s.name));
  const cells: Array<[string, string | number | undefined]> = [
    ['drugs in PostgreSQL', pg?.detail?.drugs],
    ['synthetic patients', pg?.detail?.patients],
    ['prescriptions', pg?.detail?.prescriptions],
    ['drug nodes in Neo4j', neo?.detail?.drugNodes ?? neo?.detail?.drugs],
    ['documented interactions in Neo4j', neo?.detail?.interactionEdges ?? neo?.detail?.interactions],
    ['enzymes in the graph', neo?.detail?.enzymes],
  ];
  const shown = cells.filter(([, v]) => v != null);
  return (
    <section className="numbers app-container" aria-labelledby="num-h">
      <h2 id="num-h" className="sr-only">Live numbers</h2>
      {shown.length > 0 ? (
        <>
          <ul className="numbers-grid">
            {shown.map(([label, v]) => (
              <li key={label}><strong className="tabular">{v}</strong><span>{label}</span></li>
            ))}
          </ul>
          <p className="small muted">
            Live from the databases{status ? `, ${new Date(status.checkedAt).toLocaleTimeString()}` : ''}. A curated demo subset, not the full dataset.
          </p>
        </>
      ) : (
        <p className="small muted">
          {loading ? 'Reading live counts from the databases.' : error ? 'The live counts are unavailable right now, so none are shown. Open the status page to see why.' : 'No counts reported by this server.'}
        </p>
      )}
    </section>
  );
}
