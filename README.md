<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/banner-phone.svg">
  <img src="docs/assets/banner.svg" width="100%" alt="Drug Interactions: finds interactions that sit two or three drugs away, which pairwise checks miss">
</picture>

<p align="center">
<br>
<b>Course project</b> &nbsp;·&nbsp; PES University DBMS Experiential Learning, Level 3 &nbsp;·&nbsp; <a href="#quick-start">Quick start</a> &nbsp;·&nbsp; <a href="docs/README.md">Documentation</a>
</p>

<p align="center">
<img src="docs/assets/redesign/after-patient-desktop.jpg" width="100%" alt="A patient page: a pairwise lookup finds 12 interactions and the graph finds 25, with one chain drawn and explained in plain words">
</p>

**RxGraph** finds drug interactions that sit two or three drugs away, which pairwise checks miss. PostgreSQL holds the
patients, prescriptions, audit trail and documented pairs under strict constraints. Neo4j holds the interaction network and walks it.
Every result is shown as evidence for a clinician to review, never as a proven interaction.

## Try it in the browser

The landing page of the live demo is six screens, one at a time: the gap between a pair lookup and a graph search, following a chain between two drugs, your own medicine list, how the data was built, the live app, and the checks behind the numbers. The chain search on the first three runs **in your browser** over the real DDInter subset the app uses (343 drugs, 20,217 pairs), with the same rule as the app's Neo4j query, and a test checks its answer against the story patient's reference counts. Swipe, a sideways touchpad scroll, the arrow keys and the browser's Back button move between screens.

https://github.com/user-attachments/assets/a9e37ae5-f23a-489f-8686-87755c9b88bf

<sub>About 34 seconds, no sound, a screen recording of the landing page running a local production build: Leilani's six drugs, the graph search finding what the pair lookup cannot, a chain between hydrochlorothiazide and losartan, a preset list with one more drug added, the data funnel, and the proof screen. The live-app screen shows real service status only on the deployed site, so it is skipped here.</sub>

## Watch the walkthrough

https://github.com/user-attachments/assets/13c87f9c-25af-4561-9fc3-090134cbaf0a

<sub>About 68 seconds, no sound: the problem, the approach, how it fits together, then real screenshots of the deployed demo. Recorded before the current interface, so the screens look different.</sub>

## Live demo

**Live demo: https://rxgraph-demo.vercel.app**. The login page has a one-click chooser: four demo doctors, each with their own synthetic patients, and a read-only demo admin. The shared demo password is shown on the page by design. The first load after a quiet spell can take several seconds while the free database wakes up.

It runs on free tiers only: Next.js on Vercel (free), PostgreSQL on Neon (free), Neo4j on Aura (free), a one-command database bootstrap
(`npm run deploy:bootstrap`) and a public demo mode with data caps, a banner and a demo admin that cannot change anything (the server refuses with the SQL that would have run). The demo uses synthetic data only and is not medical advice.
The `/status` page asks the running app and both databases live and shows what is deployed. How it is built, what each free service limits, and the steps to deploy: [docs/07-deployment.md](docs/07-deployment.md).

<table>
  <tr>
    <td width="33%"><img src="docs/assets/redesign/after-dashboard-desktop.jpg" alt="Patients: where to start, hidden pathways, severity split and the drugs in the most Major findings"></td>
    <td width="33%"><img src="docs/assets/redesign/after-explore-desktop.jpg" alt="Explore: the most severe interactions around a searched drug, ranked and capped"></td>
    <td width="33%"><img src="docs/assets/redesign/after-database-lab-desktop.jpg" alt="Database lab: constraint, trigger, procedure, SQL, schema, role and graph demonstrations"></td>
  </tr>
  <tr>
    <td align="center"><sub>Patients</sub></td>
    <td align="center"><sub>Explore the graph</sub></td>
    <td align="center"><sub>Database lab</sub></td>
  </tr>
</table>

<sub>Screenshots are unedited captures of this code running locally on the seeded PostgreSQL and Neo4j demo data.</sub>

## The problem

Most interaction checkers look at two drugs at a time. But a patient on several medicines can have a risk that only shows up through a third drug.

```text
Hydrochlorothiazide ──(Moderate)── Ibuprofen ──(Moderate)── Losartan
        └──────── no direct record in the demo data ────────┘
```

Take the demo patient Leilani Okoro, on six medicines. A pairwise lookup finds 12 documented interactions. The graph finds 25 findings:
those 12 plus 13 chains that run through other drugs. One of them is hydrochlorothiazide, ibuprofen, losartan: there is no documented record for
hydrochlorothiazide with losartan, but ibuprofen has a record with each of them. A path is a candidate for review, not proof of an interaction.

## Features

- **Screens a regimen:** pick a synthetic patient and check their prescriptions for documented interactions (PostgreSQL join).
- **Follows chains:** a bounded search of 2 to 3 hops through the interaction graph (Neo4j), shown as direct pairs, then pathways through 1 and through 2 other drugs, with counts that add up.
- **Explores any drug:** search up to four drugs and see their most severe interactions first, then step outward. Results are ranked and capped per step, and the page says how many it is showing out of how many exist.
- **Lets you change the regimen:** add or remove a medicine and see which pathways appear or disappear.
- **Explains every finding:** pick a result and a side panel shows each link with its severity, mechanism category and data source, plus a query to verify it in pgAdmin or Neo4j Browser.
- **Is honest when something fails:** if Neo4j is unreachable the screen says "unknown", not "no risk".
- **Keeps roles apart:** doctors and admins see different pages, enforced in the app *and* by PostgreSQL privileges (a doctor can insert findings but not change them).
- **DBMS Studio:** run constraints (RESTRICT, CASCADE), BEFORE and AFTER triggers, a stored function, recursive CTEs, window functions, `CREATE USER`/`GRANT` and graph CRUD live, each with a "verify on disk" query.
- **Secure by default:** no secrets in git, validated configuration, validated input, login throttling, security headers.

## How it works

<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/flow-phone.svg">
  <img src="docs/assets/flow.svg" width="100%" alt="Clinician in a Next.js app, PostgreSQL for patients and prescriptions, Neo4j for interaction edges, a bounded search of 2 to 3 hops, then review">
</picture>

```mermaid
flowchart LR
  B[Browser] --> M[proxy: session, Origin, role gate]
  M --> A[API route: validate, authorise]
  A --> P[(PostgreSQL 16<br/>patients, prescriptions, pairs, audit)]
  A --> N[(Neo4j 5<br/>drug graph)]
  A -->|save assessment + findings in one transaction| P
```

PostgreSQL keeps what must stay consistent: patients, prescriptions, users and audit records. Neo4j keeps what is naturally a network: drugs and the interactions between them.
In SQL a three-step search needs repeated self-joins or a recursive query. In Neo4j it is one short pattern. More: [docs/01-overview-and-architecture.md](docs/01-overview-and-architecture.md).

## The data

| Stage | Size |
|---|---|
| Earlier course preprocessing run over the DDInter and MecDDI sources (about 419 thousand raw records; historical, not part of the demo) | 219,040 canonical interaction pairs over 1,968 drugs, 0 invariant violations ([audit report](docs/reviews/PHASE1_AGENT_AUDIT.md)) |
| Demo databases seeded by this repository | 343 drugs, 20,217 interaction pairs (a DDInter subset: 1,298 Major, 6,529 Moderate, 706 Minor, 11,684 unrated), 36 synthetic patients with 213 prescriptions; a small curated enzyme and transporter layer for hypotheses |

The preprocessing figures come from the recorded pipeline run; the raw CSVs are not in this repository (licensing), so that run was not repeated for this README.
Only the DDInter subset (CC BY-NC-SA 4.0, in its own directory with its own notice: [data/ddinter-subset/NOTICE.md](data/ddinter-subset/NOTICE.md)) is in the demo and in this repository. Nothing derived from MecDDI (all rights reserved) is committed or shown. Details, provenance and how to rebuild the subset: [docs/08-v2-data-and-api.md](docs/08-v2-data-and-api.md).

**Data attribution.** Drug-interaction data: DDInter (Xiong G, et al., *Nucleic Acids Research* 50(D1):D1200-D1207, 2022; http://ddinter.scbdd.com), licensed CC BY-NC-SA 4.0; this demo is educational and non-commercial, uses synthetic patients and is not clinical advice. The code is MIT; the data under `data/ddinter-subset/` and the seed files that embed it are CC BY-NC-SA 4.0.

## What the database design shows

- **Normal forms:** interaction data split into pairs, severities and mechanisms to remove multi-valued dependencies (4NF); the patient and drug tables are in BCNF
- **Constraints that carry rules:** each pair is stored once (`drug_a_id < drug_b_id`), hop count is limited to 1 to 3, and patient rows must be marked synthetic
- **In-database logic:** a PL/pgSQL screening function, an `AFTER INSERT` trigger that keeps summary counts correct and a `BEFORE UPDATE` trigger that stamps prescription end dates
- **Access control:** JWT sessions in HttpOnly cookies, bcrypt passwords, route protection in the Next.js proxy (`proxy.ts`), and separate PostgreSQL roles for doctors and admins

A viva lookup table (concept -> file -> where to click in DBMS Studio) is in [docs/dbms-concepts-map.md](docs/dbms-concepts-map.md).

## Quick start

You need Node.js 22, the PostgreSQL client (`psql` 15 or newer) and either Docker or PostgreSQL 16 plus Neo4j 5 installed natively.
Full step-by-step guides for **macOS (Apple Silicon)** and **Ubuntu 24.04**, with common errors: [docs/03-build-run-test.md](docs/03-build-run-test.md).

```bash
git clone https://github.com/Saatwik-V/drug-interaction-risk-discovery.git
cd drug-interaction-risk-discovery
npm ci
npm run setup:env                                  # creates .env.local with random secrets; never overwrites
docker compose --env-file .env.local up -d         # PostgreSQL 16 + Neo4j 5
npm run db:setup && npm run db:seed-users && npm run db:seed-neo4j
npm run dev                                        # http://localhost:3000
```

Sign in as `dr_sharma` (doctor) or `admin`. Their passwords are the `SEED_DOCTOR_PASSWORD` and `SEED_ADMIN_PASSWORD` lines in your private `.env.local`; nothing is written in the repository.

## How to test

```bash
make check      # secret scan, lint, types, unit tests, Python tests: no databases needed
make verify     # plus production build, integration, auth, hardening and browser tests (databases and app running)
```

Measured on Next.js 16.5.3 with PostgreSQL 16.16 and Node 22.23.5. **Neo4j was the test-only fake in these local runs**
(no Neo4j or Docker in the build sandbox); CI runs the same suites against a real `neo4j:5` container.

| Command | Covers |
|---|---|
| `npm run test:unit` | 228 passed when last run, on Node 24 (graph budgets, severity ranking, validation, UI models) |
| `npm run test:python` | the data pipeline invariants |
| `npm run test:integration`, `test:auth`, `test:hardening`, `test:hosted` | API, login and roles, PostgreSQL privileges (a doctor cannot UPDATE or DELETE findings), outages and headers |
| `npm run test:e2e`, `npm run test:demo` | browser tests at 1440 px and 390 px, and the public demo's caps, banner and throttling |
| `npm run test:bootstrap` | the deployment bootstrap against a throw-away database |
| `bash scripts/mutation-sanity.sh` | deliberately planted bugs the tests must catch ([output](docs/results/mutation-sanity.txt)) |
| `npm run lint`, `npm run typecheck`, `npm run build`, `npm run check:secrets` | pass |

Only the unit count is repeated here, because it was re-run for this README. CI runs every suite above on each push to `main`, with a real PostgreSQL 16 and a real `neo4j:5` container, and the current result is on the live `/status` page.

## Limitations (stated plainly)

- Candidate pathways are hypotheses, not clinical findings. This is a database-systems prototype on synthetic patients, not a prescribing tool.
- The demo graph is a 343-drug subset of DDInter (many pairs are unrated there, and the explorer hides unrated and Minor ones by default). The enzyme layer is a small curated set of 10 enzymes and transporters, not a pharmacology reference. No benchmark numbers are claimed.
- Login throttling is in memory (resets on restart); sessions cannot be revoked before they expire (8 hours).
- Runs on Next.js 16 and React 19. `npm audit` reports 0 vulnerabilities; the upgrade is written up in [docs/06-nextjs-16-upgrade.md](docs/06-nextjs-16-upgrade.md). Nine fetch-on-mount effects still carry a lint exception (a tracked follow-up).
- Docker Compose and macOS instructions were written but not run by the author of this branch.
- The hosted demo runs on Vercel, Neon and Aura free tiers and has been checked end to end as a doctor. Not yet confirmed: whether the daily keep-alive ping is enough to stop Aura Free pausing after 72 idle hours, the demo at real phone widths, and query timing under load; [docs/07-deployment.md](docs/07-deployment.md) lists what is unverified.
- The old demo passwords remain in git history. Do not reuse them anywhere.

## Project structure

```text
app/            pages and API route handlers (Next.js App Router)
components/     UI: risk/ (graph and explanation), landing/, ui/
lib/            config, auth, validation, security, postgres, neo4j, risk-analysis
database/       postgres/*.sql and neo4j/*.cypher (schema, triggers, roles, seeds)
scripts/        setup-env, db setup/seed, deploy/ (hosted bootstrap), secret scan, verify, screenshots, Python pipeline
tests/          unit-ts, unit (Python), integration, e2e, support/fake-neo4j (test only)
docs/           numbered guides (00-05), security, concepts map, course documents
```

<details>
<summary><b>Documents</b></summary>

<br>

| Document | What it covers |
|---|---|
| [Documentation index](docs/README.md) | where to start |
| [What changed and why](docs/02-what-changed.md) | every change with its commit |
| [Security](docs/security.md) | threat model, fixes, open items |
| [Deployment](docs/07-deployment.md) | free live demo on Vercel, Neon and Aura |
| [Interview guide](docs/05-interview-guide.md) | pitches, questions and answers |
| [ER diagram](docs/database-design/ER_Diagram_Final.pdf) | Entities and relationships |
| [Relational schema](docs/database-design/Relational_Schema_Final.pdf) | Tables, keys and constraints |
| [Graph schema](docs/database-design/GRAPH_SCHEMA.md) | The Neo4j model |
| [Normalization](docs/database-design/NORMALIZATION.md) | Dependencies through 4NF |
| [Why two databases](docs/database-design/TECHNOLOGY_JUSTIFICATION.md) | The reasoning |

</details>

## Credits

PES University DBMS Experiential Learning Level 3 course project. Data in the demo: a subset of DDInter (CC BY-NC-SA 4.0; Xiong G, et al., *Nucleic Acids Research* 50(D1):D1200-D1207, 2022). MecDDI was only used in the earlier course preprocessing work; nothing derived from it is in this repository or the demo.
The security hardening, redesign and test work is listed change by change in [docs/02-what-changed.md](docs/02-what-changed.md).

## Licence

Code: MIT, see [LICENSE](LICENSE). The DDInter subset keeps its own terms (CC BY-NC-SA 4.0, see [data/ddinter-subset/LICENSE.md](data/ddinter-subset/LICENSE.md)) and is not covered by the MIT licence.

<sub>An academic prototype on synthetic patients. It is not a clinical or prescribing tool. The MIT licence covers the code only.</sub>
