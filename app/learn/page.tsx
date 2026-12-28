import Link from 'next/link';
import TwoEngines from '@/components/landing/TwoEngines';
import { GLOSSARY } from '@/lib/ui/glossary';
import NormalizeDemo from '@/components/landing/NormalizeDemo';

export const metadata = { title: 'How it works: RxGraph' };

const DEMOS: Array<{ tab: string; title: string; line: string }> = [
  { tab: 'constraints', title: 'Constraints', line: 'Try to delete a drug in use. The database says no.' },
  { tab: 'triggers', title: 'Triggers', line: 'Fire a BEFORE and an AFTER trigger and watch the audit.' },
  { tab: 'procedures', title: 'Stored procedure', line: 'Screen a patient inside PostgreSQL, in one call.' },
  { tab: 'queries', title: 'Advanced SQL', line: 'A CTE, a window function, a self-join and a subquery.' },
  { tab: 'roles', title: 'Roles and grants', line: 'CREATE USER, GRANT, then read pg_roles live.' },
  { tab: 'graph', title: 'Graph edits', line: 'Create, update and delete an interaction in Neo4j.' },
  { tab: 'ddl', title: 'Schema', line: 'Show the CREATE TABLE of any table.' },
];

export default function LearnPage() {
  return (
    <div className="learn">
      <div className="app-container page">
        <div className="page-head">
          <div>
            <h1>How it works</h1>
            <p>Four ideas, each one you can touch.</p>
          </div>
        </div>
      </div>

      <section className="app-container learn-block" aria-labelledby="words-h">
        <h2 id="words-h">Three words, in plain language</h2>
        <dl className="gloss">
          {GLOSSARY.map((g) => (
            <div key={g.term} className="tile gloss-item">
              <dt>{g.term}</dt>
              <dd>{g.plain}</dd>
            </div>
          ))}
        </dl>
      </section>

      <TwoEngines />

      <section className="app-container learn-block" aria-labelledby="norm-h">
        <h2 id="norm-h">Why the data is split into tables</h2>
        <NormalizeDemo />
      </section>

      <section className="app-container learn-block" aria-labelledby="rules-h">
        <h2 id="rules-h">Rules the database enforces</h2>
        <p className="small muted">Each tile opens a live demo in DBMS Studio. Sign in as a doctor or admin first.</p>
        <ul className="demo-tiles">
          {DEMOS.map((d) => (
            <li key={d.tab}>
              <Link href={`/dbms-studio#${d.tab}`} className="demo-tile no-underline">
                <strong>{d.title}</strong>
                <span>{d.line}</span>
                <span className="demo-run">Run it</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="app-container learn-block" aria-labelledby="rbac-h">
        <h2 id="rbac-h">Who can do what</h2>
        <table className="table rbac">
          <thead><tr><th /><th>Doctor</th><th>Admin</th></tr></thead>
          <tbody>
            <tr><th scope="row">Patients and prescriptions</th><td>Read and write</td><td>Read and write, and delete rows</td></tr>
            <tr><th scope="row">Screening findings</th><td>Read only</td><td>Read only</td></tr>
            <tr><th scope="row">User accounts</th><td>No access</td><td>Create and remove</td></tr>
          </tbody>
        </table>
        <p className="small muted">Enforced by PostgreSQL GRANTs, so it holds even if the app has a bug. The demo admin can look but not change users.</p>
        <p><Link href="/guides" className="small">Viva demo guides</Link></p>
      </section>
    </div>
  );
}
