import React from 'react';

/** Three nodes and a dashed link: two drugs that only meet through a third. */
export default function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M5.5 18 12 6.5" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" />
      <path d="M12 6.5 18.5 18" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" />
      <path d="M5.5 18h13" stroke="#b49cff" strokeWidth="1.6" strokeDasharray="2.2 2.6" strokeLinecap="round" />
      <circle cx="5.5" cy="18" r="3.2" fill="#e8edf2" />
      <circle cx="18.5" cy="18" r="3.2" fill="#e8edf2" />
      <circle cx="12" cy="6.5" r="3.2" fill="#162231" stroke="#e8edf2" strokeWidth="1.8" />
    </svg>
  );
}
