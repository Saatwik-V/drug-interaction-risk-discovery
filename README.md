<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/banner-phone.svg">
  <img src="docs/assets/banner.svg" width="100%" alt="Drug Interactions: finds interactions that sit two or three drugs away, which pairwise checks miss">
</picture>

<p align="center">
<br>
<b>Course project</b> &nbsp;·&nbsp; PES University DBMS Experiential Learning, Level 3 &nbsp;·&nbsp; <a href="#quick-start">Quick start</a> &nbsp;·&nbsp; <a href="docs/README.md">Documentation</a>
</p>

<p align="center">
<img src="docs/assets/landing-desktop.png" width="100%" alt="RxGraph landing page: an animated graph of ten drugs with the chain warfarin, amiodarone, simvastatin highlighted">
</p>

**RxGraph** finds drug interactions that sit two or three drugs away, which pairwise checks miss. PostgreSQL holds the
patients, prescriptions, audit trail and documented pairs under strict constraints. Neo4j holds the interaction network and walks it.
Every result is shown as evidence for a clinician to review, never as a proven interaction.

## Watch the walkthrough

https://github.com/user-attachments/assets/7f4a48be-d55d-4cf4-839e-3bb7b294d6f4

<sub>About 50 seconds: the problem, the approach, how it fits together, then a real run of the project's data-invariant tests (11 passed when recorded; there are now 15 Python tests).</sub>

## Live demo

**Live demo: https://rxgraph-demo.vercel.app** (sign in with the demo doctor account shown on the login page; the first load after a quiet spell can take several seconds while the free database wakes up).

It runs on free tiers only: Next.js on Vercel (free), PostgreSQL on Neon (free), Neo4j on Aura (free), a one-command database bootstrap
(`npm run deploy:bootstrap`) and a public demo mode with a shared demo doctor account, data caps and a banner. The demo uses synthetic data only and is not medical advice.
How it is built, what each free service limits, and the steps to deploy: [docs/07-deployment.md](docs/07-deployment.md).

## The problem

Most interaction checkers look at two drugs at a time. But a patient on several medicines can have a risk that only shows up through a third drug.

```text
Warfarin ──(Major)── Amiodarone ──(Major)── Simvastatin
   └──────────── no direct record in the demo data ────────────┘
```

In the demo data there are records for warfarin with amiodarone and for amiodarone with simvastatin, but none for warfarin with simvastatin.
A pairwise check says nothing. A graph search finds amiodarone sitting between them, with the severity of each link, and flags the chain
for a clinician to look at. A path is a candidate for review, not proof of an interaction.

## Features

- **Screens a regimen:** pick a synthetic patient and check their prescriptions for documented interactions (PostgreSQL join).
- **Follows chains:** a bounded search of 2 to 3 hops through the interaction graph (Neo4j).
- **Explains every finding:** pick a result and a side panel shows each link with its severity, mechanism category and data source, plus a query to verify it in pgAdmin or Neo4j Browser.
- **Is honest when something fails:** if Neo4j is unreachable the screen says "unknown", not "no risk".
- **Keeps roles apart:** doctors and admins see different pages, enforced in the app *and* by PostgreSQL privileges (a doctor can insert findings but not change them).
- **DBMS Studio:** run constraints (RESTRICT, CASCADE), BEFORE and AFTER triggers, a stored function, recursive CTEs, window functions, `CREATE USER`/`GRANT` and graph CRUD live, each with a "verify on disk" query.
- **Secure by default:** no secrets in git, validated configuration, validated input, login throttling, security headers.

<p align="center">
<img src="docs/assets/risk-analysis-desktop.png" width="100%" alt="Patient risk view: an SVG graph with the warfarin to amiodarone to simvastatin chain highlighted and a side panel explaining why it is flagged">
</p>

<table>
  <tr>
    <td width="33%"><img src="docs/assets/login-desktop.png" alt="Login page"></td>
    <td width="33%"><img src="docs/assets/dashboard-desktop.png" alt="Patient registry"></td>
    <td width="33%"><img src="docs/assets/dbms-studio-desktop.png" alt="DBMS Studio"></td>
  </tr>
  <tr>
    <td align="center"><sub>Sign in</sub></td>
    <td align="center"><sub>Patient registry</sub></td>
    <td align="center"><sub>DBMS Studio</sub></td>
  </tr>
</table>

<sub>Screenshots are captured from the running app by `scripts/capture-screenshots.ts` using only the seeded demo data.
In the environment that produced them the graph database was the **test-only fake Bolt server** serving the same demo graph; see [docs/03-build-run-test.md](docs/03-build-run-test.md).</sub>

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

| Command | Result |
|---|---|
| `npm run test:unit` | 124 passed |
| `npm run test:python` | 15 passed |
| `npm run test:integration` | 30 passed (fake Neo4j) |
| `npm run test:auth` | 26 passed |
| `npm run test:hardening` | 50 passed (including PostgreSQL denying a doctor UPDATE and DELETE on findings) |
| `npm run test:hosted` | 27 passed (deep health check, graph and database outages, production headers) |
| `npm run test:e2e` | 8 passed (4 browser tests at 1440 px and 390 px) |
| `npm run test:demo` | 49 passed (public demo: caps, banner, throttling, a demo doctor cannot reach admin features, 4 browser tests) |
| `npm run test:bootstrap` | 36 passed (the deployment bootstrap against a throw-away database) |
| `bash scripts/mutation-sanity.sh` | 16 of 16 deliberately planted bugs caught ([output](docs/results/mutation-sanity.txt)) |
| `npm run lint`, `npm run typecheck`, `npm run build`, `npm run check:secrets` | pass |

## Limitations (stated plainly)

- Candidate pathways are hypotheses, not clinical findings. This is a database-systems prototype on synthetic patients, not a prescribing tool.
- The demo graph is a 343-drug subset of DDInter (many pairs are unrated there). The enzyme layer is a small curated set, not a pharmacology reference. No benchmark numbers are claimed.
- Login throttling is in memory (resets on restart); sessions cannot be revoked before they expire (8 hours).
- Runs on Next.js 16 and React 19. `npm audit` reports 0 vulnerabilities; the upgrade is written up in [docs/06-nextjs-16-upgrade.md](docs/06-nextjs-16-upgrade.md). Nine fetch-on-mount effects still carry a lint exception (a tracked follow-up).
- Docker Compose and macOS instructions were written but not run by the author of this branch.
- The hosted deployment (Vercel, Neon, Aura) has been prepared and tested against local and CI databases, but has not been run on the real services yet; [docs/07-deployment.md](docs/07-deployment.md) lists what is unverified.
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
