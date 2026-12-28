'use client';

import React, { useState } from 'react';

const ROWS = [
  ['warfarin + amiodarone', 'Major', 'Pharmacokinetic'],
  ['warfarin + amiodarone', 'Major', 'Pharmacodynamic'],
  ['amiodarone + simvastatin', 'Major', 'Pharmacokinetic'],
];

/** One wide table repeats facts; separate tables state each fact once. */
export default function NormalizeDemo() {
  const [norm, setNorm] = useState(false);
  return (
    <div className="norm">
      <div className="seg" role="group" aria-label="Table design">
        <button type="button" className={`seg-btn${!norm ? ' on' : ''}`} aria-pressed={!norm} onClick={() => setNorm(false)}>One wide table</button>
        <button type="button" className={`seg-btn${norm ? ' on' : ''}`} aria-pressed={norm} onClick={() => setNorm(true)}>Normalized</button>
      </div>
      {!norm ? (
        <table className="table">
          <thead><tr><th>pair</th><th>severity</th><th>mechanism</th></tr></thead>
          <tbody>{ROWS.map((r, i) => <tr key={i}><td className={i < 2 ? 'dup' : ''}>{r[0]}</td><td className={i < 2 ? 'dup' : ''}>{r[1]}</td><td>{r[2]}</td></tr>)}</tbody>
        </table>
      ) : (
        <div className="norm-tables">
          <table className="table"><caption>ddi_pairs</caption><thead><tr><th>pair</th></tr></thead><tbody><tr><td>warfarin + amiodarone</td></tr><tr><td>amiodarone + simvastatin</td></tr></tbody></table>
          <table className="table"><caption>ddi_severities</caption><thead><tr><th>pair</th><th>severity</th></tr></thead><tbody><tr><td>warfarin + amiodarone</td><td>Major</td></tr><tr><td>amiodarone + simvastatin</td><td>Major</td></tr></tbody></table>
          <table className="table"><caption>ddi_mechanisms</caption><thead><tr><th>pair</th><th>mechanism</th></tr></thead><tbody>{ROWS.map((r, i) => <tr key={i}><td>{r[0]}</td><td>{r[2]}</td></tr>)}</tbody></table>
        </div>
      )}
      <p className="small muted">{norm ? 'Each fact is stored once. Severity and mechanism change independently (4NF).' : 'Highlighted cells repeat. Edit one and the other goes stale.'}</p>
    </div>
  );
}
