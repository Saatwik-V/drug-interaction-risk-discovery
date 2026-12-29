'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import './site.css';
import ListGraph, { type GraphEdge } from './ListGraph';
import NormalizeDemo from '@/components/landing/NormalizeDemo';
import LiveNumbers from '@/components/landing/LiveNumbers';
import SeePatientButton from '@/components/landing/SeePatientButton';
import { buildData, findChains, isSignificant, recordsAmong, searchDrugs, titleCase, type Chain, type DrugData, type Severity } from './engine';
import { useStages, type StageDef } from './useStages';
import { STORY_DRUGS, STORY_PATIENT } from '@/lib/demo/story-regimen';
import { dotFor, useSystemStatus } from '@/lib/ui/use-status';

const STAGES: StageDef[] = [
  { id: 'gap', label: 'The gap' },
  { id: 'chain', label: 'Follow a chain' },
  { id: 'yours', label: 'Your list' },
  { id: 'data', label: 'The data' },
  { id: 'app', label: 'The live app' },
  { id: 'proof', label: 'Proof' },
];

interface Props {
  checks: number;
  suites: number;
  recordedOn: string;
}

const SEV_WORD: Record<Severity, string> = { Major: 'Major', Moderate: 'Moderate', Minor: 'Minor', Unknown: 'Unrated' };
const SevPill = ({ s }: { s: Severity }) => <span className={`sev-pill sev-sm sev-${s.toLowerCase()}`}>{SEV_WORD[s]}</span>;

function useDrugData(): { data: DrugData | null; error: string | null } {
  const [data, setData] = useState<DrugData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([fetch('/ddinter/drugs.json').then((r) => r.json()), fetch('/ddinter/pairs.json').then((r) => r.json())])
      .then(([drugs, pairs]) => { if (live) setData(buildData(drugs, pairs)); })
      .catch(() => { if (live) setError('The drug data did not load. Reload the page to try again.'); });
    return () => { live = false; };
  }, []);
  return { data, error };
}

export default function Site({ checks, suites, recordedOn }: Props) {
  const { index, stage, show, go, prev, next } = useStages(STAGES);
  const { data, error } = useDrugData();
  const story = useMemo(() => (data ? STORY_DRUGS.map((n) => data.byName.get(n)!).filter(Boolean) : []), [data]);

  return (
    <div className="site" data-stage={stage.id}>
      <nav className="st-tabs" aria-label="Sections">
        {STAGES.map((s, i) => (
          <a key={s.id} href={`#${s.id}`} className={`st-tab${i === index ? ' active' : ''}`} aria-current={i === index ? 'page' : undefined}
            onClick={(e) => { e.preventDefault(); show(s.id); }}>{s.label}</a>
        ))}
      </nav>

      <div className="st-body app-container">
        {error && <p className="alert alert-error" role="alert">{error}</p>}
        {!data && !error && <p className="muted" role="status">Loading 343 drugs and 20,217 records.</p>}
        {data && story.length === STORY_DRUGS.length && (
          <>
            {stage.id === 'gap' && <Gap data={data} story={story.map((d) => d.id)} />}
            {stage.id === 'chain' && <Chains data={data} story={story.map((d) => d.id)} />}
            {stage.id === 'yours' && <Yours data={data} />}
            {stage.id === 'data' && <DataStage data={data} />}
          </>
        )}
        {stage.id === 'app' && <LiveApp />}
        {stage.id === 'proof' && <ProofStage checks={checks} suites={suites} recordedOn={recordedOn} />}
      </div>

      <div className="st-pager">
        <button type="button" className="btn btn-secondary" onClick={() => go(-1)} disabled={!prev}>{prev ? prev.label : 'Back'}</button>
        <div className="st-count" aria-live="polite">
          <span className="st-dots" aria-hidden="true">{STAGES.map((s, i) => <i key={s.id} className={i === index ? 'on' : ''} />)}</span>
          <span>{index + 1} of {STAGES.length}</span>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => go(1)} disabled={!next}>{next ? `Next: ${next.label}` : 'The end'}</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------------------ 1 */
function Gap({ data, story }: { data: DrugData; story: number[] }) {
  const [mode, setMode] = useState<'pairs' | 'graph'>('pairs');
  const [at, setAt] = useState(0);
  const records = useMemo(() => recordsAmong(data, story), [data, story]);
  const chains = useMemo(() => findChains(data, story, 3), [data, story]);
  const noRecordPairs = useMemo(() => {
    const seen = new Set<string>();
    for (const c of chains) { const a = c.path[0]!; const b = c.path[c.path.length - 1]!; if (!data.pair.has(`${Math.min(a, b)}-${Math.max(a, b)}`)) seen.add(`${a}-${b}`); }
    return seen.size;
  }, [chains, data]);
  const chain = chains[at % Math.max(1, chains.length)];
  const nodes = story.map((id) => ({ id, name: data.byId.get(id)!.name }));
  const edges: GraphEdge[] = records.map((r) => ({ a: r.a, b: r.b, severity: r.severity }));
  const ends = chain ? [chain.path[0]!, chain.path[chain.path.length - 1]!] as [number, number] : undefined;
  return (
    <section aria-labelledby="gap-h">
      <h1 id="gap-h" className="st-h">Two drugs with no record can still collide.</h1>
      <p className="st-lead">
        {STORY_PATIENT} is a synthetic patient who takes six medicines. A pair lookup checks each pair on its own. A graph search follows
        records through the other drugs she takes, and finds what no single record says.
      </p>
      <div className="st-split">
        <div className="st-card st-graph">
          <ListGraph
            nodes={nodes}
            edges={mode === 'pairs' ? edges : edges.filter((e) => isSignificant(e.severity))}
            focus={mode === 'graph' && chain ? chain.path : undefined}
            gap={mode === 'graph' ? ends : undefined}
            label={mode === 'pairs' ? `Six medicines and the ${records.length} records among them` : `A chain of ${chain?.hops ?? 0} records between two medicines that have no record of their own`}
          />
          <p className="st-legend"><span className="lg-major">Major</span><span className="lg-moderate">Moderate</span><span className="lg-minor">Minor</span><span className="lg-unknown">Unrated</span><span className="lg-gap-key">No record</span></p>
        </div>
        <div className="st-card">
          <div className="seg" role="group" aria-label="Search type">
            <button type="button" className={`seg-btn${mode === 'pairs' ? ' on' : ''}`} aria-pressed={mode === 'pairs'} onClick={() => setMode('pairs')}>Pair lookup</button>
            <button type="button" className={`seg-btn${mode === 'graph' ? ' on' : ''}`} aria-pressed={mode === 'graph'} onClick={() => setMode('graph')}>Graph search</button>
          </div>
          {mode === 'pairs' ? (
            <>
              <p className="st-big"><strong className="tabular">{records.length}</strong> records</p>
              <p>Every pair among her six medicines, looked up one by one. Some are Major or Moderate, some are unrated. Two of her drugs, hydrochlorothiazide and losartan, have no record at all, so the lookup reports nothing about them.</p>
              <button type="button" className="btn btn-primary" onClick={() => setMode('graph')}>Now search the graph</button>
            </>
          ) : (
            <>
              <p className="st-big"><strong className="tabular">{chains.length}</strong> chains, through other drugs</p>
              <p>{noRecordPairs} of her pairs have no Major or Moderate record of their own, but are linked by a chain of two or three that do.</p>
              {chain && (
                <div className="st-chain" aria-live="polite">
                  <p className="st-chain-title">Chain {(at % chains.length) + 1} of {chains.length}</p>
                  <ChainLine data={data} chain={chain} />
                </div>
              )}
              <div className="st-row">
                <button type="button" className="btn btn-secondary" onClick={() => setAt((at + chains.length - 1) % chains.length)}>Previous chain</button>
                <button type="button" className="btn btn-primary" onClick={() => setAt((at + 1) % chains.length)}>Next chain</button>
              </div>
            </>
          )}
        </div>
      </div>
      <p className="st-note">Computed in your browser from the real DDInter records the live app uses. A chain is a lead for a clinician to review, not a diagnosis. Synthetic patient, not medical advice.</p>
    </section>
  );
}

function ChainLine({ data, chain }: { data: DrugData; chain: Chain }) {
  return (
    <ol className="chain-line">
      {chain.path.map((id, i) => (
        <li key={id}>
          <span className="chain-drug">{titleCase(data.byId.get(id)!.name)}</span>
          {i < chain.edges.length && <SevPill s={chain.edges[i]!} />}
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------------------------------------------------------------------------------------ 2 */
function Chains({ data, story }: { data: DrugData; story: number[] }) {
  const hctz = data.byName.get('hydrochlorothiazide')!.id;
  const losartan = data.byName.get('losartan')!.id;
  const [a, setA] = useState(hctz);
  const [b, setB] = useState(losartan);
  const [hops, setHops] = useState<2 | 3>(3);
  const [pick, setPick] = useState(0);
  const direct = a !== b ? data.pair.get(`${Math.min(a, b)}-${Math.max(a, b)}`) : undefined;
  const chains = useMemo(() => (a === b ? [] : findChains(data, story, hops, [a, b])), [data, story, a, b, hops]);
  const chain = chains[pick % Math.max(1, chains.length)];
  const nodes = story.map((id) => ({ id, name: data.byId.get(id)!.name }));
  const edges = recordsAmong(data, story).filter((r) => isSignificant(r.severity)).map((r) => ({ a: r.a, b: r.b, severity: r.severity }));
  const onNode = (id: number) => { if (id === a) return; setB(id === b ? a : id); setPick(0); };
  return (
    <section aria-labelledby="chain-h">
      <h1 id="chain-h" className="st-h">Pick two of her medicines and follow the chain.</h1>
      <p className="st-lead">Click a drug in the picture to make it the second end. Then limit how far the search may go.</p>
      <div className="st-split">
        <div className="st-card st-graph">
          <ListGraph nodes={nodes} edges={edges} focus={chain ? chain.path : [a, b]} gap={!direct || !isSignificant(direct) ? [a, b] : undefined} onNode={onNode} selected={b} label="Her six medicines, with the Major and Moderate records between them" />
          <p className="st-legend"><span className="lg-major">Major</span><span className="lg-moderate">Moderate</span><span className="lg-gap-key">No Major or Moderate record</span></p>
        </div>
        <div className="st-card">
          <div className="st-selects">
            <label>From
              <select value={a} onChange={(e) => { setA(+e.target.value); setPick(0); }}>
                {story.map((id) => <option key={id} value={id}>{titleCase(data.byId.get(id)!.name)}</option>)}
              </select>
            </label>
            <label>To
              <select value={b} onChange={(e) => { setB(+e.target.value); setPick(0); }}>
                {story.map((id) => <option key={id} value={id}>{titleCase(data.byId.get(id)!.name)}</option>)}
              </select>
            </label>
          </div>
          <p className="st-direct" aria-live="polite">
            {a === b ? 'Pick two different drugs.' : direct ? <>The pair lookup finds one record: <SevPill s={direct} />{isSignificant(direct) ? ' Chains are only searched between drugs with no Major or Moderate record.' : ''}</> : <>The pair lookup finds <strong>no record</strong>.</>}
          </p>
          <div className="seg" role="group" aria-label="How far the search may go">
            <button type="button" className={`seg-btn${hops === 2 ? ' on' : ''}`} aria-pressed={hops === 2} onClick={() => { setHops(2); setPick(0); }}>1 bridge drug</button>
            <button type="button" className={`seg-btn${hops === 3 ? ' on' : ''}`} aria-pressed={hops === 3} onClick={() => { setHops(3); setPick(0); }}>Up to 2 bridge drugs</button>
          </div>
          <p className="st-big"><strong className="tabular">{chains.length}</strong> {chains.length === 1 ? 'chain' : 'chains'}</p>
          {chains.length === 0 && a !== b && <p className="muted">{isSignificant(direct) ? 'These two already have a Major or Moderate record, so no chain is needed.' : 'No chain of Major or Moderate records links these two through her other medicines.'}</p>}
          <ul className="chain-list">
            {chains.slice(0, 6).map((c, i) => (
              <li key={c.path.join('-')}>
                <button type="button" className={`chain-btn${i === pick % chains.length ? ' on' : ''}`} onClick={() => setPick(i)} aria-pressed={i === pick % chains.length}>
                  <ChainLine data={data} chain={c} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------------------ 3 */
const PRESETS: Array<{ label: string; names: string[] }> = [
  { label: 'Her six', names: [...STORY_DRUGS] },
  { label: 'Heart and blood thinner', names: ['warfarin', 'amiodarone', 'simvastatin', 'aspirin', 'metoprolol'] },
  { label: 'Pain and mood', names: ['ibuprofen', 'tramadol', 'sertraline', 'warfarin', 'omeprazole'] },
];

function Yours({ data }: { data: DrugData }) {
  const [ids, setIds] = useState<number[]>(() => STORY_DRUGS.map((n) => data.byName.get(n)!.id));
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<number | null>(null);
  const [pick, setPick] = useState(0);
  const hits = useMemo(() => searchDrugs(data, q, 6, ids), [data, q, ids]);
  const records = useMemo(() => recordsAmong(data, ids), [data, ids]);
  const chains = useMemo(() => findChains(data, ids, 3), [data, ids]);
  const significant = records.filter((r) => isSignificant(r.severity)).length;
  const add = (id: number) => { if (ids.length < 10 && !ids.includes(id)) { setIds([...ids, id]); setQ(''); setPick(0); } };
  const remove = (id: number) => { setIds(ids.filter((x) => x !== id)); setPick(0); };
  const preset = (names: string[]) => { setIds(names.map((n) => data.byName.get(n)?.id).filter((x): x is number => x != null)); setPick(0); setSel(null); };
  const chain = chains[pick % Math.max(1, chains.length)];
  const nodes = ids.map((id) => ({ id, name: data.byId.get(id)!.name }));
  const edges: GraphEdge[] = records.filter((r) => isSignificant(r.severity)).map((r) => ({ a: r.a, b: r.b, severity: r.severity }));
  const touching = sel != null ? records.filter((r) => r.a === sel || r.b === sel) : [];
  return (
    <section aria-labelledby="yours-h">
      <h1 id="yours-h" className="st-h">Try your own medicine list.</h1>
      <p className="st-lead">Add up to ten drugs from the 343 in the demo data. The count of records, and of chains the pair lookup cannot see, updates as you type.</p>
      <div className="st-split">
        <div className="st-card">
          <div className="st-presets" role="group" aria-label="Example lists">
            {PRESETS.map((p) => <button key={p.label} type="button" className="chip" onClick={() => preset(p.names)}>{p.label}</button>)}
            <button type="button" className="chip" onClick={() => { setIds([]); setSel(null); }}>Clear</button>
          </div>
          <label className="st-search">Add a drug
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Try warfarin, or acetylsalicylic" autoComplete="off" disabled={ids.length >= 10} />
          </label>
          {hits.length > 0 && (
            <ul className="st-hits" aria-label="Matching drugs">
              {hits.map((d) => <li key={d.id}><button type="button" onClick={() => add(d.id)}>{titleCase(d.name)} <span className="muted small">{d.class}</span></button></li>)}
            </ul>
          )}
          {q && hits.length === 0 && <p className="muted small">No drug in the demo data matches that.</p>}
          <ul className="st-list" aria-label="Your list">
            {ids.map((id) => (
              <li key={id}><span>{titleCase(data.byId.get(id)!.name)}</span><button type="button" aria-label={`Remove ${data.byId.get(id)!.name}`} onClick={() => remove(id)}>&times;</button></li>
            ))}
            {ids.length === 0 && <li className="muted">Nothing yet. Add a drug, or pick an example.</li>}
          </ul>
          {ids.length >= 10 && <p className="muted small">That is the limit of ten.</p>}
        </div>
        <div className="st-card st-graph">
          {ids.length >= 2 ? (
            <ListGraph nodes={nodes} edges={edges} focus={chain ? chain.path : undefined} onNode={(id) => setSel(sel === id ? null : id)} selected={sel} label={`${ids.length} medicines and the Major and Moderate records between them`} size={420} />
          ) : <p className="muted">Add two or more drugs to draw them.</p>}
          <div className="st-stats">
            <p><strong className="tabular">{records.length}</strong><span>records among them ({significant} Major or Moderate)</span></p>
            <p><strong className="tabular">{chains.length}</strong><span>chains a pair lookup cannot see</span></p>
          </div>
        </div>
      </div>
      {sel != null && (
        <div className="st-card st-wide" aria-live="polite">
          <h2 className="st-h2">{titleCase(data.byId.get(sel)!.name)}</h2>
          {touching.length === 0 ? <p className="muted">No record with any other drug on this list.</p> : (
            <ul className="rec-list">{touching.map((r) => <li key={`${r.a}-${r.b}`}>{titleCase(data.byId.get(r.a === sel ? r.b : r.a)!.name)} <SevPill s={r.severity} /></li>)}</ul>
          )}
        </div>
      )}
      {chains.length > 0 && (
        <div className="st-card st-wide">
          <h2 className="st-h2">Chains (most serious first)</h2>
          <ul className="chain-list">
            {chains.slice(0, 8).map((c, i) => (
              <li key={c.path.join('-')}>
                <button type="button" className={`chain-btn${i === pick % chains.length ? ' on' : ''}`} onClick={() => setPick(i)} aria-pressed={i === pick % chains.length}><ChainLine data={data} chain={c} /></button>
              </li>
            ))}
          </ul>
          {chains.length > 8 && <p className="muted small">{chains.length - 8} more not shown.</p>}
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------------------ 4 */
function DataStage({ data }: { data: DrugData }) {
  const [q, setQ] = useState('Acetylsalicylic acid');
  const renamed = useMemo(() => data.drugs.filter((d) => d.name.toLowerCase() !== d.ddinterName.toLowerCase()), [data]);
  const found = q.trim() ? data.byName.get(q.trim().toLowerCase()) : undefined;
  return (
    <section aria-labelledby="data-h">
      <h1 id="data-h" className="st-h">Where the records came from.</h1>
      <p className="st-lead">The interaction records are DDInter, a public database. A Python pipeline cleaned them into one canonical list before any query ran.</p>
      <div className="st-funnel" role="img" aria-label="419 thousand raw records became 219,040 canonical drug pairs across 1,968 drugs, and the live demo serves a subset of 343 drugs and 20,217 pairs">
        <div><strong className="tabular">419K</strong><span>raw records</span></div>
        <i aria-hidden="true" />
        <div><strong className="tabular">219,040</strong><span>canonical pairs, 1,968 drugs, 0 rule violations</span></div>
        <i aria-hidden="true" />
        <div><strong className="tabular">{data.pairCount.toLocaleString('en-US')}</strong><span>pairs among {data.drugs.length} drugs in the live demo</span></div>
      </div>
      <div className="st-split">
        <div className="st-card">
          <h2 className="st-h2">One drug, many names</h2>
          <p>DDInter and a prescription do not always use the same name. Type either one.</p>
          <label className="st-search">Drug name
            <input type="text" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" list="renamed" />
          </label>
          <datalist id="renamed">{renamed.slice(0, 20).map((d) => <option key={d.id} value={d.ddinterName} />)}</datalist>
          <p className="st-direct" aria-live="polite">
            {found ? <>Stored once, as <strong>{titleCase(found.name)}</strong> ({found.class}). {found.name.toLowerCase() !== found.ddinterName.toLowerCase() && <>DDInter calls it {found.ddinterName}.</>}</> : 'No drug in the demo data has that name. Names are matched exactly, so a typo finds nothing rather than the wrong drug.'}
          </p>
          <p className="muted small">{renamed.length} of the {data.drugs.length} drugs are stored under a different name from the one DDInter uses.</p>
        </div>
        <div className="st-card">
          <h2 className="st-h2">Store each fact once</h2>
          <NormalizeDemo />
        </div>
      </div>
      <p className="st-note">DDInter is licensed CC BY-NC-SA 4.0, so this is a non-commercial educational prototype. Records are documented interactions, not a clinical decision tool.</p>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------------------ 5 */
function LiveApp() {
  const { status, error, loading } = useSystemStatus();
  return (
    <section aria-labelledby="app-h">
      <h1 id="app-h" className="st-h">The same search, running for real.</h1>
      <p className="st-lead">Everything so far ran in your browser. The app behind it keeps patients in PostgreSQL, runs the chain search in Neo4j, and puts a login and a role in front of both.</p>
      <ol className="st-arch" aria-label="How the app is built">
        <li><strong>Doctor&rsquo;s browser</strong><span>Next.js on Vercel</span></li>
        <li><strong>Sign-in</strong><span>bcrypt, JWT in an HttpOnly cookie, roles</span></li>
        <li><strong>PostgreSQL</strong><span>Neon: patients, prescriptions, pairs</span></li>
        <li><strong>Neo4j</strong><span>Aura: interaction edges, chain search</span></li>
        <li><strong>Review</strong><span>a lead for a clinician, never a diagnosis</span></li>
      </ol>
      <div className="st-split">
        <div className="st-card">
          <h2 className="st-h2">Services, as they answer now</h2>
          <ul className="svc-list" aria-label="Live service status">
            {(status?.services ?? []).map((s) => (
              <li key={s.name}><span className={`sdot sdot-${dotFor(s.state)}`} aria-hidden="true" /><span>{s.name}</span><span className="muted small">{s.state}{s.latencyMs != null ? `, ${s.latencyMs} ms` : ''}</span></li>
            ))}
            {!status && <li className="muted small">{loading ? 'Asking the status endpoint.' : error ?? 'The status endpoint did not answer.'}</li>}
          </ul>
          <LiveNumbers />
        </div>
        <div className="st-card">
          <h2 className="st-h2">See it as a doctor</h2>
          <p>One click signs in as a demo doctor and opens {STORY_PATIENT}&rsquo;s screening, with the chain between hydrochlorothiazide and losartan highlighted. The data is synthetic, and the demo caps what a visitor can add.</p>
          <div className="st-row"><SeePatientButton /><Link className="btn btn-secondary" href="/login">All demo logins</Link></div>
          <p className="muted small">An administrator account exists but is never offered. Anything that changes the database structure stays admin-only.</p>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------------------ 6 */
function ProofStage({ checks, suites, recordedOn }: Props) {
  return (
    <section aria-labelledby="proof-h">
      <h1 id="proof-h" className="st-h">What is checked, and what is not.</h1>
      <div className="st-stats st-stats-row">
        <p><strong className="tabular">{checks}</strong><span>automated checks in {suites} suites, recorded {recordedOn}. A record of a past run, not a live one.</span></p>
        <p><strong className="tabular">20,217</strong><span>pairs among 343 drugs in the live demo, from DDInter</span></p>
        <p><strong className="tabular">0</strong><span>rule violations across the 219,040 cleaned pairs</span></p>
      </div>
      <div className="st-split">
        <div className="st-card">
          <h2 className="st-h2">Honest limits</h2>
          <ul className="st-bullets">
            <li>An academic prototype with synthetic patients. It is not medical advice and not a clinical tool.</li>
            <li>A chain is a lead for review. It says two drugs are linked through records, not that harm will happen.</li>
            <li>The pages before this one search a copy of the data in your browser. The live app runs the same rule in Neo4j, and CI checks the Cypher against a real Neo4j container.</li>
            <li>Severity labels come from DDInter and are only as good as that source.</li>
          </ul>
        </div>
        <div className="st-card">
          <h2 className="st-h2">Go deeper</h2>
          <nav className="deeper-list" aria-label="Go deeper">
            <Link href="/learn"><strong>How it works</strong><span>Why PostgreSQL and Neo4j, with the two queries side by side</span></Link>
            <Link href="/system"><strong>Under the hood</strong><span>Architecture, commit, and a real request traced end to end</span></Link>
            <Link href="/dbms-studio"><strong>Database lab</strong><span>Constraints, triggers, the stored procedure and grants. Needs sign-in</span></Link>
            <a href="https://github.com/Saatwik-V/drug-interaction-risk-discovery"><strong>Source code</strong><span>MIT licence, with the data notices</span></a>
          </nav>
        </div>
      </div>
    </section>
  );
}
