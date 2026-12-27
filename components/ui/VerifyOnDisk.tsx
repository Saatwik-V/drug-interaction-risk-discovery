'use client';

import React, { useState } from 'react';
import { RefreshCw, Copy, Check } from 'lucide-react';
import { errorMessage } from '@/lib/ui/error-message';

interface VerifyOnDiskProps {
  /** The exact query to paste into pgAdmin 4 / Neo4j Browser. */
  query: string;
  language?: 'sql' | 'cypher';
  /** One-line plain-English statement of what the examiner should see. */
  expected: string;
  /** Re-runs the same read-only check live, from this app, against the real database. */
  onReRead?: () => Promise<string>;
}

/**
 * Pairs every demo with the exact verification command for pgAdmin 4 / Neo4j Browser, plus an
 * optional live "Re-read from database" button, so "it worked" is never just this app's own claim.
 */
export default function VerifyOnDisk({ query, language = 'sql', expected, onReRead }: VerifyOnDiskProps) {
  const [copied, setCopied] = useState(false);
  const [rereading, setRereading] = useState(false);
  const [rereadResult, setRereadResult] = useState<string | null>(null);

  const handleCopy = () => {
    navigator.clipboard?.writeText(query);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleReRead = async () => {
    if (!onReRead) return;
    setRereading(true);
    try {
      setRereadResult(await onReRead());
    } catch (err) {
      setRereadResult(`Re-read failed: ${errorMessage(err) || 'unknown error'}`);
    } finally {
      setRereading(false);
    }
  };

  return (
    <div className="verify" data-testid="verify-on-disk">
      <div className="verify-title">Verify on disk in {language === 'cypher' ? 'Neo4j Browser' : 'pgAdmin 4'}</div>
      <div className="code-block">
        <code>{query}</code>
        <button type="button" onClick={handleCopy} className="code-copy" aria-label="Copy query">
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p className="verify-expected">
        Expected: <span>{expected}</span>
      </p>
      {onReRead && (
        <div className="verify-reread">
          <button type="button" onClick={handleReRead} disabled={rereading} className="btn btn-secondary btn-sm">
            <RefreshCw size={13} className={rereading ? 'spin-icon' : undefined} />
            {rereading ? 'Re-reading' : 'Re-read from database'}
          </button>
          {rereadResult && <div className="code-block code-result">{rereadResult}</div>}
        </div>
      )}
    </div>
  );
}
