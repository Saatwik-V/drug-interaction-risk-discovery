import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifySessionToken, SESSION_COOKIE_NAME } from '@/lib/auth/jwt';
import HeroClient from '@/components/landing/HeroClient';
import PathChooser from '@/components/landing/PathChooser';
import LiveNumbers from '@/components/landing/LiveNumbers';
import TwoEngines from '@/components/landing/TwoEngines';
import StartTourButton from '@/components/landing/StartTourButton';

export const dynamic = 'force-dynamic';

const FLOW = [
  { title: 'Read the regimen', body: 'Active prescriptions, from PostgreSQL.' },
  { title: 'Check every pair', body: 'A join finds documented pairs.' },
  { title: 'Walk the graph', body: 'Neo4j follows chains of 2 or 3 hops.' },
  { title: 'Explain and record', body: 'Plain words, labelled, saved for audit.' },
];

export default async function HomePage() {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await verifySessionToken(token) : null;
  if (session) redirect('/dashboard');

  return (
    <div className="landing">
      <section className="hero app-container">
        <div className="hero-copy">
          <h1>The interaction a pairwise lookup <em>cannot see.</em></h1>
          <p className="hero-lede">Warfarin and simvastatin never meet in a table. Amiodarone connects them.</p>
          <div className="hero-cta">
            <StartTourButton />
            <a href="#paths-h" className="btn btn-secondary btn-lg">Try the product</a>
          </div>
          <p className="hero-note">Educational prototype. Synthetic patients. Not medical advice.</p>
        </div>
        <HeroClient />
      </section>

      <PathChooser />
      <LiveNumbers />

      <section className="flow app-container" aria-labelledby="flow-h">
        <h2 id="flow-h">How a screening works</h2>
        <ol className="flow-list">
          {FLOW.map((s) => (
            <li key={s.title}>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <TwoEngines />

      <section className="app-container closing">
        <div className="panel closing-panel">
          <div>
            <h2>Is it really deployed?</h2>
            <p>Live architecture, commit and a real request trace.</p>
          </div>
          <Link href="/system" className="btn btn-primary">Open the system view</Link>
        </div>
      </section>
    </div>
  );
}
