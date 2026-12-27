import Link from 'next/link';

export default function Footer() {
  return (
    <footer className="footer">
      <div className="app-container footer-grid">
        <div>
          <p>
            RxGraph is an educational database-systems prototype (PES University, DBMS Level 3). It uses synthetic patients and a curated demo subset
            of public interaction data. Candidate pathways are hypotheses for review. It is not medical advice and not a prescribing tool.
          </p>
        </div>
        <nav aria-label="Footer">
          <Link href="/status">System status</Link>
          <Link href="/system">Engineering</Link>
          <Link href="/learn">How it works</Link>
          <a href="https://github.com/Saatwik-V/drug-interaction-risk-discovery" rel="noreferrer noopener" target="_blank">Source on GitHub</a>
        </nav>
      </div>
    </footer>
  );
}
