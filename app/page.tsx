import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifySessionToken, SESSION_COOKIE_NAME } from '@/lib/auth/jwt';
import HeroNetwork from '@/components/landing/HeroNetwork';

export const dynamic = 'force-dynamic';

const FEATURES = [
  {
    title: 'Two databases, each doing what it is best at',
    body: 'PostgreSQL keeps patients, prescriptions and the audit trail under strict constraints. Neo4j keeps the interaction network and walks it to find chains of up to three hops.',
  },
  {
    title: 'Direct vs. candidate, never blurred',
    body: 'A documented interaction and a multi-hop candidate pathway look different on screen and read differently in the report. Candidates are hypotheses for a clinician, not facts.',
  },
  {
    title: 'Security enforced by the database',
    body: 'Doctors cannot UPDATE or DELETE a finding. That rule is a PostgreSQL GRANT, so it holds even if the application code has a bug.',
  },
  {
    title: 'A lab you can poke at',
    body: 'DBMS Studio runs constraints, triggers, a stored procedure, recursive queries and GRANTs live, and shows how to verify each one in pgAdmin and Neo4j Browser.',
  },
];

const STEPS = [
  { n: '01', title: 'Read the regimen', body: 'The active prescriptions of one patient come from PostgreSQL.' },
  { n: '02', title: 'Check every pair', body: 'A relational join finds the pairs that have a documented interaction.' },
  { n: '03', title: 'Walk the graph', body: 'A bounded Cypher traversal looks for chains of 2 and 3 hops between the patient\u2019s drugs.' },
  { n: '04', title: 'Explain and record', body: 'Each result is explained in plain words and stored as an immutable finding.' },
];

export default async function HomePage() {
  const sessionCookie = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const session = sessionCookie ? await verifySessionToken(sessionCookie) : null;
  if (session) redirect('/dashboard');

  return (
    <div className="landing">
      <section className="landing-hero app-container">
        <div className="landing-hero-copy">
          <span className="eyebrow">
            <span className="eyebrow-dot" /> PES University &middot; DBMS Level 3 project
          </span>
          <h1 className="landing-title">
            Find the drug interaction that a pairwise lookup <span className="grad-text">cannot see.</span>
          </h1>
          <p className="landing-lede">
            Warfarin and simvastatin have no documented interaction with each other. Both interact with
            amiodarone. RxGraph combines a relational ledger (PostgreSQL) with an interaction graph (Neo4j)
            to surface exactly these chains for a patient&rsquo;s medication list, with the evidence behind each link.
          </p>
          <div className="landing-cta">
            <Link href="/login" className="btn btn-primary btn-lg">
              Sign in to the console
            </Link>
            <a href="#how-it-works" className="btn btn-secondary btn-lg">
              How it works
            </a>
          </div>
          <p className="landing-note">
            Educational prototype. Candidate pathways are hypotheses for review, not clinical advice.
          </p>
        </div>
        <div className="landing-hero-art">
          <HeroNetwork />
          <p className="hero-legend">
            <span><i className="lg lg-major" /> Major</span>
            <span><i className="lg lg-moderate" /> Moderate</span>
            <span><i className="lg lg-path" /> multi-hop chain</span>
            <span className="hero-legend-src">The 10-drug demo graph loaded by database/neo4j/02_import.cypher</span>
          </p>
        </div>
      </section>

      <section className="app-container landing-stats" aria-label="Dataset facts">
        <div className="stat-tile"><strong className="mono">219,040</strong><span>canonical drug pairs</span></div>
        <div className="stat-tile"><strong className="mono">1,968</strong><span>drugs reconciled</span></div>
        <div className="stat-tile"><strong className="mono">10</strong><span>BCNF / 4NF tables</span></div>
        <div className="stat-tile"><strong className="mono">3</strong><span>max hops searched</span></div>
        <p className="landing-stats-src">
          Counts come from the Phase 1 data pipeline run recorded in docs/reviews/PHASE1_AGENT_AUDIT.md
          (about 419 thousand raw DDInter and MecDDI records). The running demo uses the small seeded graph above.
        </p>
      </section>

      <section id="how-it-works" className="app-container landing-section">
        <h2 className="section-title">How a screening works</h2>
        <ol className="steps">
          {STEPS.map((s) => (
            <li key={s.n} className="step-card">
              <span className="step-n mono">{s.n}</span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="app-container landing-section">
        <h2 className="section-title">What is inside</h2>
        <div className="feature-grid">
          {FEATURES.map((f) => (
            <article key={f.title} className="feature-card">
              <h3>{f.title}</h3>
              <p>{f.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="app-container landing-section landing-final">
        <h2 className="section-title">Ready to look at a patient?</h2>
        <Link href="/login" className="btn btn-primary btn-lg">Sign in</Link>
      </section>
    </div>
  );
}
